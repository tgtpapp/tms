// Hồ sơ năm của đội xe theo Bộ hồ sơ kế hoạch bảo dưỡng 2026:
// HS-01 quyết định · HS-02 kế hoạch tổng thể · HS-03 danh mục xe · HS-04 lịch bảo dưỡng + bảng chu kỳ ·
// BM-07 sổ theo dõi toàn đội · PL-02 kiểm soát hạn giấy tờ · PL-03 tổng hợp cuối năm.
// Số liệu lấy từ app (xe, phiếu sửa chữa / bảo dưỡng, km, giấy tờ). Phần cần người ký / điền để trống.
import { bossCol, head, signCol, type Page } from './profilePapers';
import { officialFrame, paginate } from './pdfMaker';
import { savePdf } from './dispatchPapers';
import { addMonths, loadMaint, planDates, type Maint, type MaintCfg } from './maintenance';
import { fetchAll, supabase } from './supabase';
import { bm02Html, bm03Html, bm04Html, bm05Html, bm06Html, dmy, esc, fill, formCtx, grid, n0, sec, type Bm04Line, type FormCtx, type PreCheck } from './maintForms';

const todayVN = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

// ------------------------------------------------------------------ dữ liệu
export interface Fleet { id: string; plate: string; type: string; seats: number | null; chassis: string | null; engine: string | null; year: number | null; country: string | null; odo_start: number | null; odo_date: string | null; is_active: boolean; retired_on: string | null }
export async function loadFleet(): Promise<Fleet[]> {
  const [v, t] = await Promise.all([
    supabase.from('vehicles').select('id, plate, vehicle_type_id, chassis_no, engine_no, country_of_origin, manufacture_year, odo_start, odo_date, is_active, retired_on').order('plate'),
    supabase.from('vehicle_types').select('id, name, reg_seats, reg_berths'),
  ]);
  if (v.error) throw new Error(v.error.message);
  if (t.error) throw new Error(t.error.message);
  const types = new Map(((t.data ?? []) as { id: string; name: string; reg_seats: number; reg_berths: number | null }[]).map((x) => [x.id, x]));
  return ((v.data ?? []) as { id: string; plate: string; vehicle_type_id: string; chassis_no: string | null; engine_no: string | null; country_of_origin: string | null;
    manufacture_year: number | null; odo_start: number | null; odo_date: string | null; is_active: boolean; retired_on: string | null }[]).map((x) => {
    const ty = types.get(x.vehicle_type_id);
    return { id: x.id, plate: x.plate, type: ty?.name ?? '', seats: ty ? (ty.reg_berths || ty.reg_seats) : null, chassis: x.chassis_no, engine: x.engine_no,
      year: x.manufacture_year, country: x.country_of_origin, odo_start: x.odo_start, odo_date: x.odo_date, is_active: x.is_active, retired_on: x.retired_on };
  });
}

export interface VehDoc { vehicle_id: string; doc_type: string; doc_no: string | null; expires_on: string | null }
export async function loadVehDocs(): Promise<VehDoc[]> {
  const types = ['kiem_dinh', 'bh_tnds', 'binh_chua_chay', 'bua_thoat_hiem'];
  const { data, error } = await supabase.from('documents').select('vehicle_id, doc_type, doc_no, expires_on').eq('is_current', true).in('doc_type', types).not('vehicle_id', 'is', null);
  if (error) throw new Error(error.message);
  return (data ?? []) as VehDoc[];
}

export interface YearOrder { id: string; code: string; vehicle_id: string; repaired_on: string; odo_km: number | null; workshop: string | null; kind: string; note: string | null; pre_check: PreCheck | null; items: (Bm04Line & { unit_price: number })[] }
type ItemRow = { order_id: string; seq: number; content: string; unit: string | null; qty: number; unit_price: number; assignee: string | null; done_on: string | null; old_part: string | null; result: string | null };

