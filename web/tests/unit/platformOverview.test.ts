// Kiểm thử logic thuần của Tổng quan nền tảng (Platform Overview).
// Chạy bằng `npm run test:unit`. Quan trọng nhất: không có dữ liệu ⇒ UNKNOWN/UNAVAILABLE,
// không suy diễn SV1 sang SV2, không tạo cảnh báo/PASS giả.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activityDailyCounts, activityRangeStart, buildActivity, buildAlerts, buildOverview,
  capacityLevel, capacityTier, classifySecurity, computeCapacity, estimateGrowthAndForecast,
  filterActivity, latestScan, mapAiWorkforceState, mapInfraLevel, sv2RowsOf, cloudflareRowsOf,
  summarizeTenants, worstLevel,
  type OverviewSources, type SourceResult, type SecurityOverview,
} from '../../src/lib/platformOverview.ts';

const ok = <T>(value: T, elapsedMs = 5): SourceResult<T> => ({ ok: true, value, elapsedMs });
const err = <T>(error: string, elapsedMs = 5): SourceResult<T> => ({ ok: false, value: null, error, elapsedMs });

function baseSources(overrides: Partial<OverviewSources> = {}): OverviewSources {
  return {
    now: '2026-12-29T10:00:00.000Z',
    tenants: ok([
      { id: 't1', code: 'a', name: 'A', status: 'active', has_owner: true, owner_pending: false, subscription_plan: 'basic', trial_started_at: null, trial_ends_at: null, subscription_expires_at: null, gemini_connected: false, gemini_model: null },
    ]),
    healthStats: ok([{ key: 'neon', value: { ok: true, configured: true }, updated_at: '2026-12-29T02:00:00Z' }]),
    storageStats: ok({
      database_bytes: 100 * 1024 * 1024, storage_bytes: 200 * 1024 * 1024, storage_objects: 12,
      buckets: [], updated_at: '2026-12-29T09:59:00Z',
    }),
    infrastructure: ok([]),
    selfHealSettings: ok({ enabled: false, schedule_mode: 'manual', start_time: '00:00', end_time: '05:00', weekdays: [0, 1, 2, 3, 4, 5, 6], date_from: null, date_to: null, selected_dates: [], timezone: 'Asia/Ho_Chi_Minh', stop_requested: false }),
    selfHealRuns: ok([]),
    auditLogs: ok([]),
    aiModels: ok([]),
    ...overrides,
  };
}

/* ---------- capacity ---------- */

test('capacity: ngưỡng cảnh báo 70 / 85 / 95%', () => {
  assert.equal(capacityTier(10), 'ok');
  assert.equal(capacityTier(69.9), 'ok');
  assert.equal(capacityTier(70), 'warn70');
  assert.equal(capacityTier(84.9), 'warn70');
  assert.equal(capacityTier(85), 'warn85');
  assert.equal(capacityTier(94.9), 'warn85');
  assert.equal(capacityTier(95), 'critical95');
  assert.equal(capacityTier(100), 'critical95');
  assert.equal(capacityLevel(50), 'HEALTHY');
  assert.equal(capacityLevel(75), 'WARNING');
  assert.equal(capacityLevel(95), 'CRITICAL');
});

test('capacity: thiếu dung lượng hoặc giới hạn ⇒ UNKNOWN, không ước tính', () => {
  assert.equal(computeCapacity(null, 1024).level, 'UNKNOWN');
  assert.equal(computeCapacity(100, null).level, 'UNKNOWN');
  assert.equal(computeCapacity(100, 0).level, 'UNKNOWN');
  assert.equal(computeCapacity(100, -1).level, 'UNKNOWN');
  assert.equal(computeCapacity(NaN, 1024).level, 'UNKNOWN');
  assert.equal(computeCapacity(100, 1024).pct, (100 / 1024) * 100);
});

