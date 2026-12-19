import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { LocalAgent, type BrowserHandle } from '../../src/agent.js';
import { newSecret, signRequest, type DeviceRecord } from '../../src/security.js';
import type { Snapshot } from '../../src/snapshot.js';
import type { YMD } from '../../src/dates.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const ORIGIN = 'https://thinhphat.pages.dev';

interface Fake {
  calls: { tenant: string; date: YMD }[];
  crash?: () => void;
  browsersCreated: string[];
}

function fakeAgent(devices: DeviceRecord[], now: () => number, fake: Fake, opts: { delayMs?: number } = {}) {
  return new LocalAgent({
    devices,
    allowedOrigins: [ORIGIN],
    now,
    createBrowser: async (tenantId, onCrash): Promise<BrowserHandle> => {
      fake.browsersCreated.push(tenantId);
      fake.crash = onCrash;
      return {
        async readCalendar(t, d) {
          fake.calls.push({ tenant: t, date: d });
          if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
          const snapshot: Snapshot = {
            tenantId: t,
            date: `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`,
            readAt: new Date(now()).toISOString(),
            source: { host: 'nhaxe.vexere.com', path: '/bus-management-ver2' },
            allRoutes: true,
            pagesRead: 1,
            trips: [{ tripCode: `T-${t.slice(0, 4)}`, route: 'Biên Hòa - Đà Lạt', departure: '06:30', vehicle: null, driver: null, status: null }],
          };
          return { snapshot, skipped: 0 };
        },
        async openVexere() { return { url: 'https://nhaxe.vexere.com/bus-management-ver2' }; },
        async diagnose() { return { url: '', dateInputs: 0, calendarVisible: false, tableFound: false, looksLoggedOut: false, candidatesHit: [] }; },
        async close() { /* no-op */ },
      };
    },
  });
}

const NOW = 1_800_000_000_000;
const devA: DeviceRecord = { deviceId: 'dev-a', tenantId: TENANT_A, secret: newSecret(), revoked: false };
const devB: DeviceRecord = { deviceId: 'dev-b', tenantId: TENANT_B, secret: newSecret(), revoked: false };

let nonceSeq = 0;
function req(dev: DeviceRecord, body: object, opts: { origin?: string; ts?: number } = {}) {
  const raw = JSON.stringify(body);
  const ts = String(opts.ts ?? NOW);
  const nonce = `n-${++nonceSeq}-${Math.random().toString(36).slice(2)}`;
  return {
    method: 'POST',
    path: '/v1/command',
    raw,
    headers: {
      origin: opts.origin ?? ORIGIN,
      'x-tms-device': dev.deviceId,
      'x-tms-timestamp': ts,
      'x-tms-nonce': nonce,
      'x-tms-signature': signRequest(dev.secret, { method: 'POST', path: '/v1/command', timestamp: ts, nonce, body: raw }),
    } as Record<string, string>,
  };
}

test('đọc lịch đúng ngày và đúng tenant của thiết bị', async () => {
  const fake: Fake = { calls: [], browsersCreated: [] };
  const agent = fakeAgent([devA, devB], () => NOW, fake);
  const r = req(devA, { type: 'read_calendar', payload: { date: '2026-12-19' } });
  const out = await agent.handle(r.method, r.path, r.headers, r.raw);
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, true);
  assert.deepEqual(fake.calls[0], { tenant: TENANT_A, date: { year: 2026, month: 12, day: 19 } });
  assert.equal((out.body.snapshot as Snapshot).tenantId, TENANT_A);
});

test('tenant B không đọc được phiên/dữ liệu của tenant A (tenant lấy từ thiết bị, không từ payload)', async () => {
  const fake: Fake = { calls: [], browsersCreated: [] };
  const agent = fakeAgent([devA, devB], () => NOW, fake);
  // Thiết bị B cố gửi kèm tenantId của A trong payload: bị bỏ qua, chỉ dùng tenant của B.
  const r = req(devB, { type: 'read_calendar', payload: { date: '2026-12-19', tenantId: TENANT_A } });
  const out = await agent.handle(r.method, r.path, r.headers, r.raw);
  assert.equal(out.status, 200);
  assert.equal(fake.calls[0]!.tenant, TENANT_B);
  assert.equal(fake.browsersCreated.includes(TENANT_A), false);
  assert.equal((out.body.snapshot as Snapshot).tenantId, TENANT_B);
});

