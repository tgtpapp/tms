// TMS Local Agent: HTTP API chỉ lắng nghe 127.0.0.1, xác thực mọi lệnh bằng chữ ký HMAC, kiểm tra origin,
// xử lý lệnh tuần tự (một tab VeXeRe, một thao tác tại một thời điểm) và tự phục hồi khi trình duyệt bị đóng.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AgentError, ERROR_CODES, toPublicError } from './errors.js';
import {
  NonceCache,
  isAllowedOrigin,
  redactForLog,
  verifySignedRequest,
  type DeviceRecord,
} from './security.js';
import { parseIsoDate, formatIsoDate } from './dates.js';
import type { ReadResult, DiagnosticReport } from './vexereAdapter.js';

export const AGENT_VERSION = '0.1.0';
export const MAX_BODY_BYTES = 8 * 1024;

// Trình duyệt do adapter quản lý. Tách interface để kiểm thử bằng bản giả.
export interface BrowserHandle {
  readCalendar(tenantId: string, date: { year: number; month: number; day: number }): Promise<ReadResult>;
  openVexere(): Promise<{ url: string }>;
  diagnose(): Promise<DiagnosticReport>;
  close(): Promise<void>;
}

export interface AgentDeps {
  devices: DeviceRecord[];
  allowedOrigins: string[];
  createBrowser: (tenantId: string, onCrash: () => void) => Promise<BrowserHandle>;
  log?: (event: string, data?: unknown) => void;
  now?: () => number;
}

export type CommandType = 'status' | 'open_vexere' | 'read_calendar' | 'diagnose';

export interface CommandEnvelope {
  type: CommandType;
  payload?: { date?: string };
}

export interface AgentResponse {
  status: number;
  body: Record<string, unknown>;
}

const COMMANDS: readonly CommandType[] = ['status', 'open_vexere', 'read_calendar', 'diagnose'];

export class LocalAgent {
  private readonly devices: Map<string, DeviceRecord>;
  private readonly nonces: NonceCache;
  private readonly browsers = new Map<string, BrowserHandle>();
  private queue: Promise<unknown> = Promise.resolve();
  private server: Server | null = null;
  private readonly log: (event: string, data?: unknown) => void;

  constructor(private readonly deps: AgentDeps) {
    this.devices = new Map(deps.devices.map((d) => [d.deviceId, d]));
    this.nonces = new NonceCache(deps.now);
    this.log = deps.log ?? (() => undefined);
  }

  // Xử lý một HTTP request đã đọc xong body. Trả về status + JSON. Không throw.
  async handle(method: string, path: string, headers: Record<string, string | undefined>, rawBody: string): Promise<AgentResponse> {
    try {
      if (!isAllowedOrigin(headers['origin'], this.deps.allowedOrigins)) {
        throw new AgentError(ERROR_CODES.ORIGIN_FORBIDDEN);
      }
      if (method === 'GET' && path === '/v1/health') {
        return { status: 200, body: { ok: true, version: AGENT_VERSION } };
      }
      if (method !== 'POST' || path !== '/v1/command') {
        return { status: 404, body: { ok: false, code: 'NOT_FOUND', message: 'Không có đường dẫn này.' } };
      }
      if (rawBody.length > MAX_BODY_BYTES) throw new AgentError(ERROR_CODES.BAD_REQUEST, 'Lệnh quá lớn.');

      const verified = verifySignedRequest({ method, path, headers, body: rawBody }, this.devices, this.nonces, this.deps.now?.());
      const envelope = this.parseEnvelope(rawBody);
      const result = await this.enqueue(verified.tenantId, envelope);
      this.log('command.ok', redactForLog({ type: envelope.type, tenantId: verified.tenantId, deviceId: verified.deviceId }));
      return { status: 200, body: { ok: true, ...result } };
    } catch (err) {
      const pub = toPublicError(err);
      this.log('command.error', redactForLog({ code: pub.code, message: pub.message }));
      const status = pub.code === 'ORIGIN_FORBIDDEN' ? 403 : pub.code === 'AUTH_INVALID' || pub.code === 'AUTH_REPLAY' || pub.code === 'AUTH_EXPIRED_TIMESTAMP' || pub.code === 'DEVICE_REVOKED' ? 401 : pub.code === 'BAD_REQUEST' || pub.code === 'BAD_DATE' ? 400 : 422;
      return { status, body: { ok: false, ...pub } };
    }
  }

