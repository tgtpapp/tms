// Phase 02.5 — kiểm thử cơ chế dò Backend và tách quyền người dùng.
//
// Bản trước dò RPC bằng `supabase.rpc(name)` với tham số rỗng rồi đoán qua câu lỗi.
// Cách đó có ba lỗi nghiêm trọng, và bộ test này khoá lại từng lỗi:
//   (a) RPC ghi dữ liệu có thể THỰC THI nếu mọi tham số có giá trị mặc định;
//   (b) "hàm có nhưng thiếu tham số" dễ bị nhận nhầm thành "hàm không có";
//   (c) không tách được "hàm tồn tại" với "tài khoản có quyền gọi".
//
// Nay: sự tồn tại RPC đọc từ catalog OpenAPI của PostgREST (`GET /rest/v1/`) — thao tác chỉ đọc.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REQUIRED_COUNT, REQUIRED_RPCS, REQUIRED_TABLES, RPC, TBL,
  allReady, buildProbe, buildRpcProbe, buildCatalogHeaders, canAttempt, capabilitiesFrom, classifyProbe,
  formatTaskResult, listRpcsFromSpec, listTablesFromSpec, probeRpcFromCatalog, probeTableFromCatalog,
  safeWorkforceAction, summarizeProbes, type BackendProbe, type CatalogResult, type WorkforceDeps, runWorkforceLoad,
} from '../../src/lib/aiWorkforceLogic.ts';

const readyProbes = (): BackendProbe[] => [
  ...REQUIRED_TABLES.map((t) => probeTableFromCatalog(t, { ok: true, rpcs: [], tables: [t.name] })),
  ...REQUIRED_RPCS.map((r) => probeRpcFromCatalog(r, { ok: true, rpcs: [r.name], tables: [] })),
];

// Catalog mẫu: đủ bảng + RPC (chỉ là dữ liệu đầu vào của hàm thuần, không phải mock hệ thống)
const fullCatalog: CatalogResult = {
  ok: true,
  rpcs: REQUIRED_RPCS.map((r) => r.name),
  tables: REQUIRED_TABLES.map((t) => t.name),
};

// ------------------------------------------------------------------ 0. Xác thực catalog theo phiên đăng nhập

test('catalog dùng publishable key và JWT phiên đăng nhập nếu có', () => {
  assert.deepEqual(buildCatalogHeaders('sb_publishable_test', 'user.jwt.token'), {
    apikey: 'sb_publishable_test',
    Authorization: 'Bearer user.jwt.token',
  });
  assert.deepEqual(buildCatalogHeaders('sb_publishable_test', null), {
    apikey: 'sb_publishable_test',
  });
  assert.deepEqual(buildCatalogHeaders(null, null), {});
});

// ------------------------------------------------------------------ 1. Đọc catalog (không gọi hàm)

test('đọc đúng danh sách RPC từ OpenAPI của PostgREST', () => {
  const spec = {
    paths: {
      '/ai_agent_set_status': {},
      '/rpc/ai_agent_set_status': {},
      '/rpc/ai_task_assign': {},
      '/rpc/ai_approval_decide': {},
      '/': {},
    },
  };
  assert.deepEqual(listRpcsFromSpec(spec), ['ai_agent_set_status', 'ai_approval_decide', 'ai_task_assign']);
});

test('đọc đúng danh sách bảng (definitions và components.schemas)', () => {
  assert.deepEqual(listTablesFromSpec({ definitions: { ai_agents: {}, ai_tasks: {} } }), ['ai_agents', 'ai_tasks']);
  assert.deepEqual(listTablesFromSpec({ components: { schemas: { ai_agents: {} } } }), ['ai_agents']);
  assert.deepEqual(listTablesFromSpec({ definitions: { a: {} }, components: { schemas: { a: {}, b: {} } } }), ['a', 'b']);
});

test('probe không gọi hàm nào: chỉ nhận catalog làm đầu vào', () => {
  // Hàm thuần, không tham chiếu supabase — nếu ai sửa thành gọi mạng, chữ ký này sẽ đổi.
  const p = probeRpcFromCatalog({ name: 'ai_task_assign', note: '' }, fullCatalog);
  assert.equal(p.kind, 'rpc');
  assert.equal(p.status, 'ready');
});

// ------------------------------------------------------------------ 2. RPC tồn tại / không tồn tại

test('RPC tồn tại nhưng yêu cầu tham số ⇒ vẫn nhận là tồn tại (không nhầm thành missing)', () => {
  // Đây chính là ca mà cách cũ nhận nhầm: gọi không tham số sẽ lỗi,
  // nhưng catalog cho biết hàm CÓ.
  const p = probeRpcFromCatalog({ name: 'ai_task_assign', note: 'Giao nhiệm vụ' }, fullCatalog);
  assert.equal(p.status, 'ready');
  assert.equal(p.ready, true);
});

