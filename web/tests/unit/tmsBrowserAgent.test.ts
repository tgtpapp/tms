// Kiểm thử client TMS Browser Local Agent (không cần máy agent thật). Chạy bằng `npm run test:unit`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TmsBrowserAgent, normalizeAgentUrl, explainFailure, localIsoDate, isValidIsoDate, verifyCalendarDate, TMS_AGENT_DEFAULT_URL, type CalendarResult } from '../../src/lib/tmsBrowserAgent.ts';

const T = '11111111-1111-4111-8111-111111111111';
type Call = { url: string; init: RequestInit };

function fakeFetch(handler: (url: string, init: RequestInit) => { status: number; body: unknown } | 'network'): { fn: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    const r = handler(url, init ?? {});
    if (r === 'network') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { fn, calls };
}

test('normalizeAgentUrl: chỉ chấp nhận http://127.0.0.1:<cổng>', () => {
  assert.equal(normalizeAgentUrl('http://127.0.0.1:47821'), 'http://127.0.0.1:47821');
  assert.equal(normalizeAgentUrl('http://127.0.0.1:47821/'), 'http://127.0.0.1:47821');
  assert.equal(normalizeAgentUrl('http://127.0.0.1:47822'), 'http://127.0.0.1:47822');
  assert.equal(normalizeAgentUrl('http://127.0.0.1'), TMS_AGENT_DEFAULT_URL);
  assert.equal(normalizeAgentUrl('http://127.0.0.1:1023'), TMS_AGENT_DEFAULT_URL);
  assert.equal(normalizeAgentUrl('http://127.0.0.1:47821/?unexpected=1'), TMS_AGENT_DEFAULT_URL);
  assert.equal(normalizeAgentUrl('http://localhost:47821'), TMS_AGENT_DEFAULT_URL);
  assert.equal(normalizeAgentUrl('https://127.0.0.1:47821'), TMS_AGENT_DEFAULT_URL);
  assert.equal(normalizeAgentUrl('http://192.168.1.10:47821'), TMS_AGENT_DEFAULT_URL);
  assert.equal(normalizeAgentUrl('http://user:pw@127.0.0.1:47821'), TMS_AGENT_DEFAULT_URL);
  assert.equal(normalizeAgentUrl('http://127.0.0.1:47821/evil'), TMS_AGENT_DEFAULT_URL);
  assert.equal(normalizeAgentUrl('not a url'), TMS_AGENT_DEFAULT_URL);
  assert.equal(normalizeAgentUrl(undefined), TMS_AGENT_DEFAULT_URL);
});

test('health: không gửi token, không dùng credentials', async () => {
  const { fn, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, version: '0.2.0' } }));
  const a = new TmsBrowserAgent({ baseUrl: TMS_AGENT_DEFAULT_URL, tenantId: T, fetchImpl: fn });
  assert.deepEqual(await a.health(), { version: '0.2.0' });
  assert.equal(calls[0].url, 'http://127.0.0.1:47821/v1/health');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, undefined);
});

test('pair: gửi X-TMS-Client và tenant; token lưu trong bộ nhớ', async () => {
  const { fn, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, token: 'tok-abc', expiresAt: '2099-01-01T00:00:00.000Z' } }));
  const a = new TmsBrowserAgent({ baseUrl: TMS_AGENT_DEFAULT_URL, tenantId: T.toUpperCase(), fetchImpl: fn });
  await a.pair();
  const h = calls[0].init.headers as Record<string, string>;
  assert.equal(h['X-TMS-Client'], 'web');
  assert.equal(JSON.parse(String(calls[0].init.body)).tenantId, T);
  assert.equal(a.isPaired, true);
  assert.equal(a.sessionExpiresAt, '2099-01-01T00:00:00.000Z');
});

test('pair: từ chối phiên đã hết hạn ngay khi nhận phản hồi', async () => {
  const { fn } = fakeFetch(() => ({ status: 200, body: { ok: true, token: 'expired-token', expiresAt: '2020-01-01T00:00:00.000Z' } }));
  const a = new TmsBrowserAgent({ baseUrl: TMS_AGENT_DEFAULT_URL, tenantId: T, fetchImpl: fn });
  await assert.rejects(a.pair(), (e: { code?: string }) => e.code === 'INTERNAL');
  assert.equal(a.isPaired, false);
  assert.equal(a.sessionExpiresAt, null);
});

