// Phiên TMS Web ↔ Local Agent: token NGẮN HẠN, gắn với một origin, cấp sau khi người dùng trên máy văn phòng chấp thuận.
// - Token không phải bí mật dài hạn; hết hạn sau SESSION_TTL_MS; có thể thu hồi ngay.
// - Chỉ hash token được lưu trong bộ nhớ. Agent khởi động lại thì mọi phiên cũ mất hiệu lực.
import { AgentError, ERROR_CODES } from './errors.js';
import { constantTimeEqual, hashToken, newToken } from './security.js';

export const SESSION_TTL_MS = 15 * 60 * 1000;
export const MAX_SESSIONS = 20;

export interface IssuedSession {
  token: string;
  expiresAt: string;
}

interface SessionRecord {
  tokenHash: string;
  origin: string;
  expiresAt: number;
}

export class SessionStore {
  private sessions: SessionRecord[] = [];

  constructor(private readonly now: () => number = Date.now) {}

  issue(origin: string): IssuedSession {
    this.prune();
    const token = newToken();
    const expiresAt = this.now() + SESSION_TTL_MS;
    this.sessions.push({ tokenHash: hashToken(token), origin, expiresAt });
    // Giới hạn số phiên: phiên cũ nhất bị loại trước.
    while (this.sessions.length > MAX_SESSIONS) this.sessions.shift();
    return { token, expiresAt: new Date(expiresAt).toISOString() };
  }

  // Kiểm tra token: phải tồn tại, chưa hết hạn, và đúng origin đã được chấp thuận.
  verify(token: string | undefined, origin: string | undefined): void {
    if (!token) throw new AgentError(ERROR_CODES.AUTH_INVALID);
    const h = hashToken(token);
    // Không prune trước khi tìm token: nếu làm vậy, token vừa hết hạn sẽ bị phân loại
    // thành AUTH_INVALID và giao diện không thể phân biệt phiên hết hạn với token bị thu hồi.
    const index = this.sessions.findIndex((s) => constantTimeEqual(s.tokenHash, h));
    if (index < 0) throw new AgentError(ERROR_CODES.AUTH_INVALID);
    const rec = this.sessions[index]!;
    if (rec.origin !== origin) throw new AgentError(ERROR_CODES.ORIGIN_FORBIDDEN);
    if (rec.expiresAt <= this.now()) {
      this.sessions.splice(index, 1);
      throw new AgentError(ERROR_CODES.SESSION_EXPIRED);
    }
    this.prune();
  }

  revoke(token: string | undefined): void {
    if (!token) return;
    const h = hashToken(token);
    this.sessions = this.sessions.filter((s) => !constantTimeEqual(s.tokenHash, h));
  }

  revokeAll(): void {
    this.sessions = [];
  }

  activeCount(): number {
    this.prune();
    return this.sessions.length;
  }

  private prune(): void {
    const t = this.now();
    this.sessions = this.sessions.filter((s) => s.expiresAt > t);
  }
}

// Cổng chấp thuận: mỗi yêu cầu phiên phải được người dùng trên máy đồng ý.
// Chỉ một hộp thoại tại một thời điểm; có giới hạn số yêu cầu mỗi phút và thời gian chờ.
export type ConsentProvider = (req: { origin: string; tenantId: string }) => Promise<boolean>;

export class ConsentGate {
  private pending: Promise<boolean> | null = null;
  private recent: number[] = [];

  constructor(
    private readonly provider: ConsentProvider,
    private readonly opts: { timeoutMs?: number; maxPerMinute?: number; now?: () => number } = {},
  ) {}

  async request(origin: string, tenantId: string): Promise<boolean> {
    const now = this.opts.now?.() ?? Date.now();
    this.recent = this.recent.filter((t) => now - t < 60_000);
    if (this.recent.length >= (this.opts.maxPerMinute ?? 5)) throw new AgentError(ERROR_CODES.CONSENT_RATE_LIMITED);
    this.recent.push(now);
    if (this.pending) throw new AgentError(ERROR_CODES.CONSENT_BUSY);
    const timeoutMs = this.opts.timeoutMs ?? 60_000;
    const ask = Promise.resolve().then(() => this.provider({ origin, tenantId })).catch(() => false);
    // Khóa pending gắn với hộp thoại thật, không gắn với timeout của HTTP request.
    // Hết 60 giây thì request bị từ chối, nhưng vẫn chặn hộp thoại thứ hai cho tới khi hộp cũ được đóng.
    this.pending = ask.finally(() => {
      this.pending = null;
    });
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    try {
      return await Promise.race([this.pending, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
