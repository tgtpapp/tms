// Tiện ích bảo mật dùng chung: token ngắn hạn, so sánh hằng số thời gian, kiểm tra origin, che log.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

// Chỉ lưu hash của token trong bộ nhớ; token gốc chỉ tồn tại ở phía TMS Web.
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function constantTimeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

// Origin phải khớp chính xác (scheme + host + port). Không dùng khớp tiền tố.
export function isAllowedOrigin(origin: string | undefined, allowed: readonly string[]): boolean {
  if (!origin) return false;
  return allowed.includes(origin);
}

// Che dữ liệu nhạy cảm trước khi ghi log (cookie, token, mật khẩu, khóa).
export function redactForLog(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    const safe = value
      .replace(/(authorization\\s*[:=]\\s*bearer\\s+)[^\\s,;]+/gi, '$1[đã ẩn]')
      .replace(/(bearer\\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[đã ẩn]')
      .replace(/((?:access[_-]?token|refresh[_-]?token|api[_-]?key|secret|password|cookie)\\s*[:=]\\s*)(?:"[^"]*"|'[^']*'|[^&\\s,;]+)/gi, '$1[đã ẩn]');
    return safe.length > 300 ? safe.slice(0, 300) + '…' : safe;
  }
  if (Array.isArray(value)) return value.map(redactForLog);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/cookie|token|password|mat_khau|secret|authorization|session|key/i.test(k)) {
        out[k] = '[đã ẩn]';
      } else {
        out[k] = redactForLog(v);
      }
    }
    return out;
  }
  return value;
}
