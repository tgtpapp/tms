import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hintTuCau, ngayTrongCau, tabCmdResultText } from '../../src/lib/tabCommandDate.ts';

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

// ---------------------------------------------------------------- Luật báo kết quả:
// dữ liệu chưa chắc đã ghi vào TMS thì không được báo cập nhật thành công.
const ketQua = (o: Partial<Parameters<typeof tabCmdResultText>[0]> = {}): Parameters<typeof tabCmdResultText>[0] => ({
  ngay: TODAY, moi: 0, da_co: 0, can_sua: [], khong_khop: [], loi: [], ...o,
});

test('kết quả thành công vẫn báo đủ số liệu theo ngày', () => {
  const text = tabCmdResultText(ketQua({ moi: 2, da_co: 1, bo_sung: 1 }));
  assert.match(text, /^Lịch ngày 14\/12\/2026: thêm mới 2 chuyến/);
  assert.match(text, /Đã điền xe \/ lái cho 1 chuyến chưa xếp\./);
});

test('cảnh báo trùng xe/lái vẫn xác nhận lịch đã cập nhật theo Vexere', () => {
  const text = tabCmdResultText(ketQua({ canh_bao: ['06:00 Biên Hòa - Vũng Tàu: Xe trùng giờ với chuyến T16'] }));
  assert.match(text, /^Lịch ngày/);
  assert.match(text, /đã cập nhật lịch theo Vexere nhưng có cảnh báo vận hành/i);
  assert.match(text, /Xe trùng giờ với chuyến T16/);
  assert.doesNotMatch(text, /CHƯA HOÀN TẤT/);
});

test('có lỗi thì dòng đầu phải là CHƯA HOÀN TẤT, không báo thêm mới thành công', () => {
  const text = tabCmdResultText(ketQua({ moi: 3, loi: ['Đối chiếu lại sau đồng bộ không đạt: sai xe sau khi ghi'] }));
  assert.match(text, /^Đồng bộ lịch ngày 14\/12\/2026 CHƯA HOÀN TẤT, không tính là đã cập nhật theo Vexere\./);
  assert.doesNotMatch(text, /^Lịch ngày/);
  assert.match(text, /Lỗi: Đối chiếu lại sau đồng bộ không đạt/);
});

test('lỗi ở chế độ nhiều ngày cũng phải đứng đầu và không báo thành công', () => {
  const text = tabCmdResultText(ketQua({ so_ngay: 2, ngay_den: '2026-12-15', moi: 5, loi: ['Không xác nhận được kết quả đồng bộ'] }));
  assert.match(text, /^Đồng bộ lịch 2 ngày từ 14\/12 đến 15\/12 CHƯA HOÀN TẤT/);
  assert.match(text, /Lỗi: Không xác nhận được kết quả đồng bộ/);
});

test('mọi ngày đều không suy diễn Hủy từ chuyến vắng khỏi snapshot', () => {
  const text = tabCmdResultText(ketQua({ khong_huy: true, moi: 1 }));
  assert.match(text, /^Lịch ngày/);
  assert.match(text, /không tự hủy chuyến chỉ vì vắng khỏi snapshot/);
  assert.match(text, /Chỉ trạng thái Hủy tường minh từ Vexere/);
  assert.doesNotMatch(text, /Lỗi:/);
});