test('RPC không tồn tại ⇒ missing', () => {
  const p = probeRpcFromCatalog({ name: 'ai_khong_ton_tai', note: '' }, fullCatalog);
  assert.equal(p.status, 'missing');
  assert.equal(p.ready, false);
  assert.match(p.detail ?? '', /Không thấy \/rpc\//);
});

// ------------------------------------------------------------------ 3. Không đọc được catalog

test('catalog HTTP 403 ⇒ unknown_check, không kết luận RPC thiếu quyền hoặc missing', () => {
  // HTTP 403 chỉ cho biết không đọc được OpenAPI catalog; không chứng minh quyền gọi từng RPC.
  const cat: CatalogResult = { ok: false, status: 'unknown_check', detail: 'HTTP 403' };
  const p = probeRpcFromCatalog({ name: 'ai_task_assign', note: '' }, cat);
  assert.equal(p.status, 'unknown_check');
  assert.equal(p.ready, false);
});

test('catalog lỗi mạng ⇒ network_error', () => {
  const cat: CatalogResult = { ok: false, status: 'network_error', detail: 'Failed to fetch' };
  assert.equal(probeRpcFromCatalog({ name: 'ai_task_assign', note: '' }, cat).status, 'network_error');
});

test('catalog lỗi máy chủ ⇒ server_error', () => {
  const cat: CatalogResult = { ok: false, status: 'server_error', detail: 'HTTP 500' };
  assert.equal(probeRpcFromCatalog({ name: 'ai_task_assign', note: '' }, cat).status, 'server_error');
});

test('không đủ khả năng xác minh ⇒ unknown_check, KHÔNG phải ready và KHÔNG phải missing', () => {
  const cat: CatalogResult = { ok: false, status: 'unknown_check', detail: 'PostgREST tắt openapi' };
  const p = probeRpcFromCatalog({ name: 'ai_task_assign', note: '' }, cat);
  assert.equal(p.status, 'unknown_check');
  assert.equal(p.ready, false);
});

test('classifyProbe nhận diện trường hợp chưa xác minh được', () => {
  assert.equal(classifyProbe({ kind: 'error', message: 'không xác minh được catalog' }).status, 'unknown_check');
  assert.equal(classifyProbe({ kind: 'error', message: 'x', code: 'PGRST_UNVERIFIED' }).status, 'unknown_check');
});

// ------------------------------------------------------------------ 4. Bảng: tồn tại vs thiếu quyền

test('bảng có trong catalog nhưng bị chặn quyền ⇒ permission_error, không phải missing', () => {
  const p = buildProbe(REQUIRED_TABLES[0], 'table', { kind: 'error', message: 'permission denied for table ai_agents', code: '42501' });
  assert.equal(p.status, 'permission_error');
  assert.notEqual(p.status, 'missing');
});

test('bảng không có trong catalog ⇒ missing', () => {
  const p = probeTableFromCatalog({ name: 'ai_khong_co', note: '' }, fullCatalog);
  assert.equal(p.status, 'missing');
});

// ------------------------------------------------------------------ 5. allReady

test('allReady: đủ toàn bộ bảng/RPC bắt buộc và tất cả ready ⇒ true', () => {
  assert.equal(allReady(readyProbes()), true);
});

test('allReady: chỉ có bảng, thiếu RPC bắt buộc ⇒ false', () => {
  const onlyTables = REQUIRED_TABLES.map((t) => probeTableFromCatalog(t, fullCatalog));
  assert.equal(allReady(onlyTables), false);
});

test('allReady: thiếu 1 RPC ⇒ false', () => {
  assert.equal(allReady(readyProbes().filter((x) => x.name !== RPC.decideApproval)), false);
});

test('allReady: 1 lỗi quyền ⇒ false', () => {
  const p = readyProbes().map((x) => (x.name === TBL.agents
    ? { ...x, status: 'permission_error' as const, ready: false } : x));
  assert.equal(allReady(p), false);
});

test('allReady: 1 mất mạng ⇒ false', () => {
  assert.equal(allReady(readyProbes().map((x) => (x.name === RPC.assignTask ? { ...x, status: 'network_error' as const, ready: false } : x))), false);
});

test('allReady: 1 chưa xác minh được ⇒ false (không false-ready)', () => {
  assert.equal(allReady(readyProbes().map((x) => (x.name === RPC.cancelTask ? { ...x, status: 'unknown_check' as const, ready: false } : x))), false);
});

test('allReady: mảng rỗng ⇒ false', () => {
  assert.equal(allReady([]), false);
});

test('summarizeProbes đếm đủ 6 trạng thái', () => {
  const n = summarizeProbes([
    { name: 'a', kind: 'table', status: 'ready', ready: true, note: '' },
    { name: 'b', kind: 'table', status: 'missing', ready: false, note: '' },
    { name: 'c', kind: 'rpc', status: 'permission_error', ready: false, note: '' },
    { name: 'd', kind: 'rpc', status: 'unknown_check', ready: false, note: '' },
  ]);
  assert.equal(n.ready, 1);
  assert.equal(n.missing, 1);
  assert.equal(n.permission_error, 1);
  assert.equal(n.unknown_check, 1);
  assert.equal(n.network_error, 0);
  assert.equal(n.server_error, 0);
});

// ------------------------------------------------------------------ 6. Tách quyền khỏi tình trạng backend

test('tài khoản CHỈ có quyền xem: backend vẫn báo sẵn sàng, chỉ thiếu nút thao tác', () => {
  const caps = capabilitiesFrom((p) => p === 'ai.use');
  assert.equal(caps.view, true);
  assert.equal(caps.manage, false);
  assert.equal(caps.assign, false);
  assert.equal(caps.approve, false);
  // Backend sẵn sàng KHÔNG phụ thuộc vào quyền của người dùng
  assert.equal(allReady(readyProbes()), true);
  // Nhưng không bấm được nút quản lý —— và có lý do rõ ràng
  const m = canAttempt(caps, 'manage');
  assert.equal(m.allowed, false);
  assert.match(m.reason ?? '', /quản lý/);
  assert.equal(canAttempt(caps, 'approve').allowed, false);
  assert.match(canAttempt(caps, 'approve').reason ?? '', /phê duyệt/);
});

test('tài khoản không có quyền AI: không xem được, lý do rõ', () => {
  const caps = capabilitiesFrom(() => false);
  assert.equal(caps.view, false);
  const v = canAttempt(caps, 'view');
  assert.equal(v.allowed, false);
  assert.match(v.reason ?? '', /chưa được cấp quyền dùng AI/);
});

test('không có quyền quản lý thì không được giao việc / phê duyệt', () => {
  const reviewer = capabilitiesFrom((p) => p === 'ai.use' || p === 'ai.task.approve');
  assert.equal(canAttempt(reviewer, 'approve').allowed, true);
  assert.equal(canAttempt(reviewer, 'manage').allowed, false);
  assert.equal(canAttempt(reviewer, 'assign').allowed, false);
});

test('đủ quyền thì mọi thao tác được phép', () => {
  const all = capabilitiesFrom(() => true);
  for (const a of ['view', 'manage', 'assign', 'approve'] as const) {
    assert.equal(canAttempt(all, a).allowed, true, a);
    assert.equal(canAttempt(all, a).reason, undefined);
  }
});

// ------------------------------------------------------------------ 7. Điều phối tải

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

test('load: backend đủ ⇒ ready, có dữ liệu', async () => {
  const r = await runWorkforceLoad(deps());
  assert.equal(r.ready, true);
  assert.equal(r.error, null);
  assert.ok(r.data);
});

test('load: thiếu bảng ⇒ chưa sẵn sàng, báo số lượng, không ném', async () => {
  const p = readyProbes().map((x) => (x.name === TBL.tasks ? { ...x, status: 'missing' as const, ready: false } : x));
  const r = await runWorkforceLoad(deps({ probe: async () => p }));
  assert.equal(r.ready, false);
  assert.equal(r.errorCode, 'not_ready');
  assert.match(r.error ?? '', /chưa được tạo/);
});

test('load: chưa xác minh được ⇒ báo rõ, không coi là hỏng hay sẵn sàng', async () => {
  const p = readyProbes().map((x) => (x.name === RPC.assignTask ? { ...x, status: 'unknown_check' as const, ready: false } : x));
  const r = await runWorkforceLoad(deps({ probe: async () => p }));
  assert.equal(r.ready, false);
  assert.ok(r.errorCode);
});

test('load: probe ném lỗi mạng ⇒ bắt được, không rejection', async () => {
  const r = await runWorkforceLoad(deps({ probe: async () => { throw new Error('Failed to fetch'); } }));
  assert.equal(r.ready, false);
  assert.equal(r.errorCode, 'network');
  assert.equal(r.probes.length, REQUIRED_COUNT);
  assert.ok(r.probes.every((x) => !x.ready));
});

test('load: probe ném lỗi lạ ⇒ server_error cho mọi đối tượng', async () => {
  const r = await runWorkforceLoad(deps({ probe: async () => { throw new Error('boom'); } }));
  assert.equal(r.ready, false);
  assert.equal(r.errorCode, 'unknown');
  assert.ok(r.probes.every((x) => x.status === 'server_error'));
});

test('load: backend ready nhưng đọc dữ liệu bị chặn quyền ⇒ vẫn ready', async () => {
  const r = await runWorkforceLoad(deps({
    listAgents: async () => ({ ok: false, code: 'denied', message: 'Bạn không có quyền xem danh mục nhân viên AI.' }),
  }));
  assert.equal(r.ready, true, 'thiếu quyền đọc KHÔNG có nghĩa là backend hỏng');
  assert.equal(r.errorCode, 'denied');
  assert.deepEqual(r.data?.agents, []);
});

test('load: truyền bộ lọc phê duyệt xuống lớp dữ liệu', async () => {
  let seen: string | null = null;
  await runWorkforceLoad(deps({ listApprovals: async (s) => { seen = s; return { ok: true, data: [] }; } }), 'da_duyet');
  assert.equal(seen, 'da_duyet');
});

test('load: query ném lỗi mạng thì trả trạng thái lỗi, không làm rơi dữ liệu giao diện', async () => {
  const r = await runWorkforceLoad(deps({ listTasks: async () => { throw new Error('Failed to fetch'); } }));
  assert.equal(r.ready, true, 'lỗi đọc dữ liệu không được báo nhầm backend thiếu');
  assert.equal(r.data, null);
  assert.equal(r.errorCode, 'network');
  assert.match(r.error ?? '', /Mất kết nối/);
});

test('load: query ném HTTP 503 được phân biệt là lỗi máy chủ', async () => {
  const r = await runWorkforceLoad(deps({
    listTasks: async () => { throw Object.assign(new Error('database unavailable'), { status: 503 }); },
  }));
  assert.equal(r.ready, true);
  assert.equal(r.data, null);
  assert.equal(r.errorCode, 'server');
  assert.match(r.error ?? '', /database unavailable/);
});

test('thao tác ném lỗi 503 được chuyển thành lỗi máy chủ, không rejection', async () => {
  const r = await safeWorkforceAction('giao nhiệm vụ', async () => {
    throw Object.assign(new Error('upstream failed'), { status: 503 });
  });
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.code, 'server');
    assert.match(r.message, /upstream failed/);
  }
});

