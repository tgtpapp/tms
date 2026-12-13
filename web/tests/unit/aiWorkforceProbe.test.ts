// Kiểm thử Phase 02.5 (khắc phục): dò Backend và điều phối tải dữ liệu của AI Command Center.
//
// Trọng tâm là các LỖI ĐÃ SỬA:
//   1. Bản trước chỉ dò 4 bảng, không dò RPC.
//   2. Bản trước coi lỗi quyền / mạng / máy chủ là "sẵn sàng" (`!error || !isMissingRelation(...)`).
//   3. allReady chỉ xét 4 bảng.
//   4. load() không có nhánh bắt lỗi ⇒ lỗi mạng tạo rejection không xử lý.
//
// Ghi chú về cách kiểm thử: phần logic thuần (phân loại, điều phối) được kiểm bằng cách
// TIÊM kết quả thô vào — đây là kiểm thử thật trên nhánh nghiệp vụ, không phải mock thay
// cho toàn bộ hệ thống. Phần gọi Supabase thật được kiểm ở CI (Playwright + pgTAP).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REQUIRED_COUNT, REQUIRED_TABLES, REQUIRED_RPCS, RPC, TBL,
  allReady, buildProbe, classifyProbe, isNetworkError, runWorkforceLoad, summarizeProbes,
  type BackendProbe, type WorkforceDeps,
} from '../../src/lib/aiWorkforceLogic.ts';

const readyProbes = (): BackendProbe[] => [
  ...REQUIRED_TABLES.map((t) => buildProbe(t, 'table', { kind: 'ok' })),
  ...REQUIRED_RPCS.map((r) => buildProbe(r, 'rpc', { kind: 'ok' })),
];

// ------------------------------------------------------------------ 1. Danh mục bắt buộc

test('dò ĐỦ 4 bảng + 4 RPC (bản trước chỉ có 4 bảng)', () => {
  assert.equal(REQUIRED_TABLES.length, 4);
  assert.equal(REQUIRED_RPCS.length, 4);
  assert.equal(REQUIRED_COUNT, 8);

  assert.deepEqual(REQUIRED_TABLES.map((t) => t.name), [TBL.agents, TBL.tasks, TBL.approvals, TBL.activity]);
  assert.deepEqual(REQUIRED_RPCS.map((r) => r.name),
    [RPC.setAgentStatus, RPC.assignTask, RPC.cancelTask, RPC.decideApproval]);
});

test('mọi RPC bắt buộc đều có mặt trong danh mục (không sót)', () => {
  const required = new Set(REQUIRED_RPCS.map((r) => r.name));
  for (const name of [RPC.setAgentStatus, RPC.assignTask, RPC.cancelTask, RPC.decideApproval]) {
    assert.ok(required.has(name), `${name} phải nằm trong danh mục dò`);
  }
  // ai_workforce_probe KHÔNG phải điều kiện bắt buộc: nó chỉ là RPC tiện ích,
  // thiếu nó không được chặn màn hình (xem ghi chú ở aiWorkforce.ts).
  assert.ok(!required.has(RPC.probe), 'không đưa ai_workforce_probe vào điều kiện bắt buộc');
});

// ------------------------------------------------------------------ 2. Phân loại trạng thái

test('bảng/hàm không tồn tại ⇒ missing', () => {
  assert.equal(classifyProbe({ kind: 'error', message: 'relation "public.ai_agents" does not exist', code: '42P01' }).status, 'missing');
  assert.equal(classifyProbe({ kind: 'error', message: 'Could not find the function public.ai_task_assign', code: 'PGRST202' }).status, 'missing');
});

test('thiếu quyền ⇒ permission_error, KHÔNG phải ready', () => {
  assert.equal(classifyProbe({ kind: 'error', message: 'permission denied for table ai_agents', code: '42501' }).status, 'permission_error');
  assert.equal(classifyProbe({ kind: 'error', message: 'new row violates row-level security policy' }).status, 'permission_error');
  // ĐÂY là lỗi cũ: bản trước trả ready=true cho trường hợp này
  const p = buildProbe(REQUIRED_TABLES[0], 'table', { kind: 'error', message: 'permission denied', code: '42501' });
  assert.equal(p.ready, false, 'lỗi quyền tuyệt đối không được coi là sẵn sàng');
  assert.equal(p.status, 'permission_error');
});