test('command: gắn Bearer, tenant và header chống CSRF', async () => {
  const { fn, calls } = fakeFetch((url) => url.endsWith('/v1/session')
    ? { status: 200, body: { ok: true, token: 'tok-1', expiresAt: '2099-01-01T00:00:00.000Z' } }
    : { status: 200, body: { ok: true, date: '2026-12-01', skipped: 0, snapshot: {} } });
  const a = new TmsBrowserAgent({ baseUrl: TMS_AGENT_DEFAULT_URL, tenantId: T, fetchImpl: fn });
  await a.pair();
  await a.command('read_calendar', { date: '2026-12-01' });
  const c = calls[1];
  assert.equal((c.init.headers as Record<string, string>).Authorization, 'Bearer tok-1');
  assert.equal((c.init.headers as Record<string, string>)['X-TMS-Client'], 'web');
  const body = JSON.parse(String(c.init.body));
  assert.equal(body.type, 'read_calendar');
  assert.equal(body.payload.date, '2026-12-01');
  assert.equal(body.payload.tenantId, T);
});

test('command khi chưa ghép nối: báo AUTH_INVALID, không gọi mạng', async () => {
  const { fn, calls } = fakeFetch(() => ({ status: 200, body: { ok: true } }));
  const a = new TmsBrowserAgent({ baseUrl: TMS_AGENT_DEFAULT_URL, tenantId: T, fetchImpl: fn });
  await assert.rejects(a.command('status'), (e: { code?: string }) => e.code === 'AUTH_INVALID');
  assert.equal(calls.length, 0);
});

test('mất kết nối mạng: thông báo tiếng Việt, không lộ lỗi thô', async () => {
  const { fn } = fakeFetch(() => 'network');
  const a = new TmsBrowserAgent({ baseUrl: TMS_AGENT_DEFAULT_URL, tenantId: T, fetchImpl: fn });
  await assert.rejects(a.health(), (e: { code?: string; message?: string; action?: string }) => {
    assert.equal(e.code, 'AGENT_UNREACHABLE');
    assert.ok(e.message?.includes('Không kết nối được'));
    assert.ok(e.action?.includes('khay hệ thống'));
    assert.ok(!String(e.message).includes('Failed to fetch'));
    return true;
  });
});

test('401/SESSION_EXPIRED xóa token để buộc ghép nối lại', async () => {
  let n = 0;
  const { fn } = fakeFetch((url) => {
    if (url.endsWith('/v1/session')) return { status: 200, body: { ok: true, token: 'tok-2', expiresAt: '2099-01-01T00:00:00.000Z' } };
    n++;
    return { status: 401, body: { ok: false, code: 'SESSION_EXPIRED', message: 'hết hạn', action: '' } };
  });
  const a = new TmsBrowserAgent({ baseUrl: TMS_AGENT_DEFAULT_URL, tenantId: T, fetchImpl: fn });
  await a.pair();
  await assert.rejects(a.command('status'), (e: { code?: string }) => e.code === 'SESSION_EXPIRED');
  assert.equal(a.isPaired, false);
  assert.equal(n, 1);
});

test('từ chối chấp thuận: thông báo rõ, không ghép nối', async () => {
  const { fn } = fakeFetch(() => ({ status: 403, body: { ok: false, code: 'CONSENT_DENIED', message: 'x', action: '' } }));
  const a = new TmsBrowserAgent({ baseUrl: TMS_AGENT_DEFAULT_URL, tenantId: T, fetchImpl: fn });
  await assert.rejects(a.pair(), (e: { code?: string; message?: string }) => e.code === 'CONSENT_DENIED' && !!e.message?.includes('Chưa chấp thuận'));
  assert.equal(a.isPaired, false);
});

