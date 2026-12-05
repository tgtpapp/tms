// TMS - Đồng bộ vé Vexere (tab Hành khách) vào Bán vé. Phần xử lý thuần, không đụng DOM hay mạng.
// - Đầu chuyến: "07:00 (07:00) • 06/12/2026 • Biên Hòa - Vũng Tàu • …" → giờ, ngày, tuyến.
// - Trạng thái dòng khách → loại vé của sync_vexere_tickets: giu (đặt chỗ), coc (đặt cọc), tt (đã thanh toán), huy (hủy).
// - Khớp chuyến Vexere với chuyến TMS theo ngày + giờ + tuyến (đúng chiều). Không khớp hoặc khớp nhiều chuyến thì bỏ qua, không đồng bộ.
// - Không dùng điểm đón / trả và không dùng mã vé (khóa theo chuyến + ghế + SĐT ở phía database).

const HEADER = /(\d{2}:\d{2})\s*\(\s*\d{2}:\d{2}\s*\)\s*[•·]\s*(\d{2})\/(\d{2})\/(\d{4})\s*[•·]\s*([^•·]+?)\s*(?:[•·]|Lộ trình|$)/;

/** Chữ so sánh: bỏ dấu, chữ thường, chỉ giữ chữ và số. */
export function khoa(s) {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '');
}

/** Đầu chuyến → { gio, ngay (yyyy-mm-dd), tuyen } hoặc null nếu không đọc được. */
export function parseTripHeader(text) {
  const m = HEADER.exec(String(text ?? '').replace(/\s+/g, ' '));
  if (!m) return null;
  return { gio: m[1], ngay: `${m[4]}-${m[3]}-${m[2]}`, tuyen: m[5].trim() };
}

/** Trạng thái dòng khách → loại vé (giu / coc / tt / huy), hoặc null nếu không nhận ra. */
export function loaiVe(text) {
  const k = khoa(text);
  if (!k) return null;
  if (k.includes('huy')) return 'huy';
  if (k.includes('thanhtoan') || k === 'tt' || k.includes('dathanhtoan')) return 'tt';
  if (k.includes('coc')) return 'coc';
  if (k.includes('datcho') || k.includes('giucho') || k.includes('giu')) return 'giu';
  return null;
}

/** "170.000đ" → "170000"; không có số thì undefined. */
export function tienSo(text) {
  const d = String(text ?? '').replace(/[^\d]/g, '');
  return d ? String(Number(d)) : undefined;
}

/** Số điện thoại: chỉ giữ chữ số; trống thì undefined. */
export function dienThoai(text) {
  const d = String(text ?? '').replace(/[^\d]/g, '');
  return d || undefined;
}

/** Ký hiệu ghế trên Vexere (A2, B2, A03…) → chuỗi gọn, hoặc null. */
export function kyHieuGhe(text) {
  const s = String(text ?? '').trim().toUpperCase().replace(/\s+/g, '');
  return /^[A-Z]{1,3}\d{1,3}$/.test(s) ? s : null;
}

/**
 * Chuyến Vexere → chuyến TMS trong cùng ngày: cùng giờ, tuyến khớp tên (hoặc tên chiều về),
 * và chiều đi/về tương ứng. Trả { trip } khi khớp đúng một chuyến, hoặc { loi } với lý do.
 * trips: [{ id, route_id, direction, hhmm, status, departed_at }]; routes: [{ id, name, name_ve }]
 */
export function khopChuyen(vx, trips, routes) {
  const kt = khoa(vx.tuyen);
  if (!kt) return { loi: 'Không đọc được tên tuyến' };
  const ung = [];
  for (const r of routes) {
    const di = [r.name, r.name_ve].map(khoa).filter(Boolean);
    const dao = (r.name ?? '').split(/\s*-\s*/).reverse().join(' - ');
    const ve = [khoa(r.name_ve), khoa(dao)].filter(Boolean);
    if (di.includes(kt)) ung.push({ route_id: r.id, direction: 'di' });
    else if (ve.includes(kt)) ung.push({ route_id: r.id, direction: 've' });
  }
  if (!ung.length) return { loi: `Tuyến "${vx.tuyen}" không khớp tuyến nào trong TMS` };
  const hits = trips.filter((t) => t.hhmm === vx.gio && ung.some((u) => u.route_id === t.route_id && u.direction === t.direction));
  if (!hits.length) return { loi: `Không có chuyến ${vx.gio} ${vx.tuyen} trong TMS` };
  if (hits.length > 1) return { loi: `Có ${hits.length} chuyến ${vx.gio} ${vx.tuyen} trong TMS, không biết chọn chuyến nào` };
  return { trip: hits[0] };
}

