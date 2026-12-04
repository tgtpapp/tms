// Kiểm thử quy tắc đặt tên + xếp thư mục khi lưu scan Lệnh vận chuyển (yy/mm/dd hh/LVC-<hậu tố>).
import { assertEquals } from 'jsr:@std/assert@1';
import {
  docName, docPath, isCompleteLenhName, lenhDate, lenhHour, lenhWarnings, safeName,
  type DocRead,
} from '../../functions/_shared/scan_rules.ts';

const base = (over: Partial<DocRead> = {}): DocRead => ({
  loai: 'Lệnh vận chuyển',
  tieu_de: null,
  so_van_ban: null,
  ngay: null,
  tom_tat: null,
  noi_dung: null,
  lenh_so: '0700-10112026-458/LVC-TGTP',
  lenh_tu_ngay: null,
  lenh_den_ngay: null,
  lai_xe_1: null,
  lai_xe_2: null,
  bien_so: '60B-123.45',
  tuyen: null,
  ma_tuyen: null,
  ben_di: null,
  ben_ve: null,
  ngay_xuat: null,
  gio_xuat: null,
  ...over,
});

Deno.test('lenhDate: lấy ngày hiệu lực / ngày chạy dạng yy/mm/dd và bỏ ngày sai', () => {
  assertEquals(lenhDate(base({ lenh_tu_ngay: '2026-11-10' })), '26/11/10');
  assertEquals(lenhDate(base({ lenh_tu_ngay: '10-11-2026' })), '26/11/10');
  assertEquals(lenhDate(base({ lenh_tu_ngay: '10/11/2026' })), '26/11/10');
  assertEquals(lenhDate(base({ lenh_tu_ngay: '5.1.26' })), '26/01/05');
  // Ưu tiên lenh_tu_ngay > ngay_xuat > ngay
  assertEquals(lenhDate(base({ lenh_tu_ngay: '2026-11-10', ngay_xuat: '2026-11-12', ngay: '2026-11-09' })), '26/11/10');
  assertEquals(lenhDate(base({ lenh_tu_ngay: null, ngay_xuat: '2026-11-12', ngay: '2026-11-09' })), '26/11/12');
  assertEquals(lenhDate(base({ lenh_tu_ngay: null, ngay_xuat: null, ngay: '2026-11-09' })), '26/11/09');
  // Ngày không hợp lệ → null (không đoán)
  assertEquals(lenhDate(base({ lenh_tu_ngay: '2026-02-30' })), null);
  assertEquals(lenhDate(base({ lenh_tu_ngay: '2026-13-01' })), null);
  assertEquals(lenhDate(base({ lenh_tu_ngay: 'mờ' })), null);
  assertEquals(lenhDate(base()), null);
});

Deno.test('lenhHour: trích đúng 2 chữ số giờ đầu tiên, bỏ phút, không tự đoán', () => {
  assertEquals(lenhHour('11 giờ 00'), '11');
  assertEquals(lenhHour('11 gio 00 phút'), '11');
  assertEquals(lenhHour('11 giờ'.normalize('NFD')), '11');
  assertEquals(lenhHour('08:30'), '08');
  assertEquals(lenhHour('8:30'), '08');
  assertEquals(lenhHour('08:30:00'), '08');
  assertEquals(lenhHour('7h45'), '07');
  assertEquals(lenhHour('07H00'), '07');
  assertEquals(lenhHour('8g15'), '08');
  assertEquals(lenhHour('8g'), '08');
  assertEquals(lenhHour('08.30'), '08');
  assertEquals(lenhHour('00:05'), '00');
  assertEquals(lenhHour('23h59'), '23');
  assertEquals(lenhHour('8'), '08');
  assertEquals(lenhHour('11'), '11');
  assertEquals(lenhHour('Xuất bến: 11 giờ 00'), '11');
  assertEquals(lenhHour('Lượt 1: 08:30'), '08');
  assertEquals(lenhHour('08:30 - 14:00'), '08');
  assertEquals(lenhHour('11 giờ 00 / 15:30'), '11');
  assertEquals(lenhHour('10/11/2026 08:30'), '08');
  assertEquals(lenhHour('11 giờ ngày 10/11/2026'), '11');
  assertEquals(lenhHour('11 giờ 25/11/2026'), '11');
  assertEquals(lenhHour('11 giờ ...'), '11');

  // Không đọc được / mơ hồ / sai miền → null (KHÔNG tự đoán)
  assertEquals(lenhHour(null), null);
  assertEquals(lenhHour(undefined), null);
  assertEquals(lenhHour(''), null);
  assertEquals(lenhHour('   '), null);
  assertEquals(lenhHour('mờ'), null);
  assertEquals(lenhHour('không rõ'), null);
  assertEquals(lenhHour('--:--'), null);
  assertEquals(lenhHour('... giờ 30'), null);
  assertEquals(lenhHour('giờ ngày 10/11/2026'), null);
  assertEquals(lenhHour('?8:30'), null);
  assertEquals(lenhHour('1?:00'), null);
  assertEquals(lenhHour('11:??'), null);
  assertEquals(lenhHour('24:00'), null);
  assertEquals(lenhHour('25:00'), null);
  assertEquals(lenhHour('11:75'), null);
  assertEquals(lenhHour('11 giờ 75'), null);
  assertEquals(lenhHour('2026'), null);
  assertEquals(lenhHour('458'), null);
  assertEquals(lenhHour('10/11/2026'), null);
  assertEquals(lenhHour('10.11.2026'), null);
  assertEquals(lenhHour('51B-123.45'), null);
  assertEquals(lenhHour('16 ghế'), null);
});

