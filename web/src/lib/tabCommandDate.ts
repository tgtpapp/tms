// Các hàm phân tích ngày của lệnh VeXeRe — tách riêng để unit test không cần khởi tạo Supabase.
export const bo_dau = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
const TZ = 'Asia/Ho_Chi_Minh';
const homNayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });

/** Ngày được nhắc trong câu lệnh: "hôm nay", "mai" hoặc dd/mm (có thể kèm /yyyy). Trả về yyyy-mm-dd, hoặc null nếu không nhắc ngày. */
export function ngayTrongCau(text: string, hom = homNayIso()): string | null {
  const t = bo_dau(text);
  if (/\bhom nay\b/.test(t)) return hom;
  if (/\bmai\b/.test(t)) {
    const [y, m, d] = hom.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  }
  const x = /\b(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{4}))?\b/.exec(t);
  if (!x) return null;
  const d = Number(x[1]), mo = Number(x[2]);
  let y = x[3] ? Number(x[3]) : Number(hom.slice(0, 4));
  const kiemTra = (yy: number) => {
    const iso = `${yy}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dt = new Date(Date.UTC(yy, mo - 1, d));
    return dt.getUTCDate() === d && dt.getUTCMonth() === mo - 1 ? iso : null;
  };
  let iso = kiemTra(y);
  // Không ghi năm: luôn hiểu trong năm hiện tại; không tự suy đoán sang năm sau.
  return iso;
}

/** Gợi ý gửi cho tiện ích: "vexere" (hôm nay) hoặc "vexere ngay:yyyy-mm-dd" khi câu lệnh có ngày */
/** Số ngày đọc khi câu lệnh không ghi ngày cụ thể: hôm nay và ngày mai */
export const SO_NGAY_TIEP_THEO = 2;

export function ngayTiepTheo(n: number = SO_NGAY_TIEP_THEO): string[] {
  const [y, m, d] = homNayIso().split('-').map(Number);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10));
}

/** Mỗi lệnh đọc đúng một ngày: có ngày (hôm nay, mai, dd/mm) thì đọc ngày đó; không ghi ngày thì đọc hôm nay. */
export function hintTuCau(text: string, hom = homNayIso()): string {
  const ngay = ngayTrongCau(text, hom);
  if (ngay) return `vexere ngay:${ngay}`;
  return 'vexere';
}

/** Kết quả đồng bộ lịch của lệnh tab (không phụ thuộc Supabase để kiểm thử unit được) */
export interface TabCmdResult {
  ngay: string;
  ngay_den?: string;        // khi đọc nhiều ngày: ngày cuối
  so_ngay?: number;         // số ngày đã đọc
  ngay_chua?: string[];     // các ngày Vexere chưa xếp lịch (đã bỏ qua)
  khong_huy?: boolean;
  chua_co_lich?: boolean;   // ngày sau hôm nay mà Vexere chưa xếp lịch: bỏ qua
  moi: number;
  da_co: number;
  bo_sung?: number;
  cap_nhat?: number;
  doi_gio?: number;
  mo_lai?: number;
  huy?: string[];
  giu_ve?: string[];
  can_sua: string[];
  khong_khop: string[];
  loi: string[];
  ve?: {                    // vé của các chuyến trong ngày (tab Hành khách)
    moi: number; cap_nhat: number; huy: number; giu_nguyen: number; bo_qua_xuat_ben: number;
    khong_khop: string[]; loi: string[];
  };
}

/** Gom kết quả đồng bộ nhiều ngày (mỗi ngày một lệnh) thành một kết quả chung.
 * Ngày Vexere chưa xếp lịch chỉ ghi vào ngay_chua; chỉ khi MỌI ngày đều chưa có
 * lịch mới đánh dấu chua_co_lich để câu báo không nuốt mất ngày đã đọc được. */
export function gopKetQuaNhieuNgay(ds: TabCmdResult[]): TabCmdResult {
  const tong = (k: 'moi' | 'da_co' | 'bo_sung' | 'cap_nhat' | 'doi_gio' | 'mo_lai') =>
    ds.reduce((s, r) => s + (r[k] ?? 0), 0);
  const gopMang = (k: 'huy' | 'giu_ve' | 'can_sua' | 'khong_khop' | 'loi') => ds.flatMap((r) => r[k] ?? []);
  const out: TabCmdResult = {
    ngay: ds[0]?.ngay ?? '',
    ngay_den: ds[ds.length - 1]?.ngay,
    so_ngay: ds.length,
    ngay_chua: ds.filter((r) => r.chua_co_lich).map((r) => r.ngay),
    chua_co_lich: ds.length > 0 && ds.every((r) => r.chua_co_lich),
    khong_huy: ds.some((r) => r.khong_huy),
    moi: tong('moi'), da_co: tong('da_co'), bo_sung: tong('bo_sung'),
    cap_nhat: tong('cap_nhat'), doi_gio: tong('doi_gio'), mo_lai: tong('mo_lai'),
    huy: gopMang('huy'), giu_ve: gopMang('giu_ve'),
    can_sua: gopMang('can_sua'), khong_khop: gopMang('khong_khop'), loi: gopMang('loi'),
  };
  const ves = ds.flatMap((r) => (r.ve ? [r.ve] : []));
  if (ves.length) {
    out.ve = {
      moi: ves.reduce((s, v) => s + v.moi, 0), cap_nhat: ves.reduce((s, v) => s + v.cap_nhat, 0),
      huy: ves.reduce((s, v) => s + v.huy, 0), giu_nguyen: ves.reduce((s, v) => s + v.giu_nguyen, 0),
      bo_qua_xuat_ben: ves.reduce((s, v) => s + v.bo_qua_xuat_ben, 0),
      khong_khop: ves.flatMap((v) => v.khong_khop), loi: ves.flatMap((v) => v.loi),
    };
  }
  return out;
}

const ngayNgan = (iso: string) => { const d = iso.split('-'); return `${d[2]}/${d[1]}`; };

function chiTietKetQua(r: TabCmdResult): string[] {
  const lines: string[] = [];
  if (r.khong_huy) lines.push('Đọc ngày tương lai: không tự hủy các chuyến chỉ vì vắng khỏi snapshot; riêng chuyến VeXeRe hiển thị rõ nhưng thiếu cả xe lẫn lái vẫn được hủy mềm nếu chưa có vé và chưa xuất bến.');
  if (r.mo_lai) lines.push(`Đã mở lại ${r.mo_lai} chuyến Vexere có lại.`);
  if (r.bo_sung) lines.push(`Đã điền xe / lái cho ${r.bo_sung} chuyến chưa xếp.`);
  if (r.cap_nhat) lines.push(`Đã cập nhật xe / lái theo Vexere cho ${r.cap_nhat} chuyến.`);
  if (r.doi_gio) lines.push(`Đã đổi giờ ${r.doi_gio} chuyến theo Vexere (giữ vé).`);
  if (r.huy?.length) lines.push(`Đã hủy mềm và ẩn ${r.huy.length} chuyến thiếu xe/lái hoặc không còn trên Vexere; vé và dữ liệu giao dịch vẫn được giữ: ${r.huy.join('; ')}.`);
  if (r.giu_ve?.length) lines.push(`${r.giu_ve.length} chuyến không còn trên Vexere nhưng đã có vé, giữ nguyên: ${r.giu_ve.join('; ')}.`);
  if (r.can_sua.length) lines.push(`Cần sửa tay (chưa thay đổi): ${r.can_sua.join('; ')}.`);
  if (r.khong_khop.length) lines.push(`Không khớp tuyến trong app, cần nhập tay: ${r.khong_khop.join('; ')}.`);
  if (r.loi.length) lines.push(`Lỗi: ${r.loi.join('; ')}.`);
  if (r.ve) {
    const v = r.ve;
    lines.push(`Vé: thêm ${v.moi}, cập nhật ${v.cap_nhat}, hủy ${v.huy}, giữ nguyên ${v.giu_nguyen}, bỏ qua ${v.bo_qua_xuat_ben} chuyến đã xuất bến.`);
    if (v.khong_khop.length) lines.push(`Vé chưa đồng bộ vì không khớp chuyến: ${v.khong_khop.join('; ')}.`);
    if (v.loi.length) lines.push(`Lỗi vé: ${v.loi.join('; ')}.`);
  }
  return lines;
}

/** Câu báo kết quả cho khung chat. Có lỗi thì phải nói chưa hoàn tất ngay từ đầu:
 * dữ liệu chưa chắc đã ghi vào TMS thì tuyệt đối không báo cập nhật thành công. */
export function tabCmdResultText(r: TabCmdResult): string {
  if (r.so_ngay && r.so_ngay > 1) {
    const khoang = `${ngayNgan(r.ngay)} đến ${ngayNgan(r.ngay_den ?? r.ngay)}`;
    if (r.chua_co_lich) return `Vexere chưa xếp lịch các ngày từ ${khoang}, bỏ qua.`;
    const dong = r.loi.length
      ? [`Đồng bộ lịch ${r.so_ngay} ngày từ ${khoang} CHƯA HOÀN TẤT, không tính là đã cập nhật theo Vexere.`]
      : [`Lịch ${r.so_ngay} ngày từ ${khoang}: thêm mới ${r.moi} chuyến, bỏ qua ${r.da_co} chuyến đã có.`];
    if (r.ngay_chua?.length) dong.push(`Chưa có lịch, bỏ qua: ${r.ngay_chua.map(ngayNgan).join(', ')}.`);
    return [...dong, ...chiTietKetQua(r)].join('\n');
  }
  const d = r.ngay.split('-');
  if (r.chua_co_lich) return `Vexere chưa xếp lịch ngày ${d[2]}/${d[1]}/${d[0]}, bỏ qua.`;
  const dong = r.loi.length
    ? [`Đồng bộ lịch ngày ${d[2]}/${d[1]}/${d[0]} CHƯA HOÀN TẤT, không tính là đã cập nhật theo Vexere.`]
    : [`Lịch ngày ${d[2]}/${d[1]}/${d[0]}: thêm mới ${r.moi} chuyến, bỏ qua ${r.da_co} chuyến đã có.`];
  return [...dong, ...chiTietKetQua(r)].join('\n');
}

