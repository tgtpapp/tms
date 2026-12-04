// Danh mục ô cho AI ở Scan tài liệu: dò 4 góc tờ giấy, đọc nội dung (nhận dạng chữ, nhận ra Lệnh vận chuyển / Hợp đồng).
import type { ReadDef } from './doc_reader.ts';

// Scan tài liệu (như app cũ): AI dò 4 góc tờ giấy trong ảnh chụp
const t = (key: string, label: string, kind: 'text' | 'date' | 'int' = 'text') => ({ key, label, kind });
export const SCAN_QUAD: ReadDef = {
  code: 'scan_khung', owner: 'cong_ty', name: 'ảnh chụp một tờ giấy / tài liệu đặt trên mặt bàn hoặc nền khác', hasExpiry: false, required: false,
  fields: (['tl', 'tr', 'br', 'bl'] as const).flatMap((k) => {
    const n = { tl: 'trên trái', tr: 'trên phải', br: 'dưới phải', bl: 'dưới trái' }[k];
    return [t(`${k}_x`, `Góc ${n}: x (0 = mép trái ảnh, 1000 = mép phải)`, 'int'), t(`${k}_y`, `Góc ${n}: y (0 = mép trên ảnh, 1000 = mép dưới)`, 'int')];
  }),
  hint: [
    'Đây không phải đọc chữ: hãy tìm 4 GÓC MÉP NGOÀI của tờ giấy, tức chỗ tờ giấy chạm nền. Tọa độ theo thang 0-1000 của ảnh.',
    'Mép giấy có thể đồng màu hoặc chỉ hơi khác nền (giấy trắng trên bàn trắng, giấy vàng trên nền xanh, bóng đổ mờ): khi đó nhìn hình dạng. Tờ giấy là hình chữ nhật có 4 cạnh thẳng, góc gần vuông. Đặt mỗi góc tại giao của hai cạnh thẳng kéo dài, không đặt theo màu.',
    'Không lấy khung kẻ, chữ hay viền in bên trong tờ giấy; không lấy mép bàn, mép khay hay bóng đổ bên ngoài tờ giấy.',
    'Mỗi góc đặt đúng theo vị trí trong ảnh chụp (trên trái = góc phía trên bên trái của ảnh), không theo chiều chữ trên giấy. Tờ giấy bị cong hoặc nghiêng: lấy 4 góc của hình tứ giác bao quanh tờ giấy.',
    'Góc nằm ngoài ảnh thì đặt trên mép ảnh gần nhất. Chỉ để null khi không thấy tờ giấy nào; nếu thấy tờ giấy mà mép mờ thì vẫn ước lượng 4 góc.',
  ].join('\n'),
};
// Scan tài liệu: AI đọc nội dung (nhận dạng chữ) + nhận ra Lệnh vận chuyển / Hợp đồng để tự đặt tên, xếp thư mục
export const SCAN_DOC: ReadDef = {
  code: 'scan_doc', owner: 'cong_ty', name: 'tài liệu scan (có thể có chữ viết tay)', hasExpiry: false, required: false,
  fields: [
    t('loai', 'Loại: Lệnh vận chuyển | Hợp đồng vận chuyển | Hóa đơn | Phiếu thu/chi | Giấy tờ xe | Giấy tờ cá nhân | Khác'),
    t('tieu_de', 'Tiêu đề tài liệu'), t('so_van_ban', 'Số văn bản / số hiệu'), t('ngay', 'Ngày của tài liệu', 'date'), t('tom_tat', 'Tóm tắt 1-2 câu'),
    t('noi_dung', 'TOÀN BỘ chữ đọc được trên tài liệu, giữ thứ tự và xuống dòng như trên giấy'),
    t('lenh_so', 'Lệnh vận chuyển: số lệnh, chép đúng như in (vd 26040714/LVC-CT)'), t('lenh_tu_ngay', 'Lệnh: hiệu lực từ ngày', 'date'), t('lenh_den_ngay', 'Lệnh: hiệu lực đến ngày', 'date'),
    t('lai_xe_1', 'Lệnh: họ tên lái xe 1'), t('lai_xe_2', 'Lệnh: họ tên lái xe 2'), t('bien_so', 'Biển số xe'), t('tuyen', 'Lệnh: dòng Tuyến'), t('ma_tuyen', 'Lệnh: mã số tuyến'),
    t('ben_di', 'Lệnh: bến xuất phát lượt đi'), t('ben_ve', 'Lệnh: bến xuất phát lượt về'), t('ngay_xuat', 'Lệnh: ngày xuất bến lượt đi', 'date'),
    t('gio_xuat', 'Lệnh: giờ xe chạy (giờ xuất bến) ĐẦU TIÊN ở phần "Lượt xe thực hiện" → "Giờ xe chạy" / dòng Xuất bến lượt 1 (chép đúng như trên giấy, vd "11 giờ 00" hoặc "08:30"; để null nếu trống/mờ/không đọc được, KHÔNG tự đoán)'),
  ],
  hint: 'Các ô bắt đầu bằng "Lệnh" chỉ điền khi là Lệnh vận chuyển. Năm viết tắt (vd 26) là 2026. Riêng gio_xuat: chỉ đọc giờ xuất bến đầu tiên ở phần "Lượt xe thực hiện" → "Giờ xe chạy"; không tự suy từ số lệnh hay giờ đến bến; nếu trống hoặc mờ không đọc chắc chắn thì trả null.',
};