Deno.test('docName & safeName: Lệnh vận chuyển theo mẫu yy/mm/dd hh/LVC-<hậu tố>', () => {
  const full = base({ lenh_tu_ngay: '2026-11-10', gio_xuat: '11 giờ 00' });
  assertEquals(docName(full, 'TGTP'), '26/11/10 11/LVC-TGTP');
  assertEquals(safeName(docName(full, 'TGTP')), '26-11-10 11-LVC-TGTP');
  assertEquals(lenhWarnings(full), []);

  const colon = base({ lenh_tu_ngay: '10-11-2026', gio_xuat: '08:30' });
  assertEquals(docName(colon, 'ABC'), '26/11/10 08/LVC-ABC');
  assertEquals(docName(colon, ''), '26/11/10 08');

  // Không đọc được giờ: để trống giờ + cảnh báo, KHÔNG lấy 07 từ lenh_so
  const noHour = base({ lenh_so: '0700-10112026-458/LVC-TGTP', lenh_tu_ngay: '2026-11-10', gio_xuat: null });
  assertEquals(docName(noHour, 'TGTP'), '26/11/10/LVC-TGTP');
  assertEquals(safeName(docName(noHour, 'TGTP')), '26-11-10-LVC-TGTP');
  assertEquals(docName(noHour, ''), '26/11/10');
  assertEquals(lenhWarnings(noHour).length, 1);

  // Không đọc được ngày: không bịa yy/mm/dd + cảnh báo
  const noDate = base({ lenh_tu_ngay: null, ngay_xuat: null, ngay: null, gio_xuat: '11:00' });
  assertEquals(docName(noDate, 'TGTP'), 'Lệnh vận chuyển 0700-10112026-458-LVC-TGTP 60B-123.45');
  assertEquals(lenhWarnings(noDate).length, 1);

  // Thiếu cả ngày lẫn giờ: 2 cảnh báo
  const neither = base({ lenh_tu_ngay: null, ngay_xuat: null, ngay: null, gio_xuat: null });
  assertEquals(lenhWarnings(neither).length, 2);

  // Tài liệu khác giữ nguyên quy tắc cũ và không có cảnh báo lệnh
  const hd = base({ loai: 'Hợp đồng vận chuyển', lenh_so: null, so_van_ban: '001/HĐVC', bien_so: '60B-123.45', ngay: '2026-11-10' });
  assertEquals(docName(hd, 'TGTP'), 'Hợp đồng vận chuyển 001-HĐVC 60B-123.45 10-11-2026');
  assertEquals(lenhWarnings(hd), []);
});

Deno.test('isCompleteLenhName: chỉ gộp bản trùng khi đủ ngày + giờ (tránh ẩn bản thiếu giờ)', () => {
  assertEquals(isCompleteLenhName('26/11/10 11/LVC-TGTP'), true);
  assertEquals(isCompleteLenhName('26/11/10 08/LVC-ABC'), true);
  assertEquals(isCompleteLenhName('26/11/10 11'), true);
  assertEquals(isCompleteLenhName('26070706/LVC-TGTP'), true);
  assertEquals(isCompleteLenhName('26/11/10/LVC-TGTP'), false);
  assertEquals(isCompleteLenhName('26/11/10'), false);
  assertEquals(isCompleteLenhName('Lệnh vận chuyển 60B-123.45'), false);
});

Deno.test('docPath: hỗ trợ cả YYYY-MM-DD và DD-MM-YYYY nhất quán với docName', () => {
  const routes = [{ name: 'Hố Nai - Vũng Tàu', registered_code: '60721111A' }];
  const v = base({ lenh_tu_ngay: '10-11-2026', ma_tuyen: '60721111A', gio_xuat: '11 giờ 00' });
  assertEquals(docPath(v, routes, '2026-12-04'), ['2026', '08. Điều hành xe', 'Lệnh vận chuyển', 'HỐ NAI - VŨNG TÀU', 'Tháng 11-2026']);
});
