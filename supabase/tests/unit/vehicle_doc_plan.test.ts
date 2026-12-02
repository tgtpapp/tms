// Kiểm thử quy tắc không lưu trùng giấy tờ xe (web/src/lib/vehicleDocPlan.ts): trùng nội dung chỉ giữ 1 bản,
// giấy đổi thay đúng chỗ, bản cũ chỉ ẩn chứ không xóa.
import { assertEquals } from 'jsr:@std/assert@1';
import { parseNote, planFile, type SavedRow } from '../../../web/src/lib/vehicleDocPlan.ts';

const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const row = (id: string, sig: string, hash: string | null, folderId = 'F1'): SavedRow => ({ id, sig, hash, folderId });

Deno.test('ghi chú: đọc đủ khóa, dấu và mã nội dung', () => {
  const p = parseNote(`Đăng ký · số 12 [gt:0a1b2c3d-0000-0000-0000-000000000001:2] sig:k9x1 h:${H1}`);
  assertEquals(p.key, 'gt:0a1b2c3d-0000-0000-0000-000000000001:2');
  assertEquals(p.sig, 'k9x1');
  assertEquals(p.hash, H1);
  assertEquals(parseNote('ghi chú cũ không có khóa').key, null);
});

Deno.test('giấy mới, nội dung mới: tải lên', () => {
  assertEquals(planFile({ cur: undefined, sig: 's1', sameHash: undefined }), { kind: 'upload', replaceId: null });
});

Deno.test('đã lưu đúng dấu: giữ nguyên, không làm gì', () => {
  const cur = row('A', 's1', H1);
  assertEquals(planFile({ cur, sig: 's1', sameHash: cur }), { kind: 'keep', id: 'A' });
});

Deno.test('cùng nội dung, đổi thông tin giấy (số, ngày): cập nhật bản đang có, không sinh bản mới', () => {
  const cur = row('A', 's1', H1);
  assertEquals(planFile({ cur, sig: 's2', sameHash: cur }), { kind: 'touch', id: 'A' });
});

Deno.test('nội dung đã có ở khóa khác trong cùng thư mục: dùng lại, không tải lên', () => {
  const other = row('X', 's9', H1);
  assertEquals(planFile({ cur: undefined, sig: 's1', sameHash: other }), { kind: 'reuse', id: 'X', supersede: null });
});

Deno.test('giấy đổi file nhưng nội dung đã có ở bản khác: ẩn bản cũ của khóa, dùng bản đã có', () => {
  const cur = row('A', 's1', H2);
  const other = row('X', 's9', H1);
  assertEquals(planFile({ cur, sig: 's2', sameHash: other }), { kind: 'reuse', id: 'X', supersede: 'A' });
});

Deno.test('giấy đổi, nội dung mới: tải lên và thay bản cũ đúng chỗ (replace_id)', () => {
  const cur = row('A', 's1', H1);
  assertEquals(planFile({ cur, sig: 's2', sameHash: undefined }), { kind: 'upload', replaceId: 'A' });
});
