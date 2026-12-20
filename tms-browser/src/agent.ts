// TMS Local Agent: API chỉ lắng nghe 127.0.0.1.
// Luồng: TMS Web → POST /v1/session (cần người dùng trên máy chấp thuận) → nhận token ngắn hạn
//        → POST /v1/command với Authorization: Bearer <token>.
// Lớp bảo vệ:
//   - Origin phải nằm trong danh sách cấu hình, khớp chính xác; so khớp token với origin đã chấp thuận.
//   - Mọi yêu cầu (trừ health) phải có header tùy chỉnh X-TMS-Client: web. Header này buộc trình duyệt
//     gửi preflight CORS, nên trang lạ không gửi được lệnh bằng form/simple request (chống CSRF).
//   - Private Network Access: chỉ trả Access-Control-Allow-Private-Network cho origin đã cấu hình.
//   - Lệnh nằm trong danh sách; tenant lấy từ cấu hình máy, payload không được đổi tenant.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AgentError, ERROR_CODES, toPublicError } from './errors.js';
import { ConsentGate, SessionStore } from './session.js';
import { isAllowedOrigin, redactForLog } from './security.js';
import { parseIsoDate, formatIsoDate } from './dates.js';
import type { ReadResult, DiagnosticReport } from './vexereAdapter.js';

export const AGENT_VERSION = '0.2.0';
export const MAX_BODY_BYTES = 8 * 1024;
export const CLIENT_HEADER = 'x-tms-client';
export const AGENT_HOST = '127.0.0.1';

export interface BrowserHandle {
  readCalendar(tenantId: string, date: { year: number; month: number; day: number }): Promise<ReadResult>;
  openVexere(): Promise<{ url: string }>;
  diagnose(): Promise<DiagnosticReport>;
  close(): Promise<void>;
}

export interface AgentConfig {
  tenantId: string;
  allowedOrigins: string[];
}

export interface AgentDeps {
  config: AgentConfig;
  consent: ConsentGate;
  createBrowser: (tenantId: string, onCrash: () => void) => Promise<BrowserHandle>;
  log?: (event: string, data?: unknown) => void;
  now?: () => number;
}

export type CommandType = 'status' | 'open_vexere' | 'read_calendar' | 'diagnose';
export const ALLOWED_COMMANDS: readonly CommandType[] = ['status', 'open_vexere', 'read_calendar', 'diagnose'];

export interface HttpRequest {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  body: string;
}

export interface AgentResponse {
  status: number;
  body: Record<string, unknown>;
}

export class LocalAgent {
  readonly sessions: SessionStore;
  private browser: BrowserHandle | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private server: Server | null = null;
  private stopping = false;
  private readonly log: (event: string, data?: unknown) => void;

  constructor(private readonly deps: AgentDeps) {
    this.sessions = new SessionStore(deps.now);
    this.log = deps.log ?? (() => undefined);
  }

  get tenantId(): string {
    return this.deps.config.tenantId;
  }

  private originAllowed(origin: string | undefined): boolean {
    return isAllowedOrigin(origin, this.deps.config.allowedOrigins);
  }

  private bearer(headers: Record<string, string | undefined>): string | undefined {
    const h = headers['authorization'];
    if (!h || !h.startsWith('Bearer ')) return undefined;
    return h.slice('Bearer '.length).trim();
  }

  private requireClientHeader(headers: Record<string, string | undefined>): void {
    if (headers[CLIENT_HEADER] !== 'web') throw new AgentError(ERROR_CODES.BAD_REQUEST, 'Thiếu header xác nhận của TMS Web.');
  }