/**
 * Dòng khách (từ bảng tab Hành khách) → vé cho sync_vexere_tickets.
 * rows: [{ ghe, ten, sdt, tien, tt }] (chữ gốc). soKhach: số đếm trên tab (ví dụ "Hành khách (8)"), để kiểm tra đủ dòng.
 * Trả { tickets, loi }. Nếu số dòng khác số đếm thì không trả vé nào (tránh hủy nhầm).
 */
export function veTuDong(rows, soKhach) {
  const loi = [];
  if (!Array.isArray(rows)) return { tickets: [], loi: ['Không đọc được bảng khách'] };
  if (Number.isFinite(soKhach) && rows.length !== soKhach) {
    return { tickets: [], loi: [`Đọc được ${rows.length}/${soKhach} khách, không đồng bộ để tránh hủy nhầm`] };
  }
  const tickets = [];
  for (const r of rows) {
    const ghe = kyHieuGhe(r.ghe);
    if (!ghe) { loi.push(`Ghế không hiểu: "${r.ghe ?? ''}"`); continue; }
    const tt = loaiVe(r.tt);
    if (!tt) { loi.push(`Ghế ${ghe}: trạng thái lạ "${r.tt ?? ''}"`); continue; }
    const v = { ghe, tt };
    const gia = tienSo(r.tien); if (gia) v.gia = gia;
    const sdt = dienThoai(r.sdt); if (sdt) v.sdt = sdt;
    const ten = String(r.ten ?? '').trim(); if (ten) v.ten = ten;
    tickets.push(v);
  }
  return { tickets, loi };
}

export const gioVn = (iso) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false });

/** Đối chiếu dữ liệu vé đã đọc với chuyến TMS trong ngày rồi đồng bộ (db: { select, rpc }). Tách riêng để kiểm thử. */
export async function syncVeDoc(db, doc, ngay) {
  const [routes, trips] = await Promise.all([
    db.select('routes', 'id, name, name_ve', { is_active: true }),
    db.select('trips', 'id, route_id, direction, depart_at, status, departed_at', { service_date: ngay }),
  ]);
  const tmsTrips = trips.map((t) => ({ ...t, hhmm: gioVn(t.depart_at) }));
  const out = { moi: 0, cap_nhat: 0, huy: 0, giu_nguyen: 0, bo_qua_xuat_ben: 0, khong_khop: [], loi: [] };
  for (const vx of doc.trips ?? []) {
    const hdr = parseTripHeader(vx.dau ?? '');
    if (!hdr) { out.loi.push(`${vx.gio}: không đọc được đầu chuyến trên Vexere`); continue; }
    if (hdr.ngay !== ngay) continue;                  // chuyến của ngày khác, bỏ qua
    if (vx.loi) { out.loi.push(`${hdr.gio} ${hdr.tuyen}: ${vx.loi}`); continue; }
    const khop = khopChuyen({ gio: hdr.gio, tuyen: hdr.tuyen }, tmsTrips, routes);
    if (!khop.trip) { out.khong_khop.push(`${hdr.gio} ${hdr.tuyen}: ${khop.loi}`); continue; }
    if (khop.trip.departed_at) { out.bo_qua_xuat_ben++; continue; }   // đã xuất bến: không đồng bộ vé nữa
    if (khop.trip.status !== 'mo') continue;
    if (!Number.isFinite(vx.so_khach)) { out.loi.push(`${hdr.gio} ${hdr.tuyen}: không đọc được số khách trên tab`); continue; }
    const ve = veTuDong(vx.rows, vx.so_khach);
    // Có dòng đọc lỗi thì không đồng bộ chuyến này, để không hủy nhầm vé thật
    if (ve.loi.length) { out.loi.push(`${hdr.gio} ${hdr.tuyen}: ${ve.loi.join('; ')} (chưa đồng bộ chuyến này)`); continue; }
    try {
      const res = await db.rpc('sync_vexere_tickets', { p_trip_id: khop.trip.id, p_tickets: ve.tickets });
      out.moi += res.moi ?? 0; out.cap_nhat += res.cap_nhat ?? 0; out.huy += res.huy ?? 0; out.giu_nguyen += res.giu_nguyen ?? 0;
      for (const x of res.loi ?? []) out.loi.push(`${hdr.gio} ${hdr.tuyen} ghế ${x.ghe ?? ''}: ${x.loi ?? ''}`);
    } catch (e) {
      out.loi.push(`${hdr.gio} ${hdr.tuyen}: ${String(e?.message ?? e).split(' [')[0]}`);   // lỗi một chuyến không dừng các chuyến khác
    }
  }
  return out;
}