/** Phiếu sửa chữa trong khoảng ngày (có hạng mục). */
export async function loadOrders(from: string | null, to: string | null): Promise<YearOrder[]> {
  let q = supabase.from('repair_orders').select('id, code, vehicle_id, repaired_on, odo_km, workshop, kind, note, pre_check').order('repaired_on').order('code');
  if (from) q = q.gte('repaired_on', from);
  if (to) q = q.lte('repaired_on', to);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const list = (data ?? []) as Omit<YearOrder, 'items'>[];
  const items = new Map<string, YearOrder['items']>();
  for (let i = 0; i < list.length; i += 150) {
    const ids = list.slice(i, i + 150).map((o) => o.id);
    const rows = await fetchAll<ItemRow>(() => supabase.from('repair_items').select('order_id, seq, content, unit, qty, unit_price, assignee, done_on, old_part, result').in('order_id', ids).order('order_id').order('seq'));
    for (const r of rows) {
      const arr = items.get(r.order_id) ?? [];
      arr.push({ content: r.content, unit: r.unit, qty: Number(r.qty), unit_price: Number(r.unit_price), assignee: r.assignee, done_on: r.done_on, result: r.result, old_part: r.old_part });
      items.set(r.order_id, arr);
    }
  }
  return list.map((o) => ({ ...o, items: items.get(o.id) ?? [] }));
}

/** Lịch sử bảo dưỡng định kỳ (mọi năm) để xét trễ hạn. */
export async function loadBdHistory(): Promise<{ vehicle_id: string; repaired_on: string; odo_km: number | null }[]> {
  return fetchAll<{ vehicle_id: string; repaired_on: string; odo_km: number | null }>(() =>
    supabase.from('repair_orders').select('vehicle_id, repaired_on, odo_km').eq('kind', 'bao_duong').order('repaired_on').order('id'));
}

/** Km theo ngày của xe đến hết năm (để tính km trong năm và km cuối năm). */
export async function loadKm(year: number): Promise<{ vehicle_id: string; run_date: string; km: number }[]> {
  return fetchAll<{ vehicle_id: string; run_date: string; km: number }>(() =>
    supabase.from('vehicle_km').select('vehicle_id, run_date, km').lte('run_date', `${year}-12-31`).order('run_date').order('vehicle_id'));
}

// ------------------------------------------------------------------ tính toán
/** Trễ hạn: bảo dưỡng sau lần trước quá chu kỳ tháng, hoặc quá chu kỳ km (khi có số km cả hai lần). */
export function lateCases(hist: { vehicle_id: string; repaired_on: string; odo_km: number | null }[], c: MaintCfg, year: number) {
  const byVeh = new Map<string, typeof hist>();
  for (const h of hist) byVeh.set(h.vehicle_id, [...(byVeh.get(h.vehicle_id) ?? []), h]);
  const out: { vehicle_id: string; on: string; why: string }[] = [];
  for (const arr of byVeh.values()) {
    for (let i = 1; i < arr.length; i++) {
      const prev = arr[i - 1]!, cur = arr[i]!;
      if (!cur.repaired_on.startsWith(`${year}`)) continue;
      const why: string[] = [];
      if (cur.repaired_on > addMonths(prev.repaired_on, c.months)) why.push(`quá ${c.months} tháng từ lần trước`);
      if (prev.odo_km != null && cur.odo_km != null && cur.odo_km - prev.odo_km > c.km) why.push(`quá ${n0(c.km)} km từ lần trước`);
      if (why.length) out.push({ vehicle_id: cur.vehicle_id, on: cur.repaired_on, why: why.join('; ') });
    }
  }
  return out;
}

/** Km trong năm và km cuối năm (odo gốc + km chạy từ ngày đo odo đến hết năm). */
export function kmOf(v: Fleet, km: { vehicle_id: string; run_date: string; km: number }[], year: number) {
  let inYear = 0, toEnd = 0;
  const end = `${year}-12-31`, start = `${year}-01-01`;
  for (const r of km) {
    if (r.vehicle_id !== v.id) continue;
    if (r.run_date >= start && r.run_date <= end) inYear += Number(r.km);
    if (v.odo_date && r.run_date > v.odo_date && r.run_date <= end) toEnd += Number(r.km);
  }
  return { inYear, odoEnd: v.odo_start != null && v.odo_date ? v.odo_start + toEnd : null };
}

const sortPlate = (a: { plate: string }, b: { plate: string }) => a.plate.localeCompare(b.plate, 'vi');
const chunks = <T,>(xs: T[], n: number) => { const out: T[][] = []; for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n)); return out; };
const emptyRow = (n: number) => Array.from({ length: n }, () => '');
/** Bảng chia nhỏ theo số dòng, lặp tiêu đề, để phân trang tự động. */
const tables = (cols: string[], rows: string[][], widths: string[] = [], n = 14) =>
  (rows.length ? chunks(rows, n) : [[emptyRow(cols.length)]]).map((r) => grid(cols, r, widths));