test('growth: ước tính từ lịch sử thật; thiếu dữ liệu ⇒ null', () => {
  const limit = 1024 * 1024 * 1024;
  const now = Date.UTC(2026, 11, 29);
  // 2 điểm, tăng 1 MB/ngày
  const history = [
    { at: Date.UTC(2026, 11, 1), bytes: 500 * 1024 * 1024 },
    { at: Date.UTC(2026, 11, 29), bytes: 528 * 1024 * 1024 },
  ];
  const est = estimateGrowthAndForecast(history, limit, now);
  assert.ok(est, 'phải ước tính được khi có đủ lịch sử');
  assert.equal(Math.round(est!.dailyGrowthBytes / 1024 / 1024), 1);
  assert.ok(est!.daysToLimit > 0 && est!.daysToLimit < 3650);
  // thiếu lịch sử
  assert.equal(estimateGrowthAndForecast([], limit, now), null);
  assert.equal(estimateGrowthAndForecast([{ at: now, bytes: 1 }], limit, now), null);
  // không tăng trưởng ⇒ không dự báo
  const flat = [{ at: Date.UTC(2026, 11, 1), bytes: 100 }, { at: Date.UTC(2026, 11, 2), bytes: 100 }];
  assert.equal(estimateGrowthAndForecast(flat, limit, now), null);
});

/* ---------- health mapping ---------- */

test('mapInfraLevel: chỉ map giá trị có bằng chứng, thiếu dữ liệu = UNKNOWN', () => {
  assert.equal(mapInfraLevel('ok'), 'HEALTHY');
  assert.equal(mapInfraLevel('degraded'), 'WARNING');
  assert.equal(mapInfraLevel('down'), 'CRITICAL');
  assert.equal(mapInfraLevel(null), 'UNKNOWN');
  assert.equal(mapInfraLevel(undefined), 'UNKNOWN');
  assert.equal(mapInfraLevel('pending'), 'UNKNOWN');
});

test('worstLevel: UNKNOWN không bị ẩn, CRITICAL/BLOCKED thắng', () => {
  assert.equal(worstLevel('HEALTHY', 'UNKNOWN'), 'UNKNOWN');
  assert.equal(worstLevel('HEALTHY', 'WARNING'), 'WARNING');
  assert.equal(worstLevel('WARNING', 'CRITICAL'), 'CRITICAL');
  assert.equal(worstLevel('BLOCKED', 'HEALTHY'), 'BLOCKED');
});

/* ---------- AI workforce ---------- */

const settings = (patch: Record<string, unknown> = {}) => ({
  enabled: false, schedule_mode: 'manual', start_time: '00:00', end_time: '05:00',
  weekdays: [0, 1, 2, 3, 4, 5, 6], date_from: null, date_to: null, selected_dates: [],
  timezone: 'Asia/Ho_Chi_Minh', stop_requested: false, ...patch,
});

test('AI: IDLE khi không có run thật; không hiển thị đang chạy', () => {
  assert.equal(mapAiWorkforceState(settings(), []).state, 'IDLE');
  assert.equal(mapAiWorkforceState(settings({ enabled: true }), []).state, 'IDLE');
});

test('AI: RUNNING/SCANNING/REPAIRING chỉ khi có run hoạt động thật', () => {
  const running = [{ id: 'r1', requested_at: '2026-12-29T09:00:00Z', status: 'running', mode: 'manual', details: {} }];
  assert.equal(mapAiWorkforceState(settings(), running).state, 'RUNNING');
  const scanning = [{ id: 'r2', requested_at: '2026-12-29T09:00:00Z', status: 'running', mode: 'manual', details: { scan_depth: 'deep', scan_state: 'running' } }];
  assert.equal(mapAiWorkforceState(settings(), scanning).state, 'SCANNING');
  const repairing = [{ id: 'r3', requested_at: '2026-12-29T09:00:00Z', status: 'running', mode: 'manual', details: { worker_runs: [{ id: 1, status: 'running' }] } }];
  assert.equal(mapAiWorkforceState(settings(), repairing).state, 'REPAIRING');
});

test('AI: PASS/FAIL chỉ từ lượt run cuối thật; BLOCKED khi dừng khẩn cấp', () => {
  const success = [{ id: 'r1', requested_at: '2026-12-29T08:00:00Z', status: 'success', mode: 'manual', details: {} }];
  assert.equal(mapAiWorkforceState(settings(), success).state, 'PASS');
  const failure = [{ id: 'r2', requested_at: '2026-12-29T08:00:00Z', status: 'failure', mode: 'manual', details: {} }];
  assert.equal(mapAiWorkforceState(settings(), failure).state, 'FAIL');
  assert.equal(mapAiWorkforceState(settings({ stop_requested: true }), success).state, 'BLOCKED');
  assert.equal(mapAiWorkforceState(null, success).state, 'UNKNOWN');
});

