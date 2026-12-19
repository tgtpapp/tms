// Xác thực lệnh giữa TMS và Local Agent.
// - Mỗi máy được ghép nối một lần, nhận deviceId + secret ngẫu nhiên (≥32 byte).
// - Mỗi lệnh ký HMAC-SHA256 trên: method, path, timestamp, nonce, sha256(body).
// - Chống phát lại bằng nonce đã dùng trong cửa sổ thời gian; lệch đồng hồ > 60 giây bị từ chối.
// - Secret không bao giờ được ghi vào log.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AgentError, ERROR_CODES } from './errors.js';

export const CLOCK_SKEW_MS = 60_000;

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function newSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function newNonce(): string {
  return randomBytes(16).toString('base64url');
}

export function canonicalString(input: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  bodySha256: string;
}): string {
  return [input.method.toUpperCase(), input.path, input.timestamp, input.nonce, input.bodySha256].join('\n');
}

export function signRequest(secret: string, input: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  body: string;
}): string {
  const canonical = canonicalString({ ...input, bodySha256: sha256Hex(input.body) });
  return createHmac('sha256', secret).update(canonical).digest('base64url');
}

export function constantTimeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export interface DeviceRecord {
  deviceId: string;
  tenantId: string;
  secret: string;
  revoked: boolean;
}

// Lưu nonce đã dùng để chặn phát lại. Nonce hết hạn sau CLOCK_SKEW_MS * 2.
export class NonceCache {
  private readonly seen = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  checkAndStore(nonce: string): boolean {
    this.prune();
    if (this.seen.has(nonce)) return false;
    this.seen.set(nonce, this.now());
    return true;
  }

  private prune(): void {
    const cutoff = this.now() - CLOCK_SKEW_MS * 2;
    for (const [n, t] of this.seen) {
      if (t < cutoff) this.seen.delete(n);
    }
  }
}

export interface VerifyInput {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  body: string;
}

export interface VerifiedRequest {
  deviceId: string;
  tenantId: string;
}

// Kiểm tra chữ ký. Trả về thiết bị và tenant đã xác thực; mọi lỗi ném AgentError.
export function verifySignedRequest(
  input: VerifyInput,
  devices: Map<string, DeviceRecord>,
  nonces: NonceCache,
  now: number = Date.now(),
): VerifiedRequest {
  const deviceId = input.headers['x-tms-device'];
  const timestamp = input.headers['x-tms-timestamp'];
  const nonce = input.headers['x-tms-nonce'];
  const signature = input.headers['x-tms-signature'];
  if (!deviceId || !timestamp || !nonce || !signature) {
    throw new AgentError(ERROR_CODES.AUTH_INVALID);
  }
  if (!/^\d{10,16}$/.test(timestamp)) throw new AgentError(ERROR_CODES.AUTH_INVALID);
  const ts = Number(timestamp);
  if (Math.abs(now - ts) > CLOCK_SKEW_MS) throw new AgentError(ERROR_CODES.AUTH_EXPIRED_TIMESTAMP);

  const device = devices.get(deviceId);
  if (!device) throw new AgentError(ERROR_CODES.AUTH_INVALID);

  // Xác minh chữ ký TRƯỚC khi báo trạng thái thu hồi, để người không có secret không dò được deviceId.
  const expected = signRequest(device.secret, {
    method: input.method,
    path: input.path,
    timestamp,
    nonce,
    body: input.body,
  });
  if (!constantTimeEqual(expected, signature)) throw new AgentError(ERROR_CODES.AUTH_INVALID);
  if (device.revoked) throw new AgentError(ERROR_CODES.DEVICE_REVOKED);

  if (!nonces.checkAndStore(nonce)) throw new AgentError(ERROR_CODES.AUTH_REPLAY);
  return { deviceId, tenantId: device.tenantId };
}

// Nguồn được phép: chỉ so khớp chính xác origin (scheme + host + port).
export function isAllowedOrigin(origin: string | undefined, allowed: readonly string[]): boolean {
  if (!origin) return false;
  return allowed.includes(origin);
}

// Che dữ liệu nhạy cảm trước khi ghi log (cookie, token, mật khẩu, secret).
export function redactForLog(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.length > 300 ? value.slice(0, 300) + '…' : value;
  if (Array.isArray(value)) return value.map(redactForLog);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/cookie|token|password|mat_khau|secret|signature|authorization|session/i.test(k)) {
        out[k] = '[đã ẩn]';
      } else {
        out[k] = redactForLog(v);
      }
    }
    return out;
  }
  return value;
}