const hdr = (ctx: FormCtx, code: string, title: string, sub = '') =>
  `${head(ctx.co)}<div style="text-align:right;font-size:11pt;margin-top:4px">Mẫu ${esc(code)}</div><h2 style="text-align:center;margin:4px 0 2px;font-size:14pt">${esc(title)}</h2>${sub ? `<p style="text-align:center;margin:0 0 6px;font-size:12pt"><i>${sub}</i></p>` : ''}`;
const pages = (blocks: string[], land = false): Page[] => paginate(blocks, land, true).map((html) => ({ html, land }));
const pg = (html: string, land = false): Page => ({ html, land });

// ------------------------------------------------------------------ HS-01 · HS-02 · căn cứ · bìa · mục lục
export function canCuBlocks(ctx: FormCtx, year: number): string[] {
  const rows = [
    ['Luật Đường bộ số 35/2024/QH15 ngày 27 tháng 06 năm 2024.'],
    ['Luật Trật tự, an toàn giao thông đường bộ số 36/2024/QH15 ngày 27 tháng 06 năm 2024.'],
    ['Thông tư số 36/2024/TT-BGTVT ngày 15 tháng 11 năm 2024; khi sử dụng cần đối chiếu nội dung đã được sửa đổi, bổ sung, hợp nhất đến thời điểm áp dụng. Điều 4 khoản 2 quy định nghĩa vụ xây dựng, thực hiện kế hoạch bảo dưỡng, sửa chữa và lập/cập nhật hồ sơ lý lịch phương tiện theo Phụ lục I.'],
    ['Văn bản hợp nhất số 29/2026/VBHN-BXD về Thông tư quản lý hoạt động vận tải bằng xe ô tô, phản ánh các sửa đổi, bổ sung đến năm 2026 (trong đó có Thông tư số 72/2025/TT-BXD và Thông tư số 24/2026/TT-BXD). Đơn vị cần kiểm tra văn bản gốc và tình trạng hiệu lực tại ngày ký ban hành hồ sơ.'],
    ['Thông tư số 53/2014/TT-BGTVT ngày 20 tháng 10 năm 2014. Điều 4 (nguyên tắc, yêu cầu nhà sản xuất và đặc thù khai thác); Điều 5 (bảo dưỡng thường xuyên); Điều 6 (bảo dưỡng định kỳ, kiểm tra/nghiệm thu và bảo hành); Điều 8 (kiểm tra trước/sau và ghi sổ); Điều 9 (sửa chữa và chạy thử); Điều 10 (trách nhiệm đơn vị, chủ xe, lái xe); Phụ lục I (nội dung kiểm tra/bảo dưỡng thường xuyên); Phụ lục II (chu kỳ định kỳ).'],
  ];
  const links = [
    'Thông tư số 36/2024/TT-BGTVT – bản gốc: https://vbpl.vn/FileData/TW/Lists/vbpq/Attachments/173086/VanBanGoc_Thong%20tu%20so%2036.2024.TT-BGTVT.pdf',
    'Văn bản hợp nhất 29/2026/VBHN-BXD: https://datafiles.chinhphu.vn/cpp/files/vbpq/2026/6/29-2026-vbhn-bxd.pdf',
    'Thông tư số 53/2014/TT-BGTVT – Công báo Chính phủ: https://congbao.chinhphu.vn/tai-ve-van-ban-so-53-2014-tt-bgtvt-14525-9583?format=pdf',
  ];
  return [
    hdr(ctx, 'CĂN CỨ', 'CĂN CỨ PHÁP LÝ VÀ NGUỒN TRA CỨU', `Kế hoạch năm ${year}`),
    `<div style="font-size:12pt;line-height:1.45"><p style="margin:4px 0;color:#9a3412"><b>Cần xác minh:</b> các căn cứ và liên kết dưới đây chưa được đối chiếu với văn bản gốc và tình trạng hiệu lực hiện hành. Trước khi ban hành, đối chiếu từng điều khoản.</p>${rows.map((r, i) => `<p style="margin:4px 0">${i + 1}. ${esc(r[0])}</p>`).join('')}
     <p style="margin:6px 0 2px"><b>Nguồn tra cứu trực tuyến:</b></p>${links.map((l) => `<p style="margin:2px 0;font-size:11pt;word-break:break-all">• ${esc(l)}</p>`).join('')}
     <p style="margin:8px 0;font-size:12pt"><b>Ghi chú:</b> Bộ hồ sơ này là mẫu tham khảo để doanh nghiệp hoàn thiện theo thực tế đội xe. Đây không phải biểu mẫu ban hành kèm theo văn bản quy phạm pháp luật (ngoại trừ cấu trúc/thông tin tối thiểu của Hồ sơ lý lịch phương tiện được tham chiếu Phụ lục I Thông tư số 36/2024/TT-BGTVT). Trước khi ký, cần điền thông tin doanh nghiệp, danh sách xe, chu kỳ từng dòng xe theo hướng dẫn nhà sản xuất và quy trình nội bộ; rà soát văn bản pháp luật đang có hiệu lực tại ngày ký.</p></div>`,
  ];
}

