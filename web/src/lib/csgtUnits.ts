// Kiểm chứng nghiệm thu live SA05 module dispatch (M03) — thay đổi thử, không hợp nhất.
// Tỉnh/thành và đơn vị CSGT nhận giấy xác nhận, giấy giới thiệu người điều khiển xe vi phạm.
// Cơ cấu sau sắp xếp theo Nghị quyết 202/2025/QH15 (có hiệu lực 12/6/2025; chính quyền hai cấp từ 1/7/2025):
// cả nước 34 đơn vị cấp tỉnh = 28 tỉnh + 6 thành phố trực thuộc Trung ương (Hà Nội, Huế, Hải Phòng, Đà Nẵng, TP. Hồ Chí Minh, Cần Thơ).
// Đã bỏ khỏi danh sách: các tỉnh cũ đã sáp nhập (ví dụ Bình Dương, Bà Rịa - Vũng Tàu → TP. Hồ Chí Minh; Long An → Tây Ninh;
// Tiền Giang → Đồng Tháp; Bình Thuận → Lâm Đồng; Bình Phước → Đồng Nai) và các Đội CSGT cấp quận/huyện đã giải thể cùng cấp huyện.

/** Tỉnh/thành mặc định (giấy cũ đã lưu không có trường này thì dùng mặc định). */
export const TINH_MAC_DINH = 'TP. Hồ Chí Minh';

/** Khóa tenant_settings lưu đơn vị CSGT tự thêm của từng nhà xe: { "<tỉnh/thành>": ["Đội ...", ...] }. */
export const DON_VI_KEY = 'csgt.don_vi';

/** Nhóm 1: tỉnh/thành trọng điểm phía Nam và tuyến xe hay chạy qua, đưa lên đầu để chọn nhanh. */
const NHOM_TRONG_DIEM = [
  'TP. Hồ Chí Minh', 'Đồng Nai', 'Tây Ninh', 'Đồng Tháp', 'Lâm Đồng', 'TP. Cần Thơ',
  'Vĩnh Long', 'An Giang', 'Cà Mau', 'Khánh Hòa', 'Đắk Lắk', 'Gia Lai',
];

/** Nhóm 2: các tỉnh, thành còn lại (sắp theo bảng chữ cái tiếng Việt). */
const NHOM_KHAC = [
  'TP. Hà Nội', 'TP. Hải Phòng', 'TP. Đà Nẵng', 'TP. Huế', 'Tuyên Quang', 'Lào Cai', 'Thái Nguyên',
  'Phú Thọ', 'Bắc Ninh', 'Quảng Ninh', 'Hưng Yên', 'Ninh Bình', 'Thanh Hóa', 'Nghệ An', 'Hà Tĩnh',
  'Quảng Trị', 'Quảng Ngãi', 'Cao Bằng', 'Lạng Sơn', 'Lai Châu', 'Điện Biên', 'Sơn La',
];

const collator = new Intl.Collator('vi');

export const TINH_NHOM: { nhom: string; ds: string[] }[] = [
  { nhom: 'Trọng điểm phía Nam và tuyến hay qua', ds: NHOM_TRONG_DIEM },
  { nhom: 'Các tỉnh, thành khác', ds: [...NHOM_KHAC].sort((a, b) => collator.compare(a, b)) },
];

/** Tùy chọn cho ô chọn tỉnh/thành (đã đúng thứ tự nhóm). */
export const TINH_OPTIONS: [string, string][] = TINH_NHOM.flatMap((g) => g.ds).map((t) => [t, t]);

/**
 * Đơn vị CSGT có sẵn (đã kiểm chứng theo nguồn công bố). Chỉ ghi các đơn vị đã xác minh;
 * tỉnh/thành khác chưa có đơn vị nào thì nhà xe tự thêm bằng ô nhập và nút "Lưu cho nhà xe".
 * - Đội CSGT Nam Sài Gòn, Đội CSGT Tân Sơn Nhất, Trạm CSGT Đa Phước: thuộc Phòng CSGT (PC08) Công an TP. Hồ Chí Minh (plo.vn, 26/11/2025).
 */
const DON_VI_CO_SAN: Record<string, string[]> = {
  'TP. Hồ Chí Minh': ['Đội CSGT Nam Sài Gòn', 'Đội CSGT Tân Sơn Nhất', 'Trạm CSGT Đa Phước'],
};

/** "Công an TP. Hồ Chí Minh" / "Công an tỉnh Đồng Nai". */
export const congAnOf = (tinh: string) => (tinh.startsWith('TP.') ? `Công an ${tinh}` : `Công an tỉnh ${tinh}`);

/** Dòng Phòng CSGT (PC08) của tỉnh/thành, dùng cho giấy xác nhận: "Phòng CSGT - Công an tỉnh Đồng Nai". */
export const phongCsgtOf = (tinh: string) => `Phòng CSGT - ${congAnOf(tinh)}`;

/**
 * Danh sách gợi ý đơn vị nhận giấy của một tỉnh/thành:
 * Phòng CSGT đứng đầu, sau đó là các Đội/Trạm có sẵn và các Đội/Trạm nhà xe đã lưu (không trùng).
 */
export function donViOf(tinh: string, saved: Record<string, string[]> = {}): string[] {
  const phong = phongCsgtOf(tinh);
  const khac = [...(DON_VI_CO_SAN[tinh] ?? []), ...(saved[tinh] ?? [])]
    .map((v) => v.trim().replace(/\s+/g, ' '))
    .filter((v) => v && v !== phong);
  return [phong, ...new Set(khac)];
}
