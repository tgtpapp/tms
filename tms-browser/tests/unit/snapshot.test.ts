import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffAgainstTms, validateSnapshot, type Snapshot, type TmsTrip } from '../../src/snapshot.js';
import { AgentError } from '../../src/errors.js';

const TENANT = '11111111-1111-4111-8111-111111111111';

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    tenantId: TENANT,
    date: '2026-12-19',
    readAt: '2026-12-19T01:00:00.000Z',
    source: { host: 'nhaxe.vexere.com', path: '/bus-management-ver2' },
    allRoutes: true,
    pagesRead: 1,
    trips: [
      { tripCode: 'VX-001', route: 'Biên Hòa - Đà Lạt', departure: '06:30', vehicle: '60B-123.45', driver: 'A', status: null },
      { tripCode: 'VX-002', route: 'Biên Hòa - Nha Trang', departure: '07:00', vehicle: null, driver: null, status: null },
    ],
    ...over,
  };
}

function code(fn: () => void): string | undefined {
  try {
    fn();
    return undefined;
  } catch (e) {
    return e instanceof AgentError ? e.code : 'OTHER';
  }
}

test('snapshot đúng tenant, đúng ngày, đủ chế độ tất cả tuyến thì hợp lệ', () => {
  assert.equal(code(() => validateSnapshot(snap(), TENANT, '2026-12-19')), undefined);
});

test('ngày của snapshot khác ngày yêu cầu bị từ chối (không gắn ngày cũ)', () => {
  assert.equal(code(() => validateSnapshot(snap({ date: '2026-12-18' }), TENANT, '2026-12-19')), 'VEXERE_DATE_MISMATCH');
});

test('snapshot của tenant khác bị từ chối', () => {
  const other = '22222222-2222-4222-8222-222222222222';
  assert.equal(code(() => validateSnapshot(snap({ tenantId: other }), TENANT, '2026-12-19')), 'SNAPSHOT_INCOMPLETE');
});

test('trùng mã chuyến bị từ chối', () => {
  const s = snap();
  s.trips.push({ ...s.trips[0]! });
  assert.equal(code(() => validateSnapshot(s, TENANT, '2026-12-19')), 'SNAPSHOT_DUPLICATE');
});

test('giờ sai định dạng hoặc thiếu mã chuyến bị từ chối', () => {
  const s = snap();
  s.trips[0] = { ...s.trips[0]!, departure: '25:99' };
  assert.equal(code(() => validateSnapshot(s, TENANT, '2026-12-19')), 'SNAPSHOT_INCOMPLETE');
  const s2 = snap();
  s2.trips[0] = { ...s2.trips[0]!, tripCode: '' };
  assert.equal(code(() => validateSnapshot(s2, TENANT, '2026-12-19')), 'SNAPSHOT_INCOMPLETE');
});

test('chưa xác minh tất cả tuyến thì không hợp lệ', () => {
  assert.equal(code(() => validateSnapshot(snap({ allRoutes: false }), TENANT, '2026-12-19')), 'SNAPSHOT_INCOMPLETE');
});

test('đối chiếu: chuyến mới, đổi xe, không còn trên nguồn, không đổi', () => {
  const tms: TmsTrip[] = [
    { tripCode: 'VX-001', route: 'Biên Hòa - Đà Lạt', departure: '06:30', vehicle: '60B-999.99', driver: 'A' },
    { tripCode: 'VX-002', route: 'Biên Hòa - Nha Trang', departure: '07:00', vehicle: null, driver: null },
    { tripCode: 'VX-OLD', route: 'Biên Hòa - Vũng Tàu', departure: '09:00', vehicle: '60B-111.11', driver: 'B' },
  ];
  const s = snap();
  s.trips.push({ tripCode: 'VX-003', route: 'Biên Hòa - Cần Thơ', departure: '10:00', vehicle: null, driver: null, status: null });
  const d = diffAgainstTms(s, tms);
  assert.deepEqual(d.counts, { new: 1, changed: 1, missing_on_source: 1, unchanged: 1, total: 4 });
  const byCode = new Map(d.items.map((i) => [i.tripCode, i.kind]));
  assert.equal(byCode.get('VX-001'), 'changed');
  assert.equal(byCode.get('VX-002'), 'unchanged');
  assert.equal(byCode.get('VX-003'), 'new');
  assert.equal(byCode.get('VX-OLD'), 'missing_on_source');
});

test('đối chiếu số lượng khớp: đầu vào = các nhóm đã phân loại', () => {
  const d = diffAgainstTms(snap(), []);
  assert.equal(d.counts.total, d.items.length);
  assert.equal(d.counts.new + d.counts.changed + d.counts.missing_on_source + d.counts.unchanged, d.counts.total);
  assert.equal(d.counts.new, 2);
});