/* ---------- tenants ---------- */

test('tenants: tổng hợp thật + cảnh báo gian hạn', () => {
  const now = Date.UTC(2026, 11, 29);
  const rows = [
    { id: '1', code: 'a', name: 'A', status: 'active', has_owner: true, owner_pending: false, subscription_plan: 'trial', trial_started_at: '2026-12-20T00:00:00Z', trial_ends_at: '2027-01-05T00:00:00Z', subscription_expires_at: null, gemini_connected: false, gemini_model: null },
    { id: '2', code: 'b', name: 'B', status: 'suspended', has_owner: false, owner_pending: false, subscription_plan: 'basic', trial_started_at: null, trial_ends_at: null, subscription_expires_at: '2027-01-01T00:00:00Z', gemini_connected: true, gemini_model: 'm' },
    { id: '3', code: 'c', name: 'C', status: 'pending', has_owner: true, owner_pending: false, subscription_plan: 'premium', trial_started_at: null, trial_ends_at: null, subscription_expires_at: '2027-06-01T00:00:00Z', gemini_connected: false, gemini_model: null },
  ];
  const s = summarizeTenants(rows, now);
  assert.equal(s.total, 3);
  assert.equal(s.active, 1);
  assert.equal(s.suspended, 1);
  assert.equal(s.pending, 1);
  assert.equal(s.withoutOwner, 1);
  assert.equal(s.expiringSoon.length, 2);
  assert.equal(s.userStats.level, 'UNKNOWN');
  assert.equal(s.userStats.source, 'UNAVAILABLE');
});

/* ---------- alerts ---------- */

test('alerts: cảnh báo dung lượng đúng ngưỡng, không tạo cảnh báo giả', () => {
  const mkCapacity = (id: string, name: string, pct: number | null) => ({
    id, name, server: 'SV1' as const, usedBytes: pct === null ? null : 1, limitBytes: pct === null ? null : 1,
    limitSource: 'plan' as const, pct, level: pct === null ? 'UNKNOWN' as const : pct >= 95 ? 'CRITICAL' as const : pct >= 70 ? 'WARNING' as const : 'HEALTHY' as const,
    source: 'LIVE' as const, detail: '', updatedAt: '2026-12-29T09:00:00Z',
    growth: { available: false, dailyGrowthBytes: null, detail: '' }, forecast: null,
  });
  const alerts = buildAlerts({
    capacity: [mkCapacity('a', 'Database SV1', 72), mkCapacity('b', 'Storage SV1', 96), mkCapacity('c', 'Băng thông', null)],
    components: [], tenants: { total: 0, active: 0, suspended: 0, pending: 0, withoutOwner: 0, expiringSoon: [], userStats: { level: 'UNAVAILABLE', source: 'UNAVAILABLE', detail: '' } },
    runs: [], audit: [], backup: { level: 'HEALTHY', at: null }, nowMs: Date.UTC(2026, 11, 29),
  });
  const db = alerts.find((a) => a.component === 'Database SV1');
  const store = alerts.find((a) => a.component === 'Storage SV1');
  assert.ok(db && db.level === 'WARNING' && db.cause.includes('72%'));
  assert.ok(store && store.level === 'CRITICAL');
  assert.equal(alerts.filter((a) => a.component === 'Băng thông').length, 0);
});

test('alerts: run thất bại thành WARNING, có bằng chứng xử lý sau ⇒ đang xử lý', () => {
  const now = Date.UTC(2026, 11, 29);
  const runs = [
    { id: 'f1', requested_at: '2026-12-28T01:00:00Z', status: 'failure', mode: 'manual', details: {} },
    { id: 's1', requested_at: '2026-12-28T02:00:00Z', status: 'success', mode: 'manual', details: {} },
  ];
  const alerts = buildAlerts({
    capacity: [], components: [],
    tenants: { total: 0, active: 0, suspended: 0, pending: 0, withoutOwner: 0, expiringSoon: [], userStats: { level: 'UNAVAILABLE', source: 'UNAVAILABLE', detail: '' } },
    runs, audit: [], backup: { level: 'HEALTHY', at: null }, nowMs: now,
  });
  const fail = alerts.find((a) => a.component === 'AI Self-Healing' && a.level === 'WARNING');
  assert.ok(fail);
  assert.equal(fail!.status, 'đang xử lý');
});