test('disconnect: xóa token ngay cả khi agent không phản hồi', async () => {
  const { fn } = fakeFetch((url) => (url.endsWith('/v1/session') ? { status: 200, body: { ok: true, token: 't', expiresAt: '2099-01-01T00:00:00.000Z' } } : 'network'));
  const a = new TmsBrowserAgent({ baseUrl: TMS_AGENT_DEFAULT_URL, tenantId: T, fetchImpl: fn });
  await a.pair();
  await a.disconnect();
  assert.equal(a.isPaired, false);
});

test('explainFailure: mã đã biết có hướng dẫn, mã lạ có thông báo dự phòng', () => {
  assert.ok(explainFailure('VEXERE_DATE_PICKER_NOT_FOUND').message.includes('ô chọn ngày'));
  assert.ok(explainFailure('VEXERE_DATA_NOT_LOADED').message.includes('chưa tải xong'));
  const u = explainFailure('ZZZ', 'Thông điệp từ agent');
  assert.equal(u.message, 'Thông điệp từ agent');
  assert.ok(u.action.includes('nhật ký'));
});

test('isValidIsoDate: chặn ngày không tồn tại và sai định dạng', () => {
  assert.equal(isValidIsoDate('2026-12-19'), true);
  assert.equal(isValidIsoDate('2024-02-29'), true);
  assert.equal(isValidIsoDate('2026-02-31'), false);
  assert.equal(isValidIsoDate('2026-13-01'), false);
  assert.equal(isValidIsoDate('19/12/2026'), false);
  assert.equal(isValidIsoDate(''), false);
});

test('localIsoDate: dùng ngày theo giờ máy, không lệch múi giờ', () => {
  assert.equal(localIsoDate(new Date(2026, 11, 19, 0, 30)), '2026-12-19');
  assert.equal(localIsoDate(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});

test('verifyCalendarDate: ngày khớp thì qua, lệch thì báo không đổi được ngày', () => {
  const ok: CalendarResult = { date: '2026-11-03', skipped: 0, snapshot: { date: '2026-11-03', readAt: 'x', allRoutes: true, pagesRead: 1, trips: [] } };
  assert.equal(verifyCalendarDate(ok, '2026-11-03'), null);
  const bad: CalendarResult = { ...ok, snapshot: { ...ok.snapshot, date: '2026-11-04' } };
  assert.equal(verifyCalendarDate(bad, '2026-11-03')?.code, 'VEXERE_DATE_MISMATCH');
});


test('pair: từ chối token có expiresAt thiếu hoặc không hợp lệ', async () => {
  const { fn } = fakeFetch(() => ({
    status: 200,
    body: { ok: true, token: 'tok-invalid-expiry', expiresAt: 'not-a-date' },
  }));
  const a = new TmsBrowserAgent({ baseUrl: TMS_AGENT_DEFAULT_URL, tenantId: T, fetchImpl: fn });
  await assert.rejects(
    a.pair(),
    (e: { code?: string }) => e.code === 'INTERNAL',
  );
  assert.equal(a.isPaired, false);
  assert.equal(a.sessionExpiresAt, null);
});


test('pair lại: thu hồi token cũ và xóa trạng thái nếu lần ghép nối mới bị từ chối', async () => {
  let sessions = 0;
  const { fn, calls } = fakeFetch((url, init) => {
    if (url.endsWith('/v1/session') && init.method === 'POST') {
      sessions += 1;
      return sessions === 1
        ? { status: 200, body: { ok: true, token: 'tok-old', expiresAt: '2099-01-01T00:00:00.000Z' } }
        : { status: 403, body: { ok: false, code: 'CONSENT_DENIED', message: 'denied', action: '' } };
    }
    return { status: 200, body: { ok: true } };
  });
  const a = new TmsBrowserAgent({ baseUrl: TMS_AGENT_DEFAULT_URL, tenantId: T, fetchImpl: fn });
  await a.pair();
  assert.equal(a.isPaired, true);
  await assert.rejects(a.pair(), (e: { code?: string }) => e.code === 'CONSENT_DENIED');
  assert.equal(a.isPaired, false);
  assert.equal(calls.some((call) => call.init.method === 'DELETE'), true);
});