export function coverHtml(ctx: FormCtx, year: number): string {
  return `<div style="text-align:center;font-size:14pt;line-height:1.6;padding-top:40px">
    <p style="margin:0"><b class="quoc-hieu">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b><br><b>Độc lập - Tự do - Hạnh phúc</b></p>
    <p style="margin:6px 0 40px">________________________</p>
    <p style="margin:0;font-size:16pt"><b>BỘ HỒ SƠ</b></p>
    <p style="margin:8px 0 0;font-size:14pt"><b>KẾ HOẠCH BẢO DƯỠNG KỸ THUẬT</b></p>
    <p style="margin:0;font-size:14pt"><b>VÀ SỬA CHỮA PHƯƠNG TIỆN</b></p>
    <p style="margin:8px 0 0;font-size:14pt">XE Ô TÔ KINH DOANH VẬN TẢI HÀNH KHÁCH THEO TUYẾN CỐ ĐỊNH</p>
    <p style="margin:16px 0 0;font-size:14pt"><b>NĂM KẾ HOẠCH: ${year}</b></p>
    <p style="margin:6px 0 40px">Loại phương tiện: Ô tô chở người từ 16 đến 45 chỗ · Quy mô đội xe: dưới 20 xe</p>
    <p style="margin:0"><b>ĐƠN VỊ KINH DOANH VẬN TẢI:</b> ${esc(ctx.co.name)}</p>
    <p style="margin:4px 0">Địa chỉ trụ sở: ${esc(ctx.co.address)}</p>
    <p style="margin:40px 0 0"><i>....................., năm ${year}</i></p></div>`;
}

export function mucLucHtml(ctx: FormCtx, year: number): string {
  const rows = [
    ['HS-01', 'Quyết định ban hành kế hoạch bảo dưỡng, sửa chữa năm ' + year + ' (lập tại mục Văn bản)'],
    ['HS-02', 'Kế hoạch tổng thể và quy trình tổ chức thực hiện (lập tại mục Văn bản)'],
    ['HS-03', 'Danh mục phương tiện và thông số quản lý'],
    ['HS-04', 'Lịch bảo dưỡng định kỳ năm ' + year + ' (theo tháng và bảng kiểm soát chu kỳ từng xe)'],
    ['BM-02', 'Phiếu kiểm tra tình trạng xe trước bảo dưỡng'],
    ['BM-03', 'Phiếu yêu cầu / đề nghị sửa chữa'],
    ['BM-04', 'Phiếu giao việc và theo dõi bảo dưỡng, sửa chữa'],
    ['BM-05', 'Biên bản kiểm tra, nghiệm thu sau bảo dưỡng / sửa chữa'],
    ['BM-06', 'Biên bản bàn giao xe sau bảo dưỡng / sửa chữa'],
    ['BM-07', 'Sổ theo dõi bảo dưỡng, sửa chữa toàn đội xe'],
    ['PL-01', 'Hồ sơ lý lịch phương tiện (lưu trong Lý lịch phương tiện của từng xe)'],
    ['PL-02', 'Bảng kiểm soát hạn đăng kiểm, bảo hiểm và thiết bị an toàn'],
    ['PL-03', 'Bảng tổng hợp theo dõi thực hiện kế hoạch và đánh giá cuối năm'],
  ];
  return `${hdr(ctx, 'MỤC LỤC', 'HỒ SƠ QUẢN LÝ BẢO DƯỠNG – SỬA CHỮA PHƯƠNG TIỆN', `Năm ${year} · ${esc(ctx.co.name)}`)}${grid(['Mã', 'Tên tài liệu / biểu mẫu'], rows, ['12%', '88%'])}`;
}