// Lưu lệnh đã đóng dấu (quét mã QR trên lệnh): đọc số lệnh, các dòng lệnh để xếp thư mục, đếm dấu mộc bến xe
export const LENH_DAU: ReadDef = {
  code: 'lenh_dau', owner: 'cong_ty', name: 'Lệnh vận chuyển đã được bến xe ký và đóng dấu', hasExpiry: false, required: false,
  fields: [
    t('loai', 'Loại: Lệnh vận chuyển | Khác'),
    t('lenh_so', 'Số lệnh, chép đúng như in (vd 0700-22112026-458/LVC-TGTP)'), t('tuyen', 'Dòng Tuyến'), t('ma_tuyen', 'Mã số tuyến'), t('bien_so', 'Biển số xe'),
    t('lenh_tu_ngay', 'Hiệu lực từ ngày', 'date'),
    t('ngay_xuat', 'Ngày xuất bến lượt đi', 'date'),
    t('gio_xuat', 'Giờ xe chạy (giờ xuất bến) ĐẦU TIÊN ở phần "Lượt xe thực hiện" → "Giờ xe chạy" / dòng Xuất bến lượt 1 (chép đúng như trên giấy, vd "11 giờ 00" hoặc "08:30"; để null nếu trống/mờ/không đọc được, KHÔNG tự đoán)'),
    t('so_dau_ben', 'Số con dấu (mộc tròn) của BẾN XE đóng trong cột "Bến xe (Ký tên và đóng dấu)" của bảng lượt xe', 'int'),
    t('dau_luot_di', 'Số dấu mộc tròn của bến xe ở dòng LƯỢT ĐI (lượt 1) của bảng lượt xe', 'int'),
    t('dau_luot_ve', 'Số dấu mộc tròn của bến xe ở dòng LƯỢT VỀ (lượt 2) của bảng lượt xe', 'int'),
  ],
  hint: 'Chỉ đếm dấu mộc tròn của bến xe nằm trong cột "Bến xe" của bảng lượt xe (mỗi ô một dấu). KHÔNG đếm con dấu công ty ở ô Giám đốc, không đếm chữ ký không có dấu. Không chắc là dấu thì không đếm. Năm viết tắt (vd 26) là 2026. Riêng gio_xuat: chỉ đọc giờ xuất bến đầu tiên ở bảng lượt xe; không tự suy từ số lệnh hay giờ đến bến; trống hoặc mờ thì trả null.',
};
