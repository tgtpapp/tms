// AI Self-Healing (SA05): trạng thái run trong DB ↔ nhãn hiển thị ↔ guard hủy
// trong Edge Function platform-self-heal.
//
// Lỗi đã chốt (#512): sau khi RPC platform_self_heal_dispatch_claim chuyển run
// queued → dispatching, hai nhánh hủy khẩn cấp vẫn update với điều kiện
// status='queued' nên không khớp dòng nào (run kẹt 'dispatching', worker đã
// dispatch vẫn claim được). Đồng thời màn hình map nhãn theo 'completed'/
// 'failed' trong khi DB/Edge chỉ ghi 'success'/'failure'/'queued'/'dispatching'.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SELF_HEAL_RUN_STATUS_LABELS, selfHealRunStatusLabel } from '../../src/lib/selfHealStatus.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

test('nhãn trạng thái phủ đúng sáu trạng thái của platform_self_heal_runs', () => {
  assert.deepEqual(Object.keys(SELF_HEAL_RUN_STATUS_LABELS).sort(),
    ['cancelled', 'dispatching', 'failure', 'queued', 'running', 'success']);
  assert.equal(selfHealRunStatusLabel('queued'), 'Đang chờ');
  assert.equal(selfHealRunStatusLabel('dispatching'), 'Đang giao việc');
  assert.equal(selfHealRunStatusLabel('running'), 'Đang chạy');
  assert.equal(selfHealRunStatusLabel('success'), 'Hoàn tất');
  assert.equal(selfHealRunStatusLabel('failure'), 'Thất bại');
  assert.equal(selfHealRunStatusLabel('cancelled'), 'Đã hủy');
  // Giá trị lạ phải hiện nguyên văn để không che trạng thái sai.
  assert.equal(selfHealRunStatusLabel('completed'), 'completed');
});

test('migration: ràng buộc trạng thái khớp tập nhãn ở trên', () => {
  const migration = read('supabase/migrations/20270113000000_platform_self_heal_maintenance.sql');
  for (const status of Object.keys(SELF_HEAL_RUN_STATUS_LABELS)) {
    assert.ok(migration.includes(`'${status}'`), `migration thiếu trạng thái '${status}'`);
  }
});

test('edge: sau dispatch_claim không còn guard hủy theo status=queued', () => {
  const edge = read('supabase/functions/platform-self-heal/index.ts');
  const claimAt = edge.indexOf('platform_self_heal_dispatch_claim');
  assert.ok(claimAt > 0, 'không thấy RPC dispatch_claim trong Edge Function');
  const afterClaim = edge.slice(claimAt);
  assert.equal(afterClaim.includes('.eq("status", "queued")'), false,
    'sau claim run đã là dispatching/running; guard queued làm hủy khẩn cấp thành no-op');
  // Mọi chuyển trạng thái sau claim phải khớp các trạng thái đang hoạt động
  // sau claim: hủy giữa vòng, failure khi GitHub dispatch lỗi, hủy cuối,
  // chuyển running.
  const cancelGuards = afterClaim.match(/\.in\("status", \["dispatching", "running"\]\)/g) ?? [];
  assert.equal(cancelGuards.length, 4,
    'kỳ vọng 4 guard dispatching/running sau claim: hủy giữa vòng, failure, hủy cuối, chuyển running');
});

test('màn hình SA05 dùng helper nhãn và làm mới cả run dispatching', () => {
  const screen = read('web/src/screens/SuperAdminSelfHealing.tsx');
  assert.ok(screen.includes("selfHealRunStatusLabel(r.status)"), 'màn hình phải dùng helper nhãn trạng thái');
  assert.equal(screen.includes("'completed'"), false, 'DB không có trạng thái completed');
  assert.equal(screen.includes("'failed'"), false, 'DB không có trạng thái failed');
  assert.ok(screen.includes("x.status==='dispatching'"),
    'load() phải hỏi trạng thái worker cho cả run dispatching, không chỉ running');
});