// ------------------------------------------------------------------ HS-03 · HS-04
export function hs03Blocks(ctx: FormCtx, year: number, fleet: Fleet[]): string[] {
  const rows = fleet.filter((v) => v.is_active && !v.retired_on).sort(sortPlate).map((v, i) => [
    String(i + 1), `<b>${esc(v.plate)}</b>`, esc(v.type), v.year ? String(v.year) : '', v.seats ? String(v.seats) : '',
    v.odo_start != null ? n0(v.odo_start) : '', '', '']);
  return [hdr(ctx, 'HS-03', 'DANH MỤC PHƯƠNG TIỆN THUỘC KẾ HOẠCH', `Đơn vị: ${esc(ctx.co.name)} · Năm: ${year}`),
    ...tables(['STT', 'Biển số', 'Nhãn hiệu / model', 'Năm SX', 'Số chỗ', 'Số km đầu kỳ', 'Ngày hết hạn kiểm định', 'Ghi chú'], rows, ['5%', '11%', '20%', '8%', '8%', '12%', '20%', '16%'], 18),
    `<p style="font-size:11pt">Ghi chú: Đính kèm bản sao đăng ký xe, giấy chứng nhận kiểm định, sổ tay hướng dẫn bảo dưỡng của nhà sản xuất và các tài liệu kỹ thuật liên quan.</p>`];
}

export interface Hs04Input { list: Maint[]; cfg: MaintCfg; plate: (id: string) => string; year: number }
export function hs04Blocks(ctx: FormCtx, d: Hs04Input): string[] {
  const { list, cfg, plate, year } = d;
  const plan: { on: string; km: number | null; plate: string }[] = [];
  for (const m of list) {
    if (!m.dueOn) continue;
    planDates(m, cfg, year).forEach((on, k) => plan.push({ on: on.split('/').reverse().join('-'), km: m.dueOdo != null ? m.dueOdo + k * cfg.km : null, plate: plate(m.row.vehicle_id) }));
  }
  plan.sort((a, b) => a.on.localeCompare(b.on) || a.plate.localeCompare(b.plate, 'vi'));
  const monthRows = plan.map((p) => [`${p.on.slice(5, 7)}/${year}`, `<b>${esc(p.plate)}</b>`, p.km != null ? n0(p.km) : '—', dmy(p.on), 'Bảo dưỡng định kỳ', '', '']);
  const cycleRows = [...list].sort((a, b) => plate(a.row.vehicle_id).localeCompare(plate(b.row.vehicle_id), 'vi')).map((m) => [
    `<b>${esc(plate(m.row.vehicle_id))}</b>`,
    m.row.last_odo != null && m.row.km_since != null ? n0(m.row.last_odo + Number(m.row.km_since)) : '—',
    dmy(m.row.last_on), m.row.last_odo != null ? n0(m.row.last_odo) : '—',
    m.dueOdo != null ? n0(m.dueOdo) : `theo chu kỳ ${cfg.km} km`,
    m.dueOn ? dmy(m.dueOn) : 'Bảo dưỡng ngay để lấy mốc',
    m.kmLeft != null && m.daysLeft != null ? `${n0(m.kmLeft)} km / ${m.daysLeft} ngày` : '—',
    m.state === 'qua_han' ? '<b>Quá hạn</b>' : m.state === 'sap_den' ? 'Sắp đến hạn' : m.state === 'chua_co' ? 'Chưa có mốc' : 'Còn hạn']);
  return [hdr(ctx, 'HS-04', `LỊCH BẢO DƯỠNG ĐỊNH KỲ NĂM ${year}`, `Chu kỳ kiểm soát: mỗi ${n0(cfg.km)} km hoặc ${cfg.months} tháng, cái nào đến trước.`),
    `<p style="font-size:11pt;margin:2px 0 6px">Lịch dưới đây là lịch dự kiến theo tháng. Ngày/km thực tế phải xác định riêng cho từng xe; lịch tháng không thay thế điều kiện đến trước về số km hoặc thời gian. Xe đến hạn giữa tháng phải được đưa vào bảo dưỡng ngay, không chờ đến cuối tháng.</p>`,
    sec('A. Lịch dự kiến theo tháng'),
    ...tables(['Tháng', 'Xe', 'Km dự kiến đến hạn', 'Ngày dự kiến', 'Cấp / nội dung', 'Cơ sở thực hiện', 'Kết quả / ghi chú'], monthRows, ['9%', '11%', '14%', '12%', '18%', '18%', '18%'], 16),
    sec('B. Bảng kiểm soát chu kỳ cho từng xe'),
    `<p style="font-size:11pt;margin:0 0 4px"><i>Hạn kế tiếp = mốc sớm hơn giữa (i) số km tại lần bảo dưỡng gần nhất + chu kỳ km và (ii) ngày bảo dưỡng gần nhất + chu kỳ tháng. Cần đối chiếu thêm hướng dẫn của nhà sản xuất và điều kiện khai thác.</i></p>`,
    ...tables(['Biển số', 'Km hiện tại (ước tính)', 'Ngày BD gần nhất', 'Km tại lần BD', 'Hạn kế tiếp theo km', 'Hạn kế tiếp theo thời gian', 'Còn lại (km / ngày)', 'Tình trạng'], cycleRows, ['10%', '13%', '11%', '10%', '13%', '14%', '15%', '14%'], 14),
  ];
}