test('alerts: id không trùng khi nhiều cảnh báo cùng thành phần/thời điểm (tránh trùng key React)', () => {
  const alerts = buildAlerts({
    capacity: [],
    components: [
      { id: 'backup', name: 'Backup & Restore', group: 'Bảo mật', level: 'WARNING', source: 'CACHED', lastCheckedAt: '2026-12-29T09:00:00Z', latencyMs: null, detail: 'd', message: 'm', errors: [], incidents: [], openIn: 'infrastructure' },
    ],
    tenants: { total: 2, active: 1, suspended: 1, pending: 0, withoutOwner: 2, expiringSoon: [], userStats: { level: 'UNKNOWN', source: 'UNAVAILABLE', detail: '' } },
    runs: [], audit: [], backup: { level: 'WARNING', at: '2026-12-29T09:00:00Z' }, nowMs: Date.UTC(2026, 11, 29),
  });
  const ids = alerts.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length, 'id cảnh báo phải độc nhất');
  // Có đủ 3 cảnh báo: backup WARNING (component), backup WARNING (backup), quản lý nhà xe (không chủ + tạm ngưng)
  assert.ok(alerts.length >= 3);
});

/* ---------- activity ---------- */

test('activity: xây dựng, lọc theo thời gian/thành phần/mức độ và đếm theo ngày', () => {
  const now = Date.UTC(2026, 11, 29, 12);
  const audit = [
    { id: 1, tenant_id: null, actor_id: 'u1', actor_email: 'a@x.com', action: 'lock_admin', entity: 'admins', entity_id: 'u2', detail: null, created_at: '2026-12-29T10:00:00Z' },
    { id: 2, tenant_id: null, actor_id: 'u1', actor_email: 'a@x.com', action: 'create', entity: 'tenants', entity_id: 't1', detail: null, created_at: '2026-12-28T10:00:00Z' },
  ];
  const runs = [
    { id: 'r1', requested_at: '2026-12-27T10:00:00Z', status: 'success', mode: 'scheduled', details: {} },
  ];
  const entries = buildActivity(audit, runs);
  assert.equal(entries.length, 3);
  assert.equal(entries[0]!.level, 'WARNING'); // lock_admin
  assert.equal(entries[0]!.kind, 'security');

  const filtered = filterActivity(entries, { fromMs: activityRangeStart('24h', now), component: 'all', level: 'all' });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0]!.action, 'lock_admin');

  const byLevel = filterActivity(entries, { fromMs: 0, component: 'all', level: 'WARNING' });
  assert.equal(byLevel.length, 1);

  const daily = activityDailyCounts(entries, activityRangeStart('7d', now), now);
  assert.ok(daily.length >= 7 && daily.length <= 30);
  const total = daily.reduce((s, d) => s + d.count, 0);
  assert.equal(total, 3);
});

/* ---------- buildOverview: quy tắc dữ liệu ---------- */

test('buildOverview: thành phần thiếu dữ liệu ⇒ UNKNOWN, không tự thành HEALTHY', () => {
  const sources = baseSources({
    tenants: err('tenants fail'),
    healthStats: err('network error'),
    storageStats: err('permission denied'),
  });
  const data = buildOverview(sources, { dbLimitMb: 512, fileLimitMb: 1024 });
  const tenant = data.health.find((h) => h.id === 'tms-tenant')!;
  assert.equal(tenant.level, 'UNKNOWN');
  assert.equal(tenant.source, 'LIVE');
  assert.ok(tenant.errors.length > 0);
  const sv1 = data.health.find((h) => h.id === 'supabase-sv1')!;
  assert.equal(sv1.level, 'UNKNOWN');
  assert.equal(data.overall.level !== 'HEALTHY' || data.overall.counts.HEALTHY === 0, true);
});