test('origin lạ bị từ chối 403 dù chữ ký đúng', async () => {
  const fake: Fake = { calls: [], browsersCreated: [] };
  const agent = fakeAgent([devA], () => NOW, fake);
  const r = req(devA, { type: 'status' }, { origin: 'https://evil.example' });
  const out = await agent.handle(r.method, r.path, r.headers, r.raw);
  assert.equal(out.status, 403);
  assert.equal(out.body.code, 'ORIGIN_FORBIDDEN');
  assert.equal(fake.browsersCreated.length, 0);
});

test('lệnh có chữ ký sai hoặc thiết bị đã thu hồi bị từ chối 401', async () => {
  const fake: Fake = { calls: [], browsersCreated: [] };
  const agent = fakeAgent([{ ...devA, revoked: true }], () => NOW, fake);
  const r = req({ ...devA, revoked: false }, { type: 'read_calendar', payload: { date: '2026-12-19' } });
  const revoked = await agent.handle(r.method, r.path, r.headers, r.raw);
  assert.equal(revoked.status, 401);
  assert.equal(revoked.body.code, 'DEVICE_REVOKED');
  const forged = req(devA, { type: 'status' });
  const bad = await agent.handle(forged.method, forged.path, forged.headers, '{"type":"read_calendar"}');
  assert.equal(bad.status, 401);
  assert.equal(bad.body.code, 'AUTH_INVALID');
});

test('ngày sai định dạng bị từ chối trước khi mở trình duyệt', async () => {
  const fake: Fake = { calls: [], browsersCreated: [] };
  const agent = fakeAgent([devA], () => NOW, fake);
  const r = req(devA, { type: 'read_calendar', payload: { date: '19/12/2026' } });
  const out = await agent.handle(r.method, r.path, r.headers, r.raw);
  assert.equal(out.status, 400);
  assert.equal(out.body.code, 'BAD_DATE');
  assert.equal(fake.browsersCreated.length, 0);
});

test('lệnh không được hỗ trợ bị từ chối', async () => {
  const fake: Fake = { calls: [], browsersCreated: [] };
  const agent = fakeAgent([devA], () => NOW, fake);
  const r = req(devA, { type: 'delete_everything' });
  const out = await agent.handle(r.method, r.path, r.headers, r.raw);
  assert.equal(out.status, 400);
  assert.equal(out.body.code, 'BAD_REQUEST');
});

test('trình duyệt bị đóng: lệnh kế tiếp khởi động lại trình duyệt mới', async () => {
  const fake: Fake = { calls: [], browsersCreated: [] };
  const agent = fakeAgent([devA], () => NOW, fake);
  const first = req(devA, { type: 'read_calendar', payload: { date: '2026-12-19' } });
  assert.equal((await agent.handle(first.method, first.path, first.headers, first.raw)).status, 200);
  fake.crash?.(); // mô phỏng Chromium bị đóng
  const second = req(devA, { type: 'read_calendar', payload: { date: '2026-12-19' } });
  assert.equal((await agent.handle(second.method, second.path, second.headers, second.raw)).status, 200);
  assert.equal(fake.browsersCreated.length, 2);
});

test('các lệnh được xử lý tuần tự, không chồng thao tác lên cùng trình duyệt', async () => {
  const fake: Fake = { calls: [], browsersCreated: [] };
  const agent = fakeAgent([devA], () => NOW, fake, { delayMs: 30 });
  const reqs = [1, 2, 3].map((i) => req(devA, { type: 'read_calendar', payload: { date: `2026-12-0${i}` } }));
  const outs = await Promise.all(reqs.map((r) => agent.handle(r.method, r.path, r.headers, r.raw)));
  assert.deepEqual(outs.map((o) => o.status), [200, 200, 200]);
  assert.deepEqual(fake.calls.map((c) => c.date.day), [1, 2, 3]);
});

test('agent chỉ lắng nghe loopback và trả health không cần chữ ký cho origin hợp lệ', async () => {
  const fake: Fake = { calls: [], browsersCreated: [] };
  const agent = fakeAgent([devA], () => NOW, fake);
  await assert.rejects(() => agent.listen(0, '0.0.0.0'), /loopback/);
  const server = await agent.listen(0, '127.0.0.1');
  const port = (server.address() as AddressInfo).port;
  try {
    const ok = await fetch(`http://127.0.0.1:${port}/v1/health`, { headers: { origin: ORIGIN } });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN);
    const denied = await fetch(`http://127.0.0.1:${port}/v1/health`, { headers: { origin: 'https://evil.example' } });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
  } finally {
    await agent.stop();
  }
});