// ------------------------------------------------------------------ BM-07 · PL-02 · PL-03
export function bm07Blocks(ctx: FormCtx, year: number, orders: YearOrder[], plate: (id: string) => string): string[] {
  const rows = orders.map((o, i) => {
    const cost = o.items.reduce((a, x) => a + x.qty * x.unit_price, 0);
    return [String(i + 1), dmy(o.repaired_on), `<b>${esc(plate(o.vehicle_id))}</b>`, o.odo_km != null ? n0(o.odo_km) : '',
      o.kind === 'bao_duong' ? 'Định kỳ' : o.kind === 'thay_the' ? 'Thay thế phụ tùng' : 'Sửa chữa đột xuất',
      esc(o.items.map((x) => x.content).join('; ')), esc(o.workshop ?? ''), n0(cost), esc(o.code)];
  });
  const total = orders.reduce((a, o) => a + o.items.reduce((s, x) => s + x.qty * x.unit_price, 0), 0);
  return [hdr(ctx, 'BM-07', 'SỔ THEO DÕI BẢO DƯỠNG, SỬA CHỮA TOÀN ĐỘI XE', `Đơn vị: ${esc(ctx.co.name)} · Năm: ${year}`),
    ...tables(['STT', 'Ngày', 'Biển số', 'Km', 'Loại việc', 'Nội dung / hạng mục', 'Cơ sở thực hiện', 'Chi phí (đ)', 'Số phiếu'], rows, ['4%', '8%', '9%', '8%', '10%', '29%', '12%', '10%', '10%'], 14),
    `<p style="font-size:12pt"><b>Tổng chi phí ${year}: ${n0(total)} đ</b> · ${orders.length} lượt</p>`,
    `<p style="font-size:11pt"><i>Định kỳ cuối tháng đối chiếu sổ này với hồ sơ lý lịch từng xe, phiếu công việc, hóa đơn và chứng từ liên quan.</i></p>`,
    `<p style="font-size:12pt">Người cập nhật: ${fill('', 180)} &nbsp; Người kiểm soát: ${fill('', 180)}</p>`];
}

export interface Pl02Row { plate: string; kd: string; bh: string; bcc: string; bua: string }
export function pl02Blocks(ctx: FormCtx, year: number, fleet: Fleet[], docs: VehDoc[]): string[] {
  const now = todayVN();
  const exp = (iso: string | null | undefined) => {
    if (!iso) return 'Chưa có';
    const left = days(now, iso);
    return left < 0 ? `${dmy(iso)} <b>(hết hạn)</b>` : left <= 30 ? `${dmy(iso)} (còn ${left} ngày)` : dmy(iso);
  };
  const of = (id: string, t: string) => docs.filter((d) => d.vehicle_id === id && d.doc_type === t).sort((a, b) => (b.expires_on ?? '').localeCompare(a.expires_on ?? ''))[0];
  const rows = fleet.filter((v) => v.is_active && !v.retired_on).sort(sortPlate).map((v, i) => {
    // Mặc định: xe chưa có bản ghi trong app thì ghi "Có (mặc định)"; việc đối chiếu với xe thực tế làm riêng.
    const bua = of(v.id, 'bua_thoat_hiem'), bcc = of(v.id, 'binh_chua_chay');
    return [String(i + 1), `<b>${esc(v.plate)}</b>`, exp(of(v.id, 'kiem_dinh')?.expires_on), exp(of(v.id, 'bh_tnds')?.expires_on),
      bcc ? exp(bcc.expires_on) : `Có <i>(mặc định)</i>`, bua ? 'Có' : `Có <i>(mặc định)</i>`, '', ''];
  });
  return [hdr(ctx, 'PL-02', 'BẢNG KIỂM SOÁT HẠN ĐĂNG KIỂM, BẢO HIỂM VÀ THIẾT BỊ AN TOÀN', `Năm ${year} · cập nhật đến ${dmy(now)}`),
    ...tables(['STT', 'Biển số', 'Hạn kiểm định', 'Hạn bảo hiểm TNDS', 'Bình chữa cháy / hạn', 'Búa thoát hiểm', 'Thiết bị bắt buộc khác', 'Người theo dõi'], rows, ['5%', '11%', '17%', '16%', '17%', '10%', '12%', '12%'], 18),
    `<p style="font-size:11pt"><i>Bảng này là công cụ quản trị nội bộ, không thay thế giấy chứng nhận kiểm định, bảo hiểm hoặc nghĩa vụ trang bị theo quy định áp dụng cho từng xe. Dữ liệu lấy từ mục Giấy tờ xe của app (bản hiện hành). Ô ghi \"(mặc định)\" là xe chưa có bản ghi bình chữa cháy / búa thoát hiểm trong app, nên mặc định ghi là có.</i></p>`];
}

