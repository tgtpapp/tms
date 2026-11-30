// Danh mục giấy tờ + các ô AI cần đọc.
// TỆP NÀY CÓ 2 BẢN GIỐNG HỆT NHAU: supabase/functions/_shared/doc_types.ts và web/src/lib/docTypes.ts
// (CI kiểm tra). Mã loại giấy phải khớp bảng public.document_types.
//
// Quy ước khóa:
//   so_giay, noi_cap, ngay_cap, hieu_luc_tu, het_han  → cột chính của giấy tờ
//   xe.*                                              → thông tin xe (điền sẵn hồ sơ xe, đối chiếu biển số)
//   nv.*                                              → thông tin nhân viên (điền sẵn hồ sơ lái xe / nhân viên)
//   còn lại                                           → lưu thêm trong data của giấy tờ

export type FieldKind = 'text' | 'date' | 'int' | 'money';
export interface DocField { key: string; label: string; kind: FieldKind }
export type OwnerKind = 'xe' | 'nhan_su' | 'cong_ty';
export interface DocTypeDef {
  code: string; owner: OwnerKind; name: string; hasExpiry: boolean; required: boolean; fields: DocField[];
  sides?: string[];   // giấy có nhiều mặt: mỗi mặt một ô tải ảnh riêng (vd: mặt trước, mặt sau)
  record?: boolean;   // giấy của 1 dòng lý lịch hành nghề (không phải giấy tờ hiện hành)
}

const f = (key: string, label: string, kind: FieldKind = 'text'): DocField => ({ key, label, kind });

const XE_CO_BAN = [f('xe.bien_so', 'Biển số'), f('xe.so_khung', 'Số khung'), f('xe.so_may', 'Số máy')];
const HIEU_LUC = [f('hieu_luc_tu', 'Hiệu lực từ ngày', 'date'), f('het_han', 'Hết hạn ngày', 'date')];
const BAO_HIEM = [
  f('so_giay', 'Số hợp đồng / giấy chứng nhận'), f('noi_cap', 'Công ty bảo hiểm'), f('xe.bien_so', 'Biển số'),
  f('ngay_cap', 'Ngày cấp', 'date'), ...HIEU_LUC,
];

