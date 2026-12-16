// Kiểm thử lớp dữ liệu AI Workforce (Phase 02.5): phân loại lỗi máy chủ.
//
// Điểm quan trọng nhất: giao diện phải phân biệt được ba tình huống hoàn toàn khác nhau
//   (1) máy chủ CHƯA có bảng/RPC của Phase 02.4  → "chưa sẵn sàng"
//   (2) người dùng KHÔNG có quyền               → "bị từ chối"
//   (3) mất mạng                                → "lỗi kết nối"
// Nếu gộp ba tình huống này lại thì người vận hành sẽ hiểu sai hệ thống (tưởng hỏng,
// hoặc tưởng bị tước quyền, hoặc tưởng dữ liệu trống).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allReady, isDenied, isMissingRelation, toFailure, TBL, RPC, REQUIRED_TABLES, REQUIRED_RPCS } from '../../src/lib/aiWorkforceLogic.ts';

test('nhận ra bảng/hàm chưa tồn tại trên máy chủ', () => {
  assert.equal(isMissingRelation('relation "public.ai_agents" does not exist'), true);
  assert.equal(isMissingRelation('Could not find the table \'public.ai_agents\' in the schema cache'), true);
  assert.equal(isMissingRelation('Could not find the function public.ai_task_assign'), true);
  assert.equal(isMissingRelation('permission denied for table ai_agents'), false);
  assert.equal(isMissingRelation(''), false);
  assert.equal(isMissingRelation(null), false);
});

test('nhận ra bị từ chối quyền (RLS / has_permission)', () => {
  assert.equal(isDenied('permission denied for table ai_agents'), true);
  assert.equal(isDenied('new row violates row-level security policy'), true);
  assert.equal(isDenied('Không có quyền xếp xe'), true);
  assert.equal(isDenied('relation "public.ai_agents" does not exist'), false);
});

test('thiếu bảng ⇒ not_ready kèm tên đối tượng, KHÔNG phải lỗi chung', () => {
  const r = toFailure({ message: 'relation "public.ai_agents" does not exist', code: '42P01' }, TBL.agents);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.code, 'not_ready');
  assert.deepEqual(r.missing, [TBL.agents]);
  assert.match(r.message, /chưa có/);
});

test('thiếu hàm RPC ⇒ not_ready (không nhầm với không có quyền)', () => {
  const r = toFailure({ message: 'Could not find the function public.ai_approval_decide', code: 'PGRST202' }, RPC.decideApproval);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.code, 'not_ready');
});

test('RLS chặn ⇒ denied, không phải not_ready', () => {
  const r = toFailure({ message: 'new row violates row-level security policy for table "ai_agents"', code: '42501' }, 'giao nhiệm vụ');
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.code, 'denied');
  assert.match(r.message, /không có quyền/i);
});

test('mất mạng ⇒ network, có câu hướng dẫn', () => {
  const r = toFailure({ message: 'Failed to fetch' }, 'tải danh sách');
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.code, 'network');
  assert.match(r.message, /kết nối/);
});

test('lỗi lạ ⇒ unknown nhưng vẫn giữ thông điệp gốc để soát', () => {
  const r = toFailure({ message: 'some unexpected server error' }, 'tải dữ liệu');
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.code, 'unknown');
  assert.equal(r.message, 'some unexpected server error');
});

test('allReady: chỉ true khi ĐỦ mọi bảng + RPC và đều sẵn sàng', () => {
  // Không được coi một phần danh mục bảng là sẵn sàng khi còn thiếu RPC bắt buộc.
  const oneTable = [{ name: TBL.agents, kind: 'table' as const, status: 'ready' as const, ready: true, note: '' }];
  assert.equal(allReady(oneTable), false, 'thiếu bảng/RPC thì chưa sẵn sàng');
  assert.equal(allReady([]), false, 'chưa dò được gì thì không coi là sẵn sàng');
  // Đủ danh mục mới được true — kiểm chi tiết ở aiWorkforceProbe.test.ts
  const full = [
    ...REQUIRED_TABLES.map((t) => ({ name: t.name, kind: 'table' as const, status: 'ready' as const, ready: true, note: t.note })),
    ...REQUIRED_RPCS.map((r) => ({ name: r.name, kind: 'rpc' as const, status: 'ready' as const, ready: true, note: r.note })),
  ];
  assert.equal(allReady(full), true);
  assert.equal(allReady(full.map((x, i) => (i === 0 ? { ...x, status: 'permission_error' as const, ready: false } : x))), false,
    'một đối tượng lỗi quyền thì không sẵn sàng');
});