export interface Pl03Row { vehicle_id: string; plate: string; planned: number; done: number; repairs: number; late: number; kmYear: number; odoEnd: number | null; stopped: boolean }
export function pl03Blocks(ctx: FormCtx, year: number, rows: Pl03Row[], lates: { plate: string; on: string; why: string }[]): string[] {
  const grade = (r: Pl03Row) => {
    const parts: string[] = [];
    if (r.late > 0) parts.push(`trễ hạn ${r.late} lượt`);
    if (r.done < r.planned) parts.push(`thiếu ${r.planned - r.done} lượt`);
    if (r.stopped) parts.push('có dừng khai thác');
    return parts.length ? parts.join('; ') : 'Đạt kế hoạch';
  };
  const tot = {
    planned: rows.reduce((a, r) => a + r.planned, 0), done: rows.reduce((a, r) => a + r.done, 0), repairs: rows.reduce((a, r) => a + r.repairs, 0),
    stopped: rows.filter((r) => r.stopped).length,
  };
  const lines = rows.map((r, i) => [String(i + 1), `<b>${esc(r.plate)}</b>`, String(r.planned), String(r.done), String(r.repairs), String(r.late),
    r.odoEnd != null ? n0(r.odoEnd) : '—', esc(grade(r))]);
  const cases = lates.length ? lates.map((l) => `${esc(l.plate)} ngày ${dmy(l.on)}: ${esc(l.why)}`).join('; ') : 'Không có';
  return [hdr(ctx, 'PL-03', `BẢNG TỔNG HỢP THEO DÕI THỰC HIỆN KẾ HOẠCH NĂM ${year}`),
    ...tables(['STT', 'Biển số', 'Số lần BD kế hoạch', 'Số lần đã làm', 'Số lần sửa chữa', 'Lần trễ hạn', 'Km cuối năm', 'Đánh giá'], lines, ['5%', '11%', '12%', '11%', '12%', '10%', '14%', '25%'], 18),
    `<p style="font-size:11pt"><i>Số lần BD kế hoạch = lấy mốc dày hơn giữa chu kỳ tháng (12 / chu kỳ tháng) và chu kỳ km (km chạy trong năm / chu kỳ km). Đánh giá tự động từ số liệu app; cần kiểm tra lại trước khi ký.</i></p>`,
    sec('BÁO CÁO ĐÁNH GIÁ CUỐI NĂM'),
    `<div style="font-size:12pt;line-height:1.5">
      <p style="margin:3px 0">1. Tổng số phương tiện thuộc diện quản lý: <b>${rows.length}</b> xe.</p>
      <p style="margin:3px 0">2. Số lượt bảo dưỡng định kỳ theo kế hoạch: <b>${tot.planned}</b> lượt; đã thực hiện: <b>${tot.done}</b> lượt.</p>
      <p style="margin:3px 0">3. Số lượt sửa chữa phát sinh: <b>${tot.repairs}</b> lượt; số xe phải dừng khai thác: <b>${tot.stopped}</b> xe.</p>
      <p style="margin:3px 0">4. Các trường hợp trễ hạn và nguyên nhân: ${cases}. Nguyên nhân: ${fill('', 300)}</p>
      <p style="margin:3px 0">5. Đề xuất điều chỉnh kế hoạch, chu kỳ hoặc ngân sách năm sau: ${fill('', 300)}</p></div>`,
    `<table style="width:100%;border-collapse:collapse;margin-top:12px"><tr>${signCol('NGƯỜI TỔNG HỢP PHỤ TRÁCH PHƯƠNG TIỆN', '(Ký, ghi rõ họ tên)', '', '', null, 50)}${bossCol(ctx.b, 'GIÁM ĐỐC', 50)}</tr></table>`];
}