test('lỗi mạng ⇒ network_error', () => {
  assert.equal(classifyProbe({ kind: 'error', message: 'Failed to fetch' }).status, 'network_error');
  assert.equal(classifyProbe({ kind: 'error', message: 'TypeError: NetworkError when attempting to fetch resource' }).status, 'network_error');
  assert.equal(classifyProbe({ kind: 'error', message: 'Timeout exceeded' }).status, 'network_error');
});

test('lỗi máy chủ khác ⇒ server_error (không được coi là ready)', () => {
  assert.equal(classifyProbe({ kind: 'error', message: 'Internal server error', code: '500' }).status, 'server_error');
  assert.equal(classifyProbe({ kind: 'error', message: 'something unexpected' }).status, 'server_error');
});

test('thành công ⇒ ready', () => {
  assert.equal(classifyProbe({ kind: 'ok' }).status, 'ready');
});

test('isNetworkError nhận đúng và không nhận nhầm', () => {
  assert.equal(isNetworkError('Failed to fetch'), true);
  assert.equal(isNetworkError('ECONNRESET'), true);
  assert.equal(isNetworkError('permission denied'), false);
  assert.equal(isNetworkError(''), false);
});

// ------------------------------------------------------------------ 3. allReady chặt

test('allReady: đủ 8 và tất cả ready ⇒ true', () => {
  assert.equal(allReady(readyProbes()), true);
});

test('allReady: chỉ có 4 bảng (bản cũ) ⇒ false — đây là lỗi đã sửa', () => {
  const onlyTables = REQUIRED_TABLES.map((t) => buildProbe(t, 'table', { kind: 'ok' }));
  assert.equal(allReady(onlyTables), false, 'thiếu RPC thì chưa sẵn sàng');
});

test('allReady: thiếu 1 bảng ⇒ false', () => {
  const p = readyProbes().filter((x) => x.name !== TBL.approvals);
  assert.equal(allReady(p), false);
});

test('allReady: thiếu 1 RPC ⇒ false', () => {
  const p = readyProbes().filter((x) => x.name !== RPC.decideApproval);
  assert.equal(allReady(p), false);
});

test('allReady: 1 đối tượng lỗi quyền ⇒ false', () => {
  const p = readyProbes().map((x) => (x.name === TBL.agents
    ? buildProbe(REQUIRED_TABLES[0], 'table', { kind: 'error', message: 'permission denied', code: '42501' })
    : x));
  assert.equal(allReady(p), false);
});

test('allReady: 1 đối tượng mất mạng ⇒ false', () => {
  const p = readyProbes().map((x) => (x.name === RPC.assignTask
    ? buildProbe(REQUIRED_RPCS[1], 'rpc', { kind: 'error', message: 'Failed to fetch' })
    : x));
  assert.equal(allReady(p), false);
});

test('allReady: mảng rỗng ⇒ false', () => {
  assert.equal(allReady([]), false);
});

test('summarizeProbes đếm đúng từng trạng thái', () => {
  const p = [
    buildProbe(REQUIRED_TABLES[0], 'table', { kind: 'ok' }),
    buildProbe(REQUIRED_TABLES[1], 'table', { kind: 'error', message: 'does not exist' }),
    buildProbe(REQUIRED_RPCS[0], 'rpc', { kind: 'error', message: 'permission denied' }),
  ];
  const n = summarizeProbes(p);
  assert.equal(n.ready, 1);
  assert.equal(n.missing, 1);
  assert.equal(n.permission_error, 1);
});

// ------------------------------------------------------------------ 4. Điều phối tải (load)

function deps(over: Partial<WorkforceDeps> = {}): WorkforceDeps {
  return {
    probe: async () => readyProbes(),
    listAgents: async () => ({ ok: true, data: [] }),
    listTasks: async () => ({ ok: true, data: [] }),
    listApprovals: async () => ({ ok: true, data: [] }),
    listActivity: async () => ({ ok: true, data: [] }),
    ...over,
  };
}

test('load: backend đủ ⇒ ready và có dữ liệu', async () => {
  const r = await runWorkforceLoad(deps());
  assert.equal(r.ready, true);
  assert.equal(r.error, null);
  assert.ok(r.data);
  assert.deepEqual(r.data.agents, []);
});

