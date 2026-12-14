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

