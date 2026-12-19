import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NonceCache,
  isAllowedOrigin,
  newNonce,
  newSecret,
  redactForLog,
  signRequest,
  verifySignedRequest,
  type DeviceRecord,
} from '../../src/security.js';
import { AgentError } from '../../src/errors.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

function setup(now: number) {
  const devA: DeviceRecord = { deviceId: 'dev-a', tenantId: TENANT_A, secret: newSecret(), revoked: false };
  const devB: DeviceRecord = { deviceId: 'dev-b', tenantId: TENANT_B, secret: newSecret(), revoked: false };
  const devices = new Map([[devA.deviceId, devA], [devB.deviceId, devB]]);
  const nonces = new NonceCache(() => now);
  return { devA, devB, devices, nonces };
}

function signed(dev: DeviceRecord, now: number, body: string, path = '/v1/command', nonce = newNonce()) {
  const ts = String(now);
  const sig = signRequest(dev.secret, { method: 'POST', path, timestamp: ts, nonce, body });
  return {
    'x-tms-device': dev.deviceId,
    'x-tms-timestamp': ts,
    'x-tms-nonce': nonce,
    'x-tms-signature': sig,
  };
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
    return undefined;
  } catch (e) {
    return e instanceof AgentError ? e.code : 'OTHER';
  }
}

test('chữ ký hợp lệ được chấp nhận và trả đúng tenant của thiết bị', () => {
  const now = 1_800_000_000_000;
  const { devA, devices, nonces } = setup(now);
  const body = '{"type":"status"}';
  const r = verifySignedRequest({ method: 'POST', path: '/v1/command', headers: signed(devA, now, body), body }, devices, nonces, now);
  assert.equal(r.tenantId, TENANT_A);
  assert.equal(r.deviceId, 'dev-a');
});

test('sửa nội dung lệnh sau khi ký thì bị từ chối', () => {
  const now = 1_800_000_000_000;
  const { devA, devices, nonces } = setup(now);
  const headers = signed(devA, now, '{"type":"status"}');
  const code = codeOf(() => verifySignedRequest({ method: 'POST', path: '/v1/command', headers, body: '{"type":"read_calendar"}' }, devices, nonces, now));
  assert.equal(code, 'AUTH_INVALID');
});

test('phát lại cùng nonce bị chặn', () => {
  const now = 1_800_000_000_000;
  const { devA, devices, nonces } = setup(now);
  const body = '{"type":"status"}';
  const headers = signed(devA, now, body, '/v1/command', 'fixed-nonce');
  verifySignedRequest({ method: 'POST', path: '/v1/command', headers, body }, devices, nonces, now);
  const code = codeOf(() => verifySignedRequest({ method: 'POST', path: '/v1/command', headers, body }, devices, nonces, now));
  assert.equal(code, 'AUTH_REPLAY');
});

test('lệch đồng hồ quá 60 giây bị từ chối', () => {
  const now = 1_800_000_000_000;
  const { devA, devices, nonces } = setup(now);
  const body = '{"type":"status"}';
  const old = now - 61_000;
  const headers = signed(devA, old, body);
  const code = codeOf(() => verifySignedRequest({ method: 'POST', path: '/v1/command', headers, body }, devices, nonces, now));
  assert.equal(code, 'AUTH_EXPIRED_TIMESTAMP');
});

test('thiết bị bị thu hồi bị từ chối dù chữ ký đúng', () => {
  const now = 1_800_000_000_000;
  const { devA, devices, nonces } = setup(now);
  devA.revoked = true;
  const body = '{"type":"status"}';
  const code = codeOf(() => verifySignedRequest({ method: 'POST', path: '/v1/command', headers: signed(devA, now, body), body }, devices, nonces, now));
  assert.equal(code, 'DEVICE_REVOKED');
});

test('thiếu header xác thực bị từ chối', () => {
  const now = 1_800_000_000_000;
  const { devices, nonces } = setup(now);
  const code = codeOf(() => verifySignedRequest({ method: 'POST', path: '/v1/command', headers: {}, body: '' }, devices, nonces, now));
  assert.equal(code, 'AUTH_INVALID');
});

test('secret của tenant B không ký được lệnh cho thiết bị tenant A', () => {
  const now = 1_800_000_000_000;
  const { devA, devB, devices, nonces } = setup(now);
  const body = '{"type":"read_calendar","payload":{"date":"2026-12-19"}}';
  const headers = { ...signed(devB, now, body), 'x-tms-device': devA.deviceId };
  const code = codeOf(() => verifySignedRequest({ method: 'POST', path: '/v1/command', headers, body }, devices, nonces, now));
  assert.equal(code, 'AUTH_INVALID');
});

test('origin chỉ khớp chính xác danh sách cho phép', () => {
  const allowed = ['https://thinhphat.pages.dev'];
  assert.equal(isAllowedOrigin('https://thinhphat.pages.dev', allowed), true);
  assert.equal(isAllowedOrigin('https://thinhphat.pages.dev.evil.com', allowed), false);
  assert.equal(isAllowedOrigin('http://thinhphat.pages.dev', allowed), false);
  assert.equal(isAllowedOrigin(undefined, allowed), false);
});

test('nhật ký che cookie, token, mật khẩu và secret', () => {
  const out = redactForLog({ tenantId: 'x', cookie: 'abc', nested: { accessToken: 'zzz', ok: 1 }, note: 'hello' }) as Record<string, unknown>;
  assert.equal(out.cookie, '[đã ẩn]');
  assert.deepEqual(out.nested, { accessToken: '[đã ẩn]', ok: 1 });
  assert.equal(out.note, 'hello');
});
