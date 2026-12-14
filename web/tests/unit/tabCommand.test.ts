import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hintTuCau, ngayTrongCau } from '../../src/lib/tabCommandDate.ts';

const TODAY = '2026-12-14';

test('dd/mm đã qua vẫn thuộc năm hiện tại, không tự nhảy sang năm sau', () => {
  assert.equal(ngayTrongCau('Cập nhật lịch Vé Xe Rẻ ngày 12/12', TODAY), '2026-12-12');
  assert.equal(hintTuCau('Cập nhật lịch Vé Xe Rẻ ngày 12/12', TODAY), 'vexere ngay:2026-12-12');
});

test('dd/mm tương lai thuộc năm hiện tại', () => {
  assert.equal(ngayTrongCau('Cập nhật lịch ngày 20/12', TODAY), '2026-12-20');
});

test('hôm nay và ngày mai vẫn được tính theo ngày tham chiếu', () => {
  assert.equal(ngayTrongCau('Cập nhật lịch hôm nay', TODAY), TODAY);
  assert.equal(ngayTrongCau('Cập nhật lịch ngày mai', TODAY), '2026-12-15');
});

test('ngày không hợp lệ trả null', () => {
  assert.equal(ngayTrongCau('Cập nhật lịch ngày 31/02', TODAY), null);
});

test('ngày có năm rõ ràng được giữ nguyên kể cả ngày quá khứ', () => {
  assert.equal(ngayTrongCau('Cập nhật lịch ngày 12/12/2025', TODAY), '2025-12-12');
  assert.equal(hintTuCau('Cập nhật lịch ngày 12/12/2025', TODAY), 'vexere ngay:2025-12-12');
});

test('không có ngày trong câu thì giữ hint mặc định', () => {
  assert.equal(hintTuCau('Cập nhật lịch Vé Xe Rẻ', TODAY), 'vexere');
});