export const DOC_TYPES: DocTypeDef[] = [
  {
    code: 'dang_ky', owner: 'xe', name: 'Giấy đăng ký xe (cà vẹt)', hasExpiry: false, required: true,
    fields: [
      f('so_giay', 'Số đăng ký'), ...XE_CO_BAN, f('xe.chu_xe', 'Tên chủ xe'), f('dia_chi_chu_xe', 'Địa chỉ chủ xe'),
      f('xe.nhan_hieu', 'Nhãn hiệu'), f('xe.so_loai', 'Số loại'), f('xe.mau_son', 'Màu sơn'),
      f('xe.so_cho', 'Số chỗ', 'int'), f('xe.nam_san_xuat', 'Năm sản xuất', 'int'), f('noi_cap', 'Nơi cấp'),
      f('ngay_cap', 'Ngày đăng ký', 'date'), f('het_han', 'Có giá trị đến (nếu có)', 'date'),
    ],
  },
  {
    code: 'kiem_dinh', owner: 'xe', name: 'Giấy chứng nhận kiểm định (đăng kiểm)', hasExpiry: true, required: true,
    fields: [
      f('so_giay', 'Số seri giấy chứng nhận'), f('so_tem', 'Số tem kiểm định'), ...XE_CO_BAN,
      f('xe.nhan_hieu', 'Nhãn hiệu'), f('xe.so_loai', 'Số loại'), f('xe.nam_san_xuat', 'Năm sản xuất', 'int'),
      f('xe.nuoc_san_xuat', 'Nước sản xuất'), f('xe.cho_ngoi', 'Số chỗ ngồi', 'int'), f('xe.cho_nam', 'Số chỗ nằm', 'int'),
      f('xe.cho_dung', 'Số chỗ đứng', 'int'), f('xe.khoi_luong_ban_than', 'Khối lượng bản thân (kg)', 'int'),
      f('xe.khoi_luong_toan_bo', 'Khối lượng toàn bộ cho phép (kg)', 'int'), f('nien_han', 'Niên hạn sử dụng (năm)', 'int'),
      f('noi_cap', 'Đơn vị kiểm định'), f('ngay_cap', 'Ngày kiểm định', 'date'), f('het_han', 'Có hiệu lực đến', 'date'),
    ],
  },
  { code: 'bh_tnds', owner: 'xe', name: 'Bảo hiểm trách nhiệm dân sự bắt buộc', hasExpiry: true, required: true,
    fields: [...BAO_HIEM, f('phi_bao_hiem', 'Phí bảo hiểm (đồng)', 'money')] },
  { code: 'bh_vat_chat', owner: 'xe', name: 'Bảo hiểm vật chất xe', hasExpiry: true, required: false,
    fields: [...BAO_HIEM, f('so_tien_bao_hiem', 'Số tiền bảo hiểm (đồng)', 'money'),
             f('muc_khau_tru', 'Mức khấu trừ (đồng/vụ)', 'money'), f('phi_bao_hiem', 'Phí bảo hiểm (đồng)', 'money')] },
  { code: 'bh_hanh_khach', owner: 'xe', name: 'Bảo hiểm tai nạn hành khách', hasExpiry: true, required: false,
    fields: [...BAO_HIEM, f('so_tien_bao_hiem', 'Số tiền bảo hiểm (đồng/người)', 'money'),
             f('so_nguoi', 'Số người được bảo hiểm', 'int'), f('phi_bao_hiem', 'Phí bảo hiểm (đồng)', 'money')] },
  { code: 'phu_hieu', owner: 'xe', name: 'Phù hiệu xe', hasExpiry: true, required: true,
    fields: [f('so_giay', 'Số phù hiệu'), f('loai_phu_hieu', 'Loại phù hiệu (tuyến cố định, hợp đồng…)'),
             f('xe.bien_so', 'Biển số'), f('noi_cap', 'Cơ quan cấp'), f('ngay_cap', 'Ngày cấp', 'date'), f('het_han', 'Có giá trị đến', 'date')] },
  { code: 'hop_dong_thue', owner: 'xe', name: 'Hợp đồng thuê xe / hợp tác kinh doanh', hasExpiry: true, required: false,
    fields: [f('so_giay', 'Số hợp đồng'), f('noi_cap', 'Bên cho thuê / bên hợp tác'), f('xe.bien_so', 'Biển số'),
             f('ngay_cap', 'Ngày ký', 'date'), ...HIEU_LUC, f('gia_thue', 'Giá thuê (đồng/tháng)', 'money')] },
  { code: 'cai_tao', owner: 'xe', name: 'Giấy chứng nhận cải tạo', hasExpiry: false, required: false,
    fields: [f('so_giay', 'Số giấy chứng nhận'), ...XE_CO_BAN, f('noi_dung_cai_tao', 'Nội dung cải tạo'),
             f('noi_cap', 'Cơ quan cấp'), f('ngay_cap', 'Ngày cấp', 'date')] },
  { code: 'binh_chua_chay', owner: 'xe', name: 'Bình chữa cháy (hạn nạp / kiểm định)', hasExpiry: true, required: false,
    fields: [f('so_giay', 'Số / mã bình'), ...XE_CO_BAN, f('noi_cap', 'Đơn vị nạp / kiểm định'), f('ngay_cap', 'Ngày nạp / kiểm định gần nhất', 'date'), f('het_han', 'Hết hạn ngày', 'date')] },
  { code: 'bua_thoat_hiem', owner: 'xe', name: 'Búa phá kính thoát hiểm', hasExpiry: false, required: false,
    fields: [...XE_CO_BAN, f('so_luong', 'Số lượng (cái)', 'int'), f('vi_tri', 'Vị trí treo')] },
  // ------------------------------------------------------------ Giấy tờ cá nhân
  {
    code: 'cccd', owner: 'nhan_su', name: 'Căn cước / Căn cước công dân', hasExpiry: true, required: true,
    sides: ['Mặt trước', 'Mặt sau'],
    fields: [
      f('so_giay', 'Số CCCD / số định danh cá nhân'), f('nv.ho_ten', 'Họ và tên'), f('nv.ngay_sinh', 'Ngày sinh', 'date'),
      f('nv.gioi_tinh', 'Giới tính'), f('quoc_tich', 'Quốc tịch'), f('que_quan', 'Quê quán / nơi đăng ký khai sinh'),
      f('nv.noi_thuong_tru', 'Nơi thường trú / nơi cư trú'), f('het_han', 'Có giá trị đến', 'date'),
      f('dac_diem_nhan_dang', 'Đặc điểm nhân dạng'), f('ngay_cap', 'Ngày cấp', 'date'), f('noi_cap', 'Nơi cấp / cơ quan cấp'),
    ],
  },
  {
    code: 'gplx', owner: 'nhan_su', name: 'Giấy phép lái xe', hasExpiry: true, required: false,
    sides: ['Mặt trước', 'Mặt sau'],
    fields: [
      f('so_giay', 'Số giấy phép lái xe'), f('hang', 'Hạng (vd: D, D2, C)'), f('nv.ho_ten', 'Họ và tên'),
      f('nv.ngay_sinh', 'Ngày sinh', 'date'), f('noi_cap', 'Nơi cấp'), f('ngay_cap', 'Ngày cấp', 'date'),
      f('ngay_trung_tuyen', 'Ngày trúng tuyển', 'date'), f('het_han', 'Có giá trị đến', 'date'),
    ],
  },
  {
    code: 'kham_suc_khoe', owner: 'nhan_su', name: 'Giấy khám sức khỏe lái xe', hasExpiry: true, required: false,
    fields: [f('noi_cap', 'Cơ sở y tế'), f('nv.ho_ten', 'Họ và tên'), f('ngay_cap', 'Ngày khám', 'date'),
             f('hang_du_dieu_kien', 'Đủ điều kiện lái xe hạng'), f('ket_luan', 'Kết luận'), f('het_han', 'Có giá trị đến', 'date')],
  },
  {
    code: 'tap_huan', owner: 'nhan_su', name: 'Giấy chứng nhận tập huấn nghiệp vụ', hasExpiry: true, required: false,
    fields: [f('so_giay', 'Số giấy chứng nhận'), f('nv.ho_ten', 'Họ và tên'), f('noi_cap', 'Đơn vị tổ chức tập huấn'),
             f('ngay_cap', 'Ngày cấp', 'date'), f('het_han', 'Có giá trị đến', 'date')],
  },
  {
    code: 'hop_dong_ld', owner: 'nhan_su', name: 'Hợp đồng lao động', hasExpiry: true, required: false,
    fields: [f('so_giay', 'Số hợp đồng'), f('loai_hop_dong', 'Loại hợp đồng'), f('nv.ho_ten', 'Họ và tên người lao động'),
             f('chuc_danh', 'Chức danh / công việc'), f('ngay_cap', 'Ngày ký', 'date'), f('hieu_luc_tu', 'Từ ngày', 'date'),
             f('het_han', 'Đến ngày (trống nếu không xác định thời hạn)', 'date')],
  },
  // ------------------------------------------------------------ Lý lịch hành nghề lái xe (Phụ lục II, TT 36/2024)
  // Khóa: ngay → ngày của dòng lý lịch, so_giay → số biên bản / quyết định, noi_dung → nội dung chính
  { code: 'll_suc_khoe', owner: 'nhan_su', record: true, name: 'Theo dõi sức khỏe', hasExpiry: false, required: false,
    fields: [f('ngay', 'Ngày khám', 'date'), f('noi_dung', 'Kết luận sức khỏe'), f('co_so', 'Cơ sở y tế'), f('ghi_chu', 'Bệnh / lưu ý')] },
  { code: 'll_vi_pham', owner: 'nhan_su', record: true, name: 'Vi phạm', hasExpiry: false, required: false,
    fields: [f('ngay', 'Ngày vi phạm', 'date'), f('so_giay', 'Số biên bản / quyết định xử phạt'), f('noi_dung', 'Hành vi vi phạm'),
             f('xe.bien_so', 'Biển số xe'), f('hinh_thuc', 'Hình thức xử phạt'), f('so_tien', 'Số tiền phạt (đồng)', 'money'),
             f('tru_diem', 'Số điểm GPLX bị trừ', 'int'), f('co_quan', 'Cơ quan xử lý')] },
  { code: 'll_tai_nan', owner: 'nhan_su', record: true, name: 'Tai nạn giao thông', hasExpiry: false, required: false,
    fields: [f('ngay', 'Ngày xảy ra', 'date'), f('so_giay', 'Số biên bản'), f('noi_dung', 'Mô tả vụ việc'), f('xe.bien_so', 'Biển số xe'),
             f('dia_diem', 'Địa điểm'), f('thiet_hai', 'Thiệt hại'), f('trach_nhiem', 'Kết luận trách nhiệm')] },
  { code: 'll_khen_thuong', owner: 'nhan_su', record: true, name: 'Khen thưởng', hasExpiry: false, required: false,
    fields: [f('ngay', 'Ngày quyết định', 'date'), f('so_giay', 'Số quyết định'), f('noi_dung', 'Nội dung khen thưởng'),
             f('hinh_thuc', 'Hình thức khen thưởng'), f('so_tien', 'Tiền thưởng (đồng)', 'money')] },
  { code: 'll_ky_luat', owner: 'nhan_su', record: true, name: 'Kỷ luật', hasExpiry: false, required: false,
    fields: [f('ngay', 'Ngày quyết định', 'date'), f('so_giay', 'Số quyết định'), f('noi_dung', 'Lý do kỷ luật'),
             f('hinh_thuc', 'Hình thức kỷ luật')] },
  { code: 'll_dao_tao', owner: 'nhan_su', record: true, name: 'Đào tạo / tập huấn', hasExpiry: false, required: false,
    fields: [f('ngay', 'Ngày hoàn thành', 'date'), f('so_giay', 'Số giấy chứng nhận'), f('noi_dung', 'Nội dung đào tạo / tập huấn'),
             f('co_so', 'Đơn vị tổ chức'), f('het_han', 'Có giá trị đến', 'date')] },
  // ------------------------------------------------------------ Giấy tờ công ty (Cấu hình → Thông tin công ty)
  { code: 'gpkd_van_tai', owner: 'cong_ty', name: 'Giấy phép kinh doanh vận tải bằng xe ô tô', hasExpiry: false, required: false,
    fields: [f('so_giay', 'Số giấy phép'), f('ten_don_vi', 'Tên đơn vị kinh doanh'), f('nguoi_dai_dien', 'Người đại diện theo pháp luật'),
             f('dia_chi', 'Địa chỉ trụ sở'), f('loai_hinh', 'Loại hình kinh doanh được phép'), f('ngay_cap', 'Ngày cấp', 'date'),
             f('noi_cap', 'Cơ quan cấp')] },
];

export const docTypeOf = (code: string): DocTypeDef | undefined => DOC_TYPES.find((d) => d.code === code);

/** Khóa biển số dùng để so sánh: bỏ dấu chấm, gạch, khoảng trắng, viết hoa. */
export const plateKey = (s: string): string => s.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
export const PLATE_RE = /^[0-9]{2}[A-Z]{1,2}[0-9]{4,6}$/;
