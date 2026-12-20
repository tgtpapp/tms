import { test } from 'node:test';
import assert from 'node:assert/strict';
import { constantTimeEqual, hashToken, isAllowedOrigin, newToken, redactForLog } from '../../src/security.js';
import { SessionStore, SESSION_TTL_MS, ConsentGate } from '../../src/session.js';
import { AgentError } from '../../src/errors.js';
import { validateConfig } from '../../src/config.js';

const ORIGIN = 'https://thinhphat.pages.dev';
const TENANT = '11111111-1111-4111-8111-111111111111';

function codeOf(fn: () => unknown): string | undefined {
  try { fn(); return undefined; } catch (e) { return e instanceof AgentError ? e.code : 'OTHER'; }
}

test('token ngẫu nhiên đủ dài, không trùng; hash không lộ token', () => {
  const a = newToken();
  const b = newToken();
  assert.notEqual(a, b);
  assert.ok(a.length >= 40);
  assert.notEqual(hashToken(a), a);
  assert.equal(hashToken(a), hashToken(a));
});

test('so sánh hằng số thời gian và origin khớp chính xác', () => {
  assert.equal(constantTimeEqual('abc', 'abc'), true);
  assert.equal(constantTimeEqual('abc', 'abd'), false);
  assert.equal(constantTimeEqual('abc', 'abcd'), false);
  assert.equal(isAllowedOrigin(ORIGIN, [ORIGIN]), true);
  assert.equal(isAllowedOrigin(`${ORIGIN}.evil.com`, [ORIGIN]), false);
  assert.equal(isAllowedOrigin('http://thinhphat.pages.dev', [ORIGIN]), false);
  assert.equal(isAllowedOrigin(undefined, [ORIGIN]), false);
});

test('nhật ký che cookie, token, mật khẩu, khóa', () => {
  const out = redactForLog({ tenantId: 'x', cookie: 'abc', nested: { accessToken: 'zzz', ok: 1 }, note: 'hello', apiKey: 'k' }) as Record<string, unknown>;
  assert.equal(out.cookie, '[đã ẩn]');
  assert.deepEqual(out.nested, { accessToken: '[đã ẩn]', ok: 1 });
  assert.equal(out.apiKey, '[đã ẩn]');
  assert.equal(out.note, 'hello');
});

test('nhật ký che token và cookie khi chúng xuất hiện bên trong chuỗi tự do', () => {
  const out = redactForLog('Authorization: Bearer abcdefghijklmnopqrstuvwxyz; api_key=super-secret; Cookie: sessionid=private') as string;
  assert.match(out, /Bearer \[đã ẩn\]/i);
  assert.doesNotMatch(out, /abcdefghijklmnopqrstuvwxyz|super-secret|sessionid=private/);
});

test('phiên: đúng token + đúng origin thì hợp lệ; sai origin bị từ chối', () => {
  let t = 1_000_000;
  const store = new SessionStore(() => t);
  const s = store.issue(ORIGIN);
  store.verify(s.token, ORIGIN);
  assert.equal(codeOf(() => store.verify(s.token, 'https://evil.example')), 'ORIGIN_FORBIDDEN');
  assert.equal(codeOf(() => store.verify('sai', ORIGIN)), 'AUTH_INVALID');
  assert.equal(codeOf(() => store.verify(undefined, ORIGIN)), 'AUTH_INVALID');
});

test('phiên hết hạn sau 15 phút và được xóa', () => {
  let t = 1_000_000;
  const store = new SessionStore(() => t);
  const s = store.issue(ORIGIN);
  t += SESSION_TTL_MS;
  assert.equal(codeOf(() => store.verify(s.token, ORIGIN)), 'SESSION_EXPIRED');
  assert.equal(store.activeCount(), 0);
});

test('thu hồi phiên có hiệu lực ngay', () => {
  const store = new SessionStore();
  const s = store.issue(ORIGIN);
  store.revoke(s.token);
  assert.equal(codeOf(() => store.verify(s.token, ORIGIN)), 'AUTH_INVALID');
});

test('cổng chấp thuận: từ chối khi người dùng không đồng ý, và chặn yêu cầu quá dày', async () => {
  const gate = new ConsentGate(async () => false, { maxPerMinute: 2 });
  assert.equal(await gate.request(ORIGIN, TENANT), false);
  assert.equal(await gate.request(ORIGIN, TENANT), false);
  await assert.rejects(() => gate.request(ORIGIN, TENANT), (e: unknown) => e instanceof AgentError && e.code === 'CONSENT_RATE_LIMITED');
});

test('cổng chấp thuận: hết thời gian chờ thì từ chối nhưng không mở hộp thoại thứ hai khi hộp cũ còn treo', async () => {
  let resolvePrompt!: (approved: boolean) => void;
  const prompt = new Promise<boolean>((resolve) => { resolvePrompt = resolve; });
  const gate = new ConsentGate(() => prompt, { timeoutMs: 20 });

  assert.equal(await gate.request(ORIGIN, TENANT), false);
  await assert.rejects(
    () => gate.request(ORIGIN, TENANT),
    (e: unknown) => e instanceof AgentError && e.code === 'CONSENT_BUSY',
  );

  resolvePrompt(false);
  await prompt;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(await gate.request(ORIGIN, TENANT), false);
});

test('cấu hình: chỉ chấp nhận https (hoặc localhost), không chấp nhận đường dẫn', () => {
  const base = { tenantId: TENANT, port: 47821 };
  assert.doesNotThrow(() => validateConfig({ ...base, allowedOrigins: [ORIGIN] }));
  assert.throws(() => validateConfig({ ...base, allowedOrigins: ['http://thinhphat.pages.dev'] }));
  assert.throws(() => validateConfig({ ...base, allowedOrigins: [`${ORIGIN}/abc`] }));
  assert.throws(() => validateConfig({ ...base, tenantId: 'khong-phai-uuid', allowedOrigins: [ORIGIN] }));
  assert.doesNotThrow(() => validateConfig({ ...base, allowedOrigins: ['http://localhost:5173'] }));
});