test('buildOverview: không dùng số liệu SV1 giả lập SV2; SV2 không đăng ký ⇒ UNKNOWN', () => {
  const sources = baseSources({ infrastructure: ok([]) });
  const data = buildOverview(sources, { dbLimitMb: 512, fileLimitMb: 1024 });
  const sv2 = data.health.find((h) => h.id === 'supabase-sv2')!;
  assert.equal(sv2.level, 'UNKNOWN');
  assert.match(sv2.detail, /không dùng số liệu SV1/);
  assert.equal(data.servers.sv2.registered, false);
  assert.equal(data.servers.sv2.syncItems[0]!.level, 'UNKNOWN');
  assert.equal(data.servers.sv2.syncItems[0]!.source, 'UNAVAILABLE');
});

test('buildOverview: Cloudflare và Supabase là thành phần riêng, không bị gộp', () => {
  const infra = [
    { id: '1', category_id: 'c1', category_code: 'net', category_name: 'network', provider_id: 'p1', provider_name: 'cloudflare', provider_display_name: 'Cloudflare', adapter_type: 'cloudflare', component_id: 'comp1', component_name: 'CDN', component_type: 'cdn', status: 'ok', endpoint: 'https://example.com', last_checked: '2026-12-29T09:00:00Z' },
    { id: '2', category_id: 'c2', category_code: 'db', category_name: 'database', provider_id: 'p2', provider_name: 'supabase', provider_display_name: 'Supabase SV2', adapter_type: 'supabase', component_id: 'comp2', component_name: 'Database', component_type: 'database', status: 'down', endpoint: 'https://sv2.example.com', last_checked: '2026-12-29T09:00:00Z' },
  ];
  const data = buildOverview(baseSources({ infrastructure: ok(infra) }), { dbLimitMb: 512, fileLimitMb: 1024 });
  const cf = data.health.find((h) => h.id === 'cloudflare')!;
  assert.equal(cf.level, 'HEALTHY');
  const sv2 = data.health.find((h) => h.id === 'supabase-sv2')!;
  assert.equal(sv2.level, 'CRITICAL');
  // SV2 capacity vẫn UNAVAILABLE (không có bộ đo dung lượng)
  const dbSv2 = data.capacity.find((c) => c.id === 'db-sv2')!;
  assert.equal(dbSv2.source, 'UNAVAILABLE');
  assert.equal(dbSv2.pct, null);
});

test('buildOverview: capacity giữ gauge thật (database/storage LIVE) + ngưỡng đúng', () => {
  const data = buildOverview(baseSources({
    storageStats: ok({
      database_bytes: 480 * 1024 * 1024, storage_bytes: 900 * 1024 * 1024, storage_objects: 1, buckets: [], updated_at: '2026-12-29T09:59:00Z',
    }),
  }), { dbLimitMb: 512, fileLimitMb: 1024 });
  const db = data.capacity.find((c) => c.id === 'db-sv1')!;
  assert.equal(db.source, 'LIVE');
  assert.equal(db.pct, 480 / 512 * 100);
  assert.equal(db.level, 'WARNING'); // 93.75% ≥ 85
  const store = data.capacity.find((c) => c.id === 'storage-sv1')!;
  assert.equal(store.pct, 900 / 1024 * 100);
  assert.equal(store.level, 'WARNING'); // 87.9%
  // bandwidth/cpu không có nguồn ⇒ UNAVAILABLE
  assert.equal(data.capacity.find((c) => c.id === 'bandwidth')!.source, 'UNAVAILABLE');
  assert.equal(data.capacity.find((c) => c.id === 'cpu-ram')!.source, 'UNAVAILABLE');
});

test('buildOverview: backup từ telemetry neon thật; restore/runtime UNAVAILABLE, không PASS giả', () => {
  // Snapshot là 10:00 UTC, telemetry backup 02:00 UTC cùng ngày: tuổi 8 giờ phải HEALTHY
  // bất kể đồng hồ CI thực tế đang ở ngày nào.
  const data = buildOverview(baseSources(), { dbLimitMb: 512, fileLimitMb: 1024 });
  const backup = data.health.find((h) => h.id === 'backup-restore')!;
  assert.equal(backup.level, 'HEALTHY');
  assert.equal(backup.source, 'CACHED');
  assert.equal(backup.lastCheckedAt, '2026-12-29T02:00:00Z');
  assert.equal(data.security.restoreTest.level, 'UNKNOWN');
  assert.equal(data.security.restoreTest.source, 'UNAVAILABLE');
  assert.equal(data.security.runtimeScan.level, 'UNKNOWN');
  assert.equal(data.security.runtimeScan.source, 'UNAVAILABLE');
  assert.match(data.security.restoreTest.detail, /restore test/);
});

