import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gopKetQuaNhieuNgay, hintTuCau, ngayTrongCau, tabCmdResultText } from '../../src/lib/tabCommandDate.ts';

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

test('ngày tương lai giữ chuyến vắng khỏi snapshot không được báo là lỗi', () => {
  const text = tabCmdResultText(ketQua({ khong_huy: true, moi: 1 }));
  assert.match(text, /^Lịch ngày/);
  assert.match(text, /không tự hủy các chuyến chỉ vì vắng khỏi snapshot/);
  assert.doesNotMatch(text, /Lỗi:/);
});

// ---------------------------------------------------------------- Gom kết quả nhiều ngày:
// câu không ghi ngày đọc hôm nay + ngày mai; ngày chưa có lịch không được nuốt
// mất ngày đã đọc được, và lỗi một ngày không được báo thành công chung.
test('gom hai ngày: cộng số liệu, ngày tương lai chưa có lịch vào ngay_chua', () => {
  const gop = gopKetQuaNhieuNgay([
    ketQua({ moi: 2, da_co: 1 }),
    ketQua({ ngay: '2026-12-15', chua_co_lich: true, khong_huy: true }),
  ]);
  assert.equal(gop.so_ngay, 2);
  assert.equal(gop.ngay, TODAY);
  assert.equal(gop.ngay_den, '2026-12-15');
  assert.deepEqual(gop.ngay_chua, ['2026-12-15']);
  assert.ok(!gop.chua_co_lich);
  assert.equal(gop.moi, 2);
  const text = tabCmdResultText(gop);
  assert.match(text, /^Lịch 2 ngày từ 14\/12 đến 15\/12: thêm mới 2 chuyến/);
  assert.match(text, /Chưa có lịch, bỏ qua: 15\/12\./);
});

test('gom hai ngày đều chưa có lịch: báo chưa xếp lịch, không báo thêm mới', () => {
  const gop = gopKetQuaNhieuNgay([
    ketQua({ chua_co_lich: true }),
    ketQua({ ngay: '2026-12-15', chua_co_lich: true }),
  ]);
  assert.equal(gop.chua_co_lich, true);
  assert.match(tabCmdResultText(gop), /^Vexere chưa xếp lịch các ngày từ 14\/12 đến 15\/12, bỏ qua\./);
});

test('một ngày có lỗi trong lượt gom: dòng đầu vẫn là CHƯA HOÀN TẤT', () => {
  const gop = gopKetQuaNhieuNgay([
    ketQua({ moi: 1 }),
    ketQua({ ngay: '2026-12-15', loi: ['Không xác nhận được kết quả đồng bộ'] }),
  ]);
  assert.equal(gop.loi.length, 1);
  const text = tabCmdResultText(gop);
  assert.match(text, /^Đồng bộ lịch 2 ngày từ 14\/12 đến 15\/12 CHƯA HOÀN TẤT/);
});