test('tên bảng/RPC khai báo một chỗ, không rải rác', () => {
  assert.equal(TBL.agents, 'ai_agents');
  assert.equal(TBL.tasks, 'ai_tasks');
  assert.equal(TBL.approvals, 'ai_approvals');
  assert.equal(TBL.activity, 'ai_activity_log');
  assert.equal(RPC.decideApproval, 'ai_approval_decide');
  // Mọi giá trị phải là chuỗi khác rỗng, không trùng nhau
  const all = [...Object.values(TBL), ...Object.values(RPC)];
  assert.equal(new Set(all).size, all.length, 'không được trùng tên');
  for (const v of all) assert.ok(v.length > 0);
});

test('không có khóa bí mật nào trong lớp dữ liệu', async () => {
  const src = await import('node:fs').then((fs) => fs.readFileSync('src/lib/aiWorkforceLogic.ts', 'utf8'));
  assert.doesNotMatch(src, /AIza[0-9A-Za-z_-]{20,}/, 'không được chứa khóa API');
  assert.doesNotMatch(src, /service_role|SERVICE_ROLE_KEY/, 'không được dùng khóa service_role ở client');
  assert.doesNotMatch(src, /sk-[A-Za-z0-9]{20,}/);
});


test('quyền quản lý AI Workforce dùng mã ai.agent.edit đồng bộ backend', async () => {
  const { capabilitiesFrom } = await import('../../src/lib/aiWorkforceLogic.ts');
  const requested: string[] = [];
  const caps = capabilitiesFrom((perm) => { requested.push(perm); return perm === 'ai.agent.edit'; });
  assert.ok(requested.includes('ai.agent.edit'));
  assert.ok(!requested.includes('ai.agent.manage'));
  assert.equal(caps.manage, true);
});

// ---------------------------------------------------------------- Hồi quy: trạng thái agent được phép đổi
// `ai_agent_set_status` (02.4) CHỈ nhận 'hoat_dong' | 'tam_dung'. Nếu giao diện suy ra
// "khác hoat_dong ⇒ kích hoạt" thì agent đã bị thu hồi quyền ('thu_hoi', do 02.7 thêm qua
// `ai_agent_revoke`) sẽ bị gọi 'hoat_dong' — vô hiệu việc thu hồi quyền.
test('thu hồi quyền đi qua RPC backend và yêu cầu quyền quản lý cùng lý do', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync('src/screens/AICommandCenter.tsx', 'utf8');
  const { RPC } = await import('../../src/lib/aiWorkforceLogic.ts');
  assert.equal(RPC.revokeAgent, 'ai_agent_revoke');
  assert.match(src, /canAttempt\(can, 'manage'\)\.allowed && a\.status !== 'thu_hoi'/,
    'chỉ người có quyền quản lý mới thấy nút thu hồi');
  assert.match(src, /Lý do thu hồi \(bắt buộc\)/);
  assert.match(src, /safeWorkforceAction\('thu hồi quyền nhân viên AI', \(\) => revokeAgent/);
  assert.match(src, /revoke\.reason\.trim\(\)\.length < 3/);
});

test('chỉ đảo trạng thái giữa hoat_dong và tam_dung; trạng thái khác bị chặn', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync('src/screens/AICommandCenter.tsx', 'utf8');

  // toggleAgent phải chặn trước khi gọi RPC
  assert.match(src, /a\.status !== 'hoat_dong' && a\.status !== 'tam_dung' && a\.status !== 'nhap'/,
    'toggleAgent chỉ nhận hoat_dong, tam_dung hoặc bản nháp nhap');

  // Bản nháp chỉ được kích hoạt qua quyền manage và RPC backend; không tự giao việc trước khi active.
  assert.match(src, /a\.status === 'hoat_dong' \|\| a\.status === 'tam_dung' \|\| a\.status === 'nhap'/,
    'nút quản lý phải cho phép người có quyền kích hoạt bản nháp');
  assert.match(src, /a\.status === 'nhap' \? 'Kích hoạt chỉ đọc'/,
    'bản nháp hiển thị rõ thao tác kích hoạt chỉ đọc');
  assert.match(src, /canAttempt\(can, 'assign'\)\.allowed && a\.status === 'hoat_dong'/,
    'nút giao việc chỉ hiện với agent đang hoạt động');
  assert.match(src, /canAttempt\(can, 'assign'\)\.allowed && a\.status === 'hoat_dong'/,
    'nút giao việc chỉ hiện với agent đang hoạt động');
});
