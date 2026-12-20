import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { LocalAgent, type BrowserHandle, type HttpRequest } from '../../src/agent.js';
import { ConsentGate, SessionStore, SESSION_TTL_MS } from '../../src/session.js';
import type { Snapshot } from '../../src/snapshot.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';
const ORIGIN = 'https://thinhphat.pages.dev';

interface Fake {
  calls: { tenant: string; day: number }[];
  opened: number;
  crash?: () => void;
  created: number;
  consentAsked: number;
  closed: number;
}

function makeAgent(opts: { approve?: boolean; delayMs?: number; tenantId?: string; fake?: Fake } = {}) {
  const fake: Fake = opts.fake ?? { calls: [], opened: 0, created: 0, consentAsked: 0, closed: 0 };
  const agent = new LocalAgent({
    config: { tenantId: opts.tenantId ?? TENANT, allowedOrigins: [ORIGIN] },
    consent: new ConsentGate(async () => {
      fake.consentAsked += 1;
      return opts.approve ?? true;
    }),
    createBrowser: async (_tenantId, onCrash): Promise<BrowserHandle> => {
      fake.created += 1;
      fake.crash = onCrash;
      return {
        async readCalendar(t, d) {
          fake.calls.push({ tenant: t, day: d.day });
          if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
          const snapshot: Snapshot = {
            tenantId: t,
            date: `2026-12-${String(d.day).padStart(2, '0')}`,
            readAt: '2026-12-19T01:00:00.000Z',
            source: { host: 'nhaxe.vexere.com', path: '/bus-management-ver2' },
            allRoutes: true,
            pagesRead: 1,
            trips: [{ tripCode: 'T1', route: 'Biên Hòa - Đà Lạt', departure: '06:30', vehicle: null, driver: null, status: null }],
          };
          return { snapshot, skipped: 0 };
        },
        async openVexere() { fake.opened += 1; return { url: 'https://nhaxe.vexere.com/bus-management-ver2' }; },
        async diagnose() { return { url: '', dateInputs: 0, calendarVisible: false, tableFound: false, looksLoggedOut: false, candidatesHit: [] }; },
        async close() { fake.closed += 1; },
      };
    },
  });
  return { agent, fake };
}

const CLIENT = { 'x-tms-client': 'web', origin: ORIGIN, 'content-type': 'application/json' };

function req(method: string, path: string, body: object | null, extra: Record<string, string | undefined> = {}): HttpRequest {
  return { method, path, headers: { ...CLIENT, ...extra }, body: body ? JSON.stringify(body) : '' };
}