  // Xử lý một yêu cầu đã đọc xong. Không ném lỗi ra ngoài.
  async handle(req: HttpRequest): Promise<AgentResponse> {
    try {
      const { method, path, headers } = req;
      const origin = headers['origin'];
      if (!this.originAllowed(origin)) throw new AgentError(ERROR_CODES.ORIGIN_FORBIDDEN);

      if (method === 'GET' && path === '/v1/health') {
        return { status: 200, body: { ok: true, version: AGENT_VERSION } };
      }
      if (req.body.length > MAX_BODY_BYTES) throw new AgentError(ERROR_CODES.BAD_REQUEST, 'Lệnh quá lớn.');

      if (method === 'POST' && path === '/v1/session') {
        this.requireClientHeader(headers);
        const body = this.parseJson(req.body);
        const tenantId = typeof body.tenantId === 'string' ? body.tenantId.toLowerCase() : '';
        if (tenantId !== this.tenantId) throw new AgentError(ERROR_CODES.TENANT_MISMATCH);
        const approved = await this.deps.consent.request(origin!, this.tenantId);
        if (!approved) throw new AgentError(ERROR_CODES.CONSENT_DENIED);
        const issued = this.sessions.issue(origin!);
        this.log('session.issued', { origin, expiresAt: issued.expiresAt });
        return { status: 200, body: { ok: true, version: AGENT_VERSION, ...issued } };
      }

      if (method === 'DELETE' && path === '/v1/session') {
        this.requireClientHeader(headers);
        this.sessions.revoke(this.bearer(headers));
        return { status: 200, body: { ok: true } };
      }

      if (method === 'POST' && path === '/v1/command') {
        this.requireClientHeader(headers);
        this.sessions.verify(this.bearer(headers), origin);
        const env = this.parseJson(req.body);
        const type = env.type as CommandType;
        if (typeof type !== 'string' || !ALLOWED_COMMANDS.includes(type)) {
          throw new AgentError(ERROR_CODES.BAD_REQUEST, 'Lệnh không được hỗ trợ.');
        }
        const payload = (env.payload ?? {}) as Record<string, unknown>;
        if (payload.tenantId !== undefined && String(payload.tenantId).toLowerCase() !== this.tenantId) {
          throw new AgentError(ERROR_CODES.TENANT_MISMATCH);
        }
        const result = await this.enqueue(() => this.execute(type, payload));
        this.log('command.ok', redactForLog({ type }));
        return { status: 200, body: { ok: true, ...result } };
      }

      return { status: 404, body: { ok: false, code: 'NOT_FOUND', message: 'Không có đường dẫn này.', action: '' } };
    } catch (err) {
      const pub = toPublicError(err);
      this.log('request.error', redactForLog({ code: pub.code, message: pub.message }));
      return { status: statusFor(pub.code), body: { ok: false, ...pub } };
    }
  }

  // Giao diện Desktop là client cục bộ đáng tin: gọi trực tiếp, không qua HTTP/token.
  // Vẫn đi qua cùng hàng đợi và cùng danh sách lệnh như API.
  async invokeLocal(type: CommandType, payload: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    if (!ALLOWED_COMMANDS.includes(type)) throw new AgentError(ERROR_CODES.BAD_REQUEST);
    return this.enqueue(() => this.execute(type, payload));
  }