// ------------------------------------------------------------------ bộ hồ sơ năm
export interface YearData { fleet: Fleet[]; maint: { cfg: MaintCfg; list: Maint[] }; orders: YearOrder[]; docs: VehDoc[]; pl03: Pl03Row[]; lates: { plate: string; on: string; why: string }[] }

/** Dữ liệu cho mọi báo cáo năm (một lần tải). */
export async function loadYear(year: number): Promise<YearData> {
  const [fleet, maint, orders, docs, hist, km] = await Promise.all([
    loadFleet(), loadMaint(), loadOrders(`${year}-01-01`, `${year}-12-31`), loadVehDocs(), loadBdHistory(), loadKm(year),
  ]);
  const cfg = maint.cfg;
  const plate = (id: string) => fleet.find((v) => v.id === id)?.plate ?? '?';
  const lateList = lateCases(hist, maint.cfg, year);
  const lates = lateList.map((l) => ({ plate: plate(l.vehicle_id), on: l.on, why: l.why }));
  const pl03: Pl03Row[] = fleet.filter((v) => v.is_active && !v.retired_on).sort(sortPlate).map((v) => {
    const mine = orders.filter((o) => o.vehicle_id === v.id);
    const k = kmOf(v, km, year);
    const planned = Math.max(Math.floor(12 / Math.max(1, cfg.months)), Math.floor(k.inYear / Math.max(1, cfg.km)));
    return { vehicle_id: v.id, plate: v.plate, planned, done: mine.filter((o) => o.kind === 'bao_duong').length,
      repairs: mine.filter((o) => o.kind !== 'bao_duong').length, late: lateList.filter((l) => l.vehicle_id === v.id).length,
      kmYear: k.inYear, odoEnd: k.odoEnd, stopped: mine.some((o) => o.pre_check?.conclusion === 'tam_dung') };
  });
  return { fleet, maint: { cfg: maint.cfg, list: maint.list }, orders, docs, pl03, lates };
}

/** Các trang của bộ hồ sơ năm (theo thứ tự mục lục). Có thể in lẻ từng mẫu. */
export async function yearPages(tenantId: string, me: { id: string | null; name: string }, year: number, data: YearData, only?: string): Promise<Page[]> {
  const ctx = await formCtx(tenantId, me);
  const plate = (id: string) => data.fleet.find((v) => v.id === id)?.plate ?? '?';
  const want = (k: string) => !only || only === k;
  const out: Page[] = [];
  if (!only) {
    out.push(pg(officialFrame(coverHtml(ctx, year)), false));
    out.push(...pages([mucLucHtml(ctx, year)], false));
  }
  if (want('hs03')) out.push(...pages(hs03Blocks(ctx, year, data.fleet), true));
  if (want('hs04')) out.push(...pages(hs04Blocks(ctx, { list: data.maint.list, cfg: data.maint.cfg, plate, year }), true));
  if (!only) {
    out.push(pg(bm02Html(ctx, { date: '', plate: '', brand: '', vin: '', odo: '', pre: null })));
    out.push(pg(bm03Html(ctx, { code: '', date: '', plate: '', brand: '', odo: '', req: null })));
    out.push(pg(bm04Html(ctx, { code: '', date: '', plate: '', odo: '', workshop: '', lines: [] })));
    out.push(pg(bm05Html(ctx, { code: '', plate: '', odo: '', workshop: '', date: '', acc: null })));
    out.push(pg(bm06Html(ctx, { code: '', plate: '', brand: '', odo: '', handover_on: null, warranty_months: null, warranty_km: null, acc: null })));
  }
  if (want('bm07')) out.push(...pages(bm07Blocks(ctx, year, data.orders, plate), true));
  if (want('pl02')) out.push(...pages(pl02Blocks(ctx, year, data.fleet, data.docs), true));
  if (want('pl03')) out.push(...pages(pl03Blocks(ctx, year, data.pl03, data.lates), true));
  if (!only) out.push(...pages(canCuBlocks(ctx, year), false));
  return out;
}

export async function saveYearPdf(pagesList: Page[], year: number, label = 'Bộ hồ sơ bảo dưỡng – sửa chữa'): Promise<void> {
  await savePdf([String(year), '06. Sửa chữa - Nhiên liệu', 'Kế hoạch bảo dưỡng'], `${label} năm ${year}`, `ho-so-bao-duong-${year}.pdf`,
    pagesList.map((p) => ({ html: p.html, land: p.land })), 'Lưu từ Sửa chữa › Hồ sơ năm', `hs:${year}`);
}