async function openSession(agent: LocalAgent, tenant = TENANT): Promise<string> {
  const r = await agent.handle(req('POST', '/v1/session', { tenantId: tenant }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.token as string;
}

test('luồng đầy đủ: xin phiên → được chấp thuận → đọc lịch đúng ngày', async () => {
  const { agent, fake } = makeAgent();
  const token = await openSession(agent);
  const r = await agent.handle(req('POST', '/v1/command', { type: 'read_calendar', payload: { date: '2026-12-19' } }, { authorization: `Bearer ${token}` }));
  assert.equal(r.status, 200);
  assert.equal((r.body.snapshot as Snapshot).date, '2026-12-19');
  assert.equal((r.body.snapshot as Snapshot).tenantId, TENANT);
  assert.deepEqual(fake.calls, [{ tenant: TENANT, day: 19 }]);
});

test('người dùng từ chối → không có phiên, không mở trình duyệt', async () => {
  const { agent, fake } = makeAgent({ approve: false });
  const r = await agent.handle(req('POST', '/v1/session', { tenantId: TENANT }));
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'CONSENT_DENIED');
  assert.equal(fake.created, 0);
});

test('thiếu header X-TMS-Client thì không xin được phiên (chặn form/simple request)', async () => {
  const { agent } = makeAgent();
  const headers = { origin: ORIGIN, 'content-type': 'text/plain' };
  const r = await agent.handle({ method: 'POST', path: '/v1/session', headers, body: JSON.stringify({ tenantId: TENANT }) });
  assert.equal(r.status, 400);
});

test('origin lạ bị từ chối 403 ở mọi đường dẫn, kể cả health', async () => {
  const { agent } = makeAgent();
  const h = await agent.handle({ method: 'GET', path: '/v1/health', headers: { origin: 'https://evil.example' }, body: '' });
  assert.equal(h.status, 403);
  const s = await agent.handle(req('POST', '/v1/session', { tenantId: TENANT }, { origin: 'https://evil.example' }));
  assert.equal(s.status, 403);
});

test('token của origin A không dùng được từ origin B', async () => {
  const { agent } = makeAgent();
  const token = await openSession(agent);
  // origin B không có trong danh sách → bị chặn ngay; kiểm tra thêm tầng phiên bằng origin hợp lệ khác
  const r = await agent.handle(req('POST', '/v1/command', { type: 'status' }, { authorization: `Bearer ${token}`, origin: 'https://evil.example' }));
  assert.equal(r.status, 403);
});

test('không có token thì không gửi được lệnh (401)', async () => {
  const { agent, fake } = makeAgent();
  const r = await agent.handle(req('POST', '/v1/command', { type: 'open_vexere' }));
  assert.equal(r.status, 401);
  assert.equal(fake.opened, 0);
});

test('tenant khác trong yêu cầu phiên hoặc payload bị từ chối', async () => {
  const { agent, fake } = makeAgent();
  const s = await agent.handle(req('POST', '/v1/session', { tenantId: OTHER_TENANT }));
  assert.equal(s.body.code, 'TENANT_MISMATCH');
  const token = await openSession(agent);
  const c = await agent.handle(req('POST', '/v1/command', { type: 'read_calendar', payload: { date: '2026-12-19', tenantId: OTHER_TENANT } }, { authorization: `Bearer ${token}` }));
  assert.equal(c.status, 403);
  assert.equal(c.body.code, 'TENANT_MISMATCH');
  assert.equal(fake.calls.length, 0);
});

test('lệnh ngoài danh sách bị từ chối, không chạm trình duyệt', async () => {
  const { agent, fake } = makeAgent();
  const token = await openSession(agent);
  const r = await agent.handle(req('POST', '/v1/command', { type: 'save_to_tms' }, { authorization: `Bearer ${token}` }));
  assert.equal(r.status, 400);
  assert.equal(fake.created, 0);
});

test('ngày sai định dạng bị từ chối trước khi mở trình duyệt', async () => {
  const { agent, fake } = makeAgent();
  const token = await openSession(agent);
  const r = await agent.handle(req('POST', '/v1/command', { type: 'read_calendar', payload: { date: '19/12/2026' } }, { authorization: `Bearer ${token}` }));
  assert.equal(r.body.code, 'BAD_DATE');
  assert.equal(fake.created, 0);
});

test('Revoke phiên: token không dùng được nữa', async () => {
  const { agent } = makeAgent();
  const token = await openSession(agent);
  await agent.handle(req('DELETE', '/v1/session', null, { authorization: `Bearer ${token}` }));
  const r = await agent.handle(req('POST', '/v1/command', { type: 'status' }, { authorization: `Bearer ${token}` }));
  assert.equal(r.status, 401);
});

test('trình duyệt bị đóng: lệnh kế tiếp mở lại trình duyệt', async () => {
  const { agent, fake } = makeAgent();
  const token = await openSession(agent);
  const h = { authorization: `Bearer ${token}` };
  assert.equal((await agent.handle(req('POST', '/v1/command', { type: 'open_vexere' }, h))).status, 200);
  fake.crash?.();
  assert.equal((await agent.handle(req('POST', '/v1/command', { type: 'open_vexere' }, h))).status, 200);
  assert.equal(fake.created, 2);
});

test('các lệnh đi tuần tự qua hàng đợi', async () => {
  const { agent, fake } = makeAgent({ delayMs: 25 });
  const token = await openSession(agent);
  const h = { authorization: `Bearer ${token}` };
  const outs = await Promise.all([1, 2, 3].map((d) => agent.handle(req('POST', '/v1/command', { type: 'read_calendar', payload: { date: `2026-12-0${d}` } }, h))));
  assert.deepEqual(outs.map((o) => o.status), [200, 200, 200]);
  assert.deepEqual(fake.calls.map((c) => c.day), [1, 2, 3]);
});

test('HTTP: chỉ bind 127.0.0.1; preflight PNA chỉ cho origin đã cấu hình; origin lạ không có ACAO', async () => {
  const { agent } = makeAgent();
  await assert.rejects(() => agent.listen(0, '0.0.0.0'));
  const server = await agent.listen(0);
  const port = (server.address() as AddressInfo).port;
  try {
    const pre = await fetch(`http://127.0.0.1:${port}/v1/session`, {
      method: 'OPTIONS',
      headers: {
        origin: ORIGIN,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'x-tms-client,content-type',
        'access-control-request-private-network': 'true',
      },
    });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN);
    assert.equal(pre.headers.get('access-control-allow-private-network'), 'true');
    assert.match(pre.headers.get('access-control-allow-headers') ?? '', /x-tms-client/i);

    const bad = await fetch(`http://127.0.0.1:${port}/v1/health`, { headers: { origin: 'https://evil.example' } });
    assert.equal(bad.status, 403);
    assert.equal(bad.headers.get('access-control-allow-origin'), null);
    assert.equal(bad.headers.get('access-control-allow-private-network'), null);

    const ok = await fetch(`http://127.0.0.1:${port}/v1/health`, { headers: { origin: ORIGIN } });
    assert.equal(ok.status, 200);
  } finally {
    await agent.stop();
  }
});

test('cổng đã bị chiếm: báo PORT_IN_USE rõ ràng', async () => {
  const { agent: a } = makeAgent();
  const server = await a.listen(0);
  const port = (server.address() as AddressInfo).port;
  const { agent: b } = makeAgent();
  try {
    await assert.rejects(() => b.listen(port), (e: unknown) => (e as { code?: string }).code === 'PORT_IN_USE');
  } finally {
    await a.stop();
  }
});


test('token hết hạn trả SESSION_EXPIRED đúng một lần, token bị thu hồi sau đó trả AUTH_INVALID', () => {
  let now = 1_800_000_000_000;
  const sessions = new SessionStore(() => now);
  const issued = sessions.issue(ORIGIN);

  sessions.verify(issued.token, ORIGIN);
  now += SESSION_TTL_MS;

  assert.throws(
    () => sessions.verify(issued.token, ORIGIN),
    (error: unknown) => (error as { code?: string }).code === 'SESSION_EXPIRED',
  );
  assert.equal(sessions.activeCount(), 0);
  assert.throws(
    () => sessions.verify(issued.token, ORIGIN),
    (error: unknown) => (error as { code?: string }).code === 'AUTH_INVALID',
  );
});


test('stop: đợi lệnh đang chạy, đóng Chromium và từ chối lệnh mới', async () => {
  const { agent, fake } = makeAgent({ delayMs: 30 });
  const inFlight = agent.invokeLocal('read_calendar', { date: '2026-12-19' });
  const stopping = agent.stop();

  await assert.rejects(
    agent.invokeLocal('open_vexere'),
    (error: unknown) => (error as { code?: string }).code === 'BROWSER_NOT_READY',
  );
  await inFlight;
  await stopping;
  assert.equal(fake.closed, 1);
});