  private parseJson(raw: string): Record<string, unknown> {
    if (!raw) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new AgentError(ERROR_CODES.BAD_REQUEST, 'Nội dung không phải JSON.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new AgentError(ERROR_CODES.BAD_REQUEST);
    return parsed as Record<string, unknown>;
  }

  // Mọi thao tác trình duyệt đi qua một hàng đợi: không chồng hai thao tác lên cùng tab VeXeRe.
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    if (this.stopping) return Promise.reject(new AgentError(ERROR_CODES.BROWSER_NOT_READY, 'TMS Browser đang tắt; hãy mở lại ứng dụng.'));
    const run = this.queue.then(fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async getBrowser(): Promise<BrowserHandle> {
    if (this.browser) return this.browser;
    const created = await this.deps.createBrowser(this.tenantId, () => {
      // Trình duyệt bị đóng/treo: bỏ tham chiếu; lệnh kế tiếp sẽ mở lại.
      this.browser = null;
      this.log('browser.closed', { tenantId: this.tenantId });
    });
    this.browser = created;
    return created;
  }

  private async execute(type: CommandType, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    switch (type) {
      case 'status':
        return { version: AGENT_VERSION, browserReady: this.browser !== null, activeSessions: this.sessions.activeCount() };
      case 'open_vexere':
        return { ...(await (await this.getBrowser()).openVexere()) };
      case 'diagnose':
        return { report: await (await this.getBrowser()).diagnose() };
      case 'read_calendar': {
        if (typeof payload.date !== 'string') throw new AgentError(ERROR_CODES.BAD_DATE);
        const ymd = parseIsoDate(payload.date);
        const res = await (await this.getBrowser()).readCalendar(this.tenantId, ymd);
        return { snapshot: res.snapshot, skipped: res.skipped, date: formatIsoDate(ymd) };
      }
    }
  }

  async listen(port: number, host = AGENT_HOST): Promise<Server> {
    if (host !== '127.0.0.1') throw new Error('Chỉ được lắng nghe trên 127.0.0.1.');
    const server = createServer((req, res) => void this.http(req, res));
    await new Promise<void>((resolve, reject) => {
      server.once('error', (e: NodeJS.ErrnoException) => {
        reject(e.code === 'EADDRINUSE' ? new AgentError(ERROR_CODES.PORT_IN_USE) : e);
      });
      server.listen(port, host, () => resolve());
    });
    this.server = server;
    return server;
  }

  private async http(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) tooLarge = true;
      else chunks.push(c);
    });
    await new Promise<void>((resolve) => req.on('end', () => resolve()));
    const headers: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v[0] : v;
    const origin = headers['origin'];
    const allowed = this.originAllowed(origin);

    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin!);
      res.setHeader('Vary', 'Origin, Access-Control-Request-Private-Network');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE');
      res.setHeader('Access-Control-Allow-Headers', `Authorization, Content-Type, ${CLIENT_HEADER}`);
      res.setHeader('Access-Control-Max-Age', '600');
      if (headers['access-control-request-private-network'] === 'true') {
        // Chrome Private Network Access: trang HTTPS được phép gọi localhost chỉ khi origin này đã được cấu hình.
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
      }
    }
    if (req.method === 'OPTIONS') {
      res.statusCode = allowed ? 204 : 403;
      res.end();
      return;
    }
    const out = tooLarge
      ? { status: 400, body: { ok: false, code: 'BAD_REQUEST', message: 'Lệnh quá lớn.', action: 'Kiểm tra lại nội dung lệnh.' } }
      : await this.handle({
          method: req.method ?? 'GET',
          path: (req.url ?? '/').split('?')[0] ?? '/',
          headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
    res.statusCode = out.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(out.body));
  }

  async stop(): Promise<void> {
    // Cấm lệnh mới trước khi đóng HTTP server; đợi thao tác đang chạy xong để
    // không bỏ sót Chromium vừa được tạo trong lúc app đang thoát.
    this.stopping = true;
    this.sessions.revokeAll();
    const server = this.server;
    this.server = null;
    await new Promise<void>((resolve) => {
      if (!server) return resolve();
      server.close(() => resolve());
    });
    await this.queue;
    const browser = this.browser;
    this.browser = null;
    if (browser) await browser.close().catch(() => undefined);
  }
}

function statusFor(code: string): number {
  switch (code) {
    case 'ORIGIN_FORBIDDEN': return 403;
    case 'AUTH_INVALID':
    case 'SESSION_EXPIRED': return 401;
    case 'CONSENT_DENIED': return 403;
    case 'CONSENT_BUSY':
    case 'CONSENT_RATE_LIMITED': return 429;
    case 'TENANT_MISMATCH': return 403;
    case 'BAD_REQUEST':
    case 'BAD_DATE': return 400;
    default: return 422;
  }
}