test('load: backend thiếu bảng ⇒ chưa sẵn sàng, nêu rõ số lượng, KHÔNG ném lỗi', async () => {
  const p = readyProbes().map((x) => (x.name === TBL.tasks
    ? buildProbe(REQUIRED_TABLES[1], 'table', { kind: 'error', message: 'relation does not exist', code: '42P01' })
    : x));
  const r = await runWorkforceLoad(deps({ probe: async () => p }));
  assert.equal(r.ready, false);
  assert.equal(r.data, null);
  assert.match(r.error ?? '', /chưa được tạo/);
  assert.equal(r.errorCode, 'not_ready');
});

test('load: lỗi quyền ⇒ báo "bị từ chối quyền", mã denied', async () => {
  const p = readyProbes().map((x) => (x.name === TBL.agents
    ? buildProbe(REQUIRED_TABLES[0], 'table', { kind: 'error', message: 'permission denied', code: '42501' })
    : x));
  const r = await runWorkforceLoad(deps({ probe: async () => p }));
  assert.equal(r.ready, false);
  assert.equal(r.errorCode, 'denied');
  assert.match(r.error ?? '', /từ chối quyền/);
});

test('load: probe NÉM lỗi mạng ⇒ bắt được, không rejection', async () => {
  const r = await runWorkforceLoad(deps({ probe: async () => { throw new Error('Failed to fetch'); } }));
  assert.equal(r.ready, false);
  assert.equal(r.errorCode, 'network');
  assert.equal(r.probes.length, REQUIRED_COUNT, 'vẫn dựng đủ danh sách để giao diện bảng dò');
  assert.ok(r.probes.every((x) => !x.ready));
  assert.match(r.error ?? '', /Mất kết nối/);
});

test('load: probe NÉM lỗi lạ ⇒ server_error, vẫn không ném ra ngoài', async () => {
  const r = await runWorkforceLoad(deps({ probe: async () => { throw new Error('boom'); } }));
  assert.equal(r.ready, false);
  assert.equal(r.errorCode, 'unknown');
  assert.ok(r.probes.every((x) => x.status === 'server_error'));
});

test('load: backend ready nhưng đọc dữ liệu bị chặn quyền ⇒ vẫn ready, báo lỗi quyền', async () => {
  const r = await runWorkforceLoad(deps({
    listAgents: async () => ({ ok: false, code: 'denied', message: 'Bạn không có quyền xem danh mục nhân viên AI.' }),
  }));
  assert.equal(r.ready, true);
  assert.equal(r.errorCode, 'denied');
  assert.match(r.error ?? '', /không có quyền/);
  assert.deepEqual(r.data?.agents, [], 'ô lỗi thì để rỗng, không bịa dữ liệu');
});

test('load: backend ready, mạng rớt khi đọc dữ liệu ⇒ báo network', async () => {
  const r = await runWorkforceLoad(deps({
    listTasks: async () => ({ ok: false, code: 'network', message: 'Mất kết nối máy chủ.' }),
  }));
  assert.equal(r.ready, true);
  assert.equal(r.errorCode, 'network');
});

test('load: truyền bộ lọc phê duyệt xuống lớp dữ liệu', async () => {
  let seen: string | null = null;
  await runWorkforceLoad(deps({
    listApprovals: async (s) => { seen = s; return { ok: true, data: [] }; },
  }), 'da_duyet');
  assert.equal(seen, 'da_duyet');
});

// ------------------------------------------------------------------ 5. Không rò bí mật

test('lớp logic không chứa khóa bí mật hay service_role', async () => {
  const fs = await import('node:fs');
  for (const f of ['src/lib/aiWorkforceLogic.ts', 'src/lib/aiWorkforce.ts', 'src/screens/AICommandCenter.tsx']) {
    const src = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /AIza[0-9A-Za-z_-]{20,}/, `${f}: không được có khóa API`);
    assert.doesNotMatch(src, /sk-[A-Za-z0-9]{20,}/, `${f}: không được có khóa dạng sk-`);
    assert.doesNotMatch(src, /SERVICE_ROLE_KEY|service_role_key/, `${f}: không được dùng khóa service_role`);
  }
});