test('sv2RowsOf / cloudflareRowsOf: phân loại theo tên và loại thành phần', () => {
  const rows = [
    { id: '1', category_id: 'c', category_code: 'c', category_name: 'db', provider_id: 'p1', provider_name: 'supabase', provider_display_name: 'Supabase SV2', adapter_type: 'supabase', component_id: 'x', component_name: 'db', component_type: 'database', status: 'ok', endpoint: null, last_checked: null },
    { id: '2', category_id: 'c', category_code: 'c', category_name: 'net', provider_id: 'p2', provider_name: 'cloudflare', provider_display_name: 'CF', adapter_type: 'cloudflare', component_id: 'y', component_name: 'cdn', component_type: 'cdn', status: 'ok', endpoint: null, last_checked: null },
    { id: '3', category_id: 'c', category_code: 'c', category_name: 'db', provider_id: 'p3', provider_name: 'supabase', provider_display_name: 'SV1 main', adapter_type: 'supabase', component_id: 'z', component_name: 'db', component_type: 'database', status: 'ok', endpoint: null, last_checked: null },
  ];
  assert.equal(sv2RowsOf(rows).length, 1);
  assert.equal(cloudflareRowsOf(rows).length, 1);
});

test('latestScan: chỉ trả lượt quét có kết quả thật', () => {
  const runs = [
    { id: 'r1', requested_at: '2026-12-29T01:00:00Z', status: 'success', mode: 'manual', details: { scan: { complete: true, coverage: { source_files_scanned: 10, source_files_eligible: 10, dependency_advisories: 'none' }, summary: { total: 2, critical: 1, high: 1, medium: 0 } } } },
    { id: 'r2', requested_at: '2026-12-28T01:00:00Z', status: 'success', mode: 'manual', details: {} },
  ];
  const scan = latestScan(runs);
  assert.ok(scan);
  assert.equal(scan!.total, 2);
  assert.equal(scan!.critical, 1);
  assert.equal(latestScan([{ id: 'x', requested_at: '2026-12-29T01:00:00Z', status: 'success', mode: 'manual', details: {} }]), null);
});

test('AI Workforce: settings thiếu ⇒ UNKNOWN (không giả thành IDLE)', () => {
  const r = mapAiWorkforceState(null, []);
  assert.equal(r.state, 'UNKNOWN');
  assert.match(r.detail, /IDLE/);
});

test('AI Workforce: settings có + không có run hoạt động + enabled ⇒ IDLE (xác nhận không có tác vụ)', () => {
  const settings = { enabled: true, schedule_mode: 'manual', start_time: '00:00', end_time: '05:00', weekdays: [0, 1, 2, 3, 4, 5, 6], date_from: null, date_to: null, selected_dates: [], timezone: 'Asia/Ho_Chi_Minh', stop_requested: false };
  const r = mapAiWorkforceState(settings, []);
  assert.equal(r.state, 'IDLE');
});

test('Security classify: critical > 0 ⇒ CRITICAL, không PASS', () => {
  const cls = classifySecurity({
    sourceScan: { at: '2026-12-29T01:00:00Z', complete: true, scanned: 10, eligible: 10, total: 3, critical: 1, high: 1, medium: 1, dependency: 'none' },
    anomalies: [], runtimeScan: { level: 'UNKNOWN', source: 'UNAVAILABLE', detail: '' },
    backup: { level: 'HEALTHY', source: 'CACHED', detail: '', at: null },
    restoreTest: { level: 'UNKNOWN', source: 'UNAVAILABLE', detail: '' },
    incidents: [],
  });
  assert.equal(cls.level, 'CRITICAL');
  assert.equal(cls.critical, 1);
  assert.match(cls.reason, /Critical/);
});

test('Security classify: không có scan + bằng chứng bắt buộc thiếu ⇒ UNKNOWN (không PASS)', () => {
  const cls = classifySecurity({
    sourceScan: null, anomalies: [],
    runtimeScan: { level: 'UNKNOWN', source: 'UNAVAILABLE', detail: '' },
    backup: { level: 'HEALTHY', source: 'CACHED', detail: '', at: null },
    restoreTest: { level: 'UNKNOWN', source: 'UNAVAILABLE', detail: '' },
    incidents: [],
  });
  assert.equal(cls.level, 'UNKNOWN');
});