  private parseEnvelope(raw: string): CommandEnvelope {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new AgentError(ERROR_CODES.BAD_REQUEST, 'Nội dung lệnh không phải JSON.');
    }
    if (!parsed || typeof parsed !== 'object') throw new AgentError(ERROR_CODES.BAD_REQUEST);
    const env = parsed as CommandEnvelope;
    if (!COMMANDS.includes(env.type)) throw new AgentError(ERROR_CODES.BAD_REQUEST, 'Lệnh không được hỗ trợ.');
    return env;
  }

  // Mọi lệnh đi qua một hàng đợi duy nhất: không chồng thao tác lên cùng một tab VeXeRe.
  private enqueue(tenantId: string, env: CommandEnvelope): Promise<Record<string, unknown>> {
    const run = this.queue.then(() => this.execute(tenantId, env));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async getBrowser(tenantId: string): Promise<BrowserHandle> {
    const existing = this.browsers.get(tenantId);
    if (existing) return existing;
    const created = await this.deps.createBrowser(tenantId, () => {
      // Trình duyệt bị đóng/treo: bỏ phiên, lệnh kế tiếp sẽ khởi động lại.
      this.browsers.delete(tenantId);
      this.log('browser.crashed', { tenantId });
    });
    this.browsers.set(tenantId, created);
    return created;
  }

  private async execute(tenantId: string, env: CommandEnvelope): Promise<Record<string, unknown>> {
    switch (env.type) {
      case 'status':
        return { version: AGENT_VERSION, browserReady: this.browsers.has(tenantId) };
      case 'open_vexere': {
        const b = await this.getBrowser(tenantId);
        return { ...(await b.openVexere()) };
      }
      case 'diagnose': {
        const b = await this.getBrowser(tenantId);
        return { report: await b.diagnose() };
      }
      case 'read_calendar': {
        const raw = env.payload?.date;
        if (typeof raw !== 'string') throw new AgentError(ERROR_CODES.BAD_DATE);
        const ymd = parseIsoDate(raw);
        const b = await this.getBrowser(tenantId);
        const res = await b.readCalendar(tenantId, ymd);
        return { snapshot: res.snapshot, skipped: res.skipped, date: formatIsoDate(ymd) };
      }
    }
  }

  async listen(port: number, host = '127.0.0.1'): Promise<Server> {
    if (host !== '127.0.0.1' && host !== '::1' && host !== 'localhost') {
      throw new Error('Chỉ được lắng nghe trên loopback.');
    }
    const server = createServer((req, res) => void this.http(req, res));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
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
    const method = req.method ?? 'GET';
    const path = (req.url ?? '/').split('?')[0] ?? '/';

    // CORS: chỉ phản hồi cho origin đã cấu hình; không mở Access-Control-Allow-Origin: *.
    const origin = headers['origin'];
    if (origin && isAllowedOrigin(origin, this.deps.allowedOrigins)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-TMS-Device, X-TMS-Timestamp, X-TMS-Nonce, X-TMS-Signature');
    }
    if (method === 'OPTIONS') {
      res.statusCode = origin && isAllowedOrigin(origin, this.deps.allowedOrigins) ? 204 : 403;
      res.end();
      return;
    }
    const out = tooLarge
      ? { status: 400, body: { ok: false, code: 'BAD_REQUEST', message: 'Lệnh quá lớn.', action: 'Kiểm tra lại nội dung lệnh.' } }
      : await this.handle(method, path, headers, Buffer.concat(chunks).toString('utf8'));
    res.statusCode = out.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(out.body));
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => {
      if (!this.server) return resolve();
      this.server.close(() => resolve());
    });
    for (const b of this.browsers.values()) await b.close().catch(() => undefined);
    this.browsers.clear();
  }
}