test('hiển thị kết quả nhiệm vụ dạng reply hoặc JSON an toàn', () => {
  assert.equal(formatTaskResult({ reply: 'Đã rà soát lịch ngày mai.' }), 'Đã rà soát lịch ngày mai.');
  assert.match(formatTaskResult({ detail: 'xong' }), /"detail": "xong"/);
  assert.equal(formatTaskResult(null), '');
});

// ------------------------------------------------------------------ 8. Không thực thi, không rò bí mật

test('probe chỉ gọi RPC kiểm tra riêng, không gọi RPC nghiệp vụ ghi', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync('src/lib/aiWorkforce.ts', 'utf8');
  const probeSection = src.slice(src.indexOf('export async function probeBackend'), src.indexOf('/** Bộ phụ thuộc thật'));
  assert.ok(probeSection.includes("supabase.rpc('ai_workforce_probe')"));
  assert.equal(probeSection.includes('supabase.rpc(RPC.'), false, 'không gọi RPC nghiệp vụ khi dò');
  assert.equal(probeSection.includes('rest/v1/'), false, 'không phụ thuộc OpenAPI catalog');
});

test('RPC probe phân biệt thiếu hàm, thiếu quyền và sẵn sàng', () => {
  const target = { name: 'ai_task_assign', note: 'Giao nhiệm vụ' };
  assert.equal(buildRpcProbe(target, undefined).status, 'missing');
  assert.equal(buildRpcProbe(target, { name: target.name, is_present: false, can_execute: false }).status, 'missing');
  assert.equal(buildRpcProbe(target, { name: target.name, is_present: true, can_execute: false }).status, 'permission_error');
  const ready = buildRpcProbe(target, { name: target.name, is_present: true, can_execute: true });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.ready, true);
});

test('không có khóa bí mật hay service_role trong mã nguồn liên quan', async () => {
  const fs = await import('node:fs');
  for (const f of ['src/lib/aiWorkforceLogic.ts', 'src/lib/aiWorkforce.ts', 'src/screens/AICommandCenter.tsx']) {
    const src = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /AIza[0-9A-Za-z_-]{20,}/, `${f}: khóa API`);
    assert.doesNotMatch(src, /sk-[A-Za-z0-9]{20,}/, `${f}: khóa sk-`);
    assert.doesNotMatch(src, /SERVICE_ROLE_KEY|service_role_key/, `${f}: service_role`);
  }
});