test('Security classify: scan hoàn tất, không phát hiện + bằng chứng đủ ⇒ HEALTHY', () => {
  const cls = classifySecurity({
    sourceScan: { at: '2026-12-29T01:00:00Z', complete: true, scanned: 10, eligible: 10, total: 0, critical: 0, high: 0, medium: 0, dependency: 'none' },
    anomalies: [],
    runtimeScan: { level: 'HEALTHY', source: 'LIVE', detail: '' },
    backup: { level: 'HEALTHY', source: 'CACHED', detail: '', at: null },
    restoreTest: { level: 'HEALTHY', source: 'LIVE', detail: '' },
    incidents: [],
  });
  assert.equal(cls.level, 'HEALTHY');
});

test('buildOverview: health không đánh HEALTHY chỉ vì health_stats RPC thành công', () => {
  // health_stats ok nhưng tenants + storage đều lỗi ⇒ tenant/SV1 phải UNKNOWN.
  const data = buildOverview({
    now: '2026-12-29T10:00:00.000Z',
    tenants: err('tenants fail'),
    healthStats: ok([{ key: 'neon', value: { ok: true, configured: true }, updated_at: '2026-12-29T02:00:00Z' }]),
    storageStats: err('storage fail'),
    infrastructure: ok([]),
    selfHealSettings: ok({ enabled: false, schedule_mode: 'manual', start_time: '00:00', end_time: '05:00', weekdays: [0, 1, 2, 3, 4, 5, 6], date_from: null, date_to: null, selected_dates: [], timezone: 'Asia/Ho_Chi_Minh', stop_requested: false }),
    selfHealRuns: ok([]),
    auditLogs: ok([]),
    aiModels: ok([]),
  }, { dbLimitMb: 1024, fileLimitMb: 10240 }, Date.parse('2026-12-29T10:00:00.000Z'));
  const tenant = data.health.find((h) => h.id === 'tms-tenant')!;
  assert.equal(tenant.level, 'UNKNOWN');
  const sv1 = data.health.find((h) => h.id === 'supabase-sv1')!;
  assert.equal(sv1.level, 'UNKNOWN');
  assert.ok(tenant.errors.length > 0);
});

test('buildOverview: health đánh HEALTHY khi probe tương ứng sống thật', () => {
  const data = buildOverview(baseSources(), { dbLimitMb: 1024, fileLimitMb: 10240 }, Date.parse('2026-12-29T10:00:00.000Z'));
  assert.equal(data.health.find((h) => h.id === 'tms-tenant')!.level, 'HEALTHY');
  assert.equal(data.health.find((h) => h.id === 'supabase-sv1')!.level, 'HEALTHY');
});

test('buildOverview: security có classification và không HEALTHY khi bằng chứng thiếu', () => {
  const data = buildOverview(baseSources(), { dbLimitMb: 1024, fileLimitMb: 10240 }, Date.parse('2026-12-29T10:00:00.000Z'));
  assert.ok(data.security.classification);
  // baseSources không có scan + runtime/restore UNKNOWN ⇒ không HEALTHY.
  assert.notEqual(data.security.classification.level, 'HEALTHY');
});

test('buildOverview: AI Workforce UNKNOWN khi settings thiếu', () => {
  const data = buildOverview({
    now: '2026-12-29T10:00:00.000Z',
    tenants: ok([]),
    healthStats: ok([]),
    storageStats: ok({ database_bytes: 1, storage_bytes: 1, storage_objects: 1, buckets: [], updated_at: '2026-12-29T09:59:00Z' }),
    infrastructure: ok([]),
    selfHealSettings: err('settings fail'),
    selfHealRuns: ok([]),
    auditLogs: ok([]),
    aiModels: ok([]),
  }, { dbLimitMb: 1024, fileLimitMb: 10240 }, Date.parse('2026-12-29T10:00:00.000Z'));
  assert.equal(data.aiWorkforce.state, 'UNKNOWN');
  assert.equal(data.health.find((h) => h.id === 'ai-workforce')!.level, 'UNKNOWN');
});
