// Biểu mẫu bảo dưỡng – sửa chữa phương tiện (BM-01 … BM-06) theo Bộ hồ sơ kế hoạch bảo dưỡng 2026.
// Mỗi biểu mẫu là một trang A4 dạng HTML để in hoặc lưu PDF. Ô không có số liệu thực tế thì để trống:
// không điền sẵn biển số, km, ngày, kết quả hay chữ ký.
import { boss, company, head, signCol, type Boss, type Company } from './profilePapers';

export interface FormCtx { co: Company; b: Boss }
export async function formCtx(tenantId: string, me: { id: string | null; name: string }): Promise<FormCtx> {
  const [co, { b }] = await Promise.all([company(), boss(tenantId, me)]);
  return { co, b };
}

// ------------------------------------------------------------------ dữ liệu lưu trên phiếu sửa chữa / BM-01
/** Trạng thái một dòng kiểm tra: dat = Đạt, khong_dat = Không đạt, null = chưa kiểm tra. */
export interface CheckItem { no: number; state: 'dat' | 'khong_dat' | null; note: string }
/** BM-02 – phiếu kiểm tra tình trạng xe trước bảo dưỡng (lưu trong repair_orders.pre_check). */
export interface PreCheck { reasons: string[]; reason_other: string; items: CheckItem[]; reported: string; conclusion: string }
export interface ReqLine { part: string; fault: string; priority: string; proposal: string }
/** BM-03 – phiếu yêu cầu / đề nghị sửa chữa (lưu trong repair_orders.request). */
export interface Req { no: string; found_by: string; dept: string; description: string; lines: ReqLine[]; recommend: string; estimate: string; basis: string; approval: string;
  /** BM-04: công việc phát sinh ngoài yêu cầu ban đầu và kết quả phê duyệt bổ sung */
  extra_work?: string; extra_approval?: string }
/** BM-05 + BM-06 – nghiệm thu và bàn giao (lưu trong repair_orders.acceptance). */
export interface Acc { on: string; place: string; items: CheckItem[]; conclusion: string; extra: string; docs: string[];
  done_scope: string; condition: string; condition_note: string; parts: string; handover_docs: string[] }

export const BM01_ITEMS = [
  'Ngoại quan, biển số, kính, gương, cần gạt nước, cửa và lối thoát hiểm',
  'Lốp, áp suất, độ mòn, nứt/phồng; bánh dự phòng và dụng cụ thay lốp',
  'Dầu động cơ, nước làm mát, dầu phanh/ly hợp, nước rửa kính; không rò rỉ',
  'Phanh chính, phanh đỗ, đèn phanh; không có cảnh báo bất thường',
  'Hệ thống lái, còi, đèn chiếu sáng, đèn tín hiệu, đèn cảnh báo',
  'Ắc quy, dây điện, dây cu-roa, các đường ống và liên kết',
  'Động cơ khởi động, tiếng ồn/rung bất thường, khí thải bất thường',
  'Dây đai an toàn, ghế, tay vịn, cửa lên xuống, búa phá kính/thoát hiểm',
  'Bình chữa cháy còn hạn, niêm phong/áp suất theo hướng dẫn; dụng cụ y tế và trang bị theo quy định',
  'Thiết bị giám sát hành trình/camera và thiết bị khác (nếu thuộc diện trang bị) hoạt động',
  'Sàn, khoang hành khách, khoang hành lý; không có vật cản nguy hiểm',
  'Giấy tờ xe và giấy tờ cần thiết còn hiệu lực',
];
export const BM02_SYSTEMS = [
  'Động cơ, dầu bôi trơn, lọc, làm mát',
  'Hộp số, ly hợp, truyền lực, cầu',
  'Phanh chính, phanh đỗ, khí nén/ABS (nếu có)',
  'Hệ thống lái, treo, rotuyn, giảm xóc',
  'Lốp, vành, bu lông bánh xe',
  'Điện, ắc quy, máy phát, khởi động, đèn/còi',
  'Điều hòa, thông gió, sưởi (nếu có)',
  'Thân vỏ, khung gầm, cửa, ghế, dây đai',
  'Thiết bị an toàn, thoát hiểm, PCCC',
  'Khác / thiết bị chuyên dùng',
];
export const BM02_REASONS: Record<string, string> = { km: 'Đến hạn km', thoi_gian: 'Đến hạn thời gian', bat_thuong: 'Bất thường', khac: 'Khác' };
export const BM02_CONCLUSION: Record<string, string> = { bao_duong: 'Bảo dưỡng theo định kỳ', sua_chua: 'Sửa chữa', tam_dung: 'Tạm dừng khai thác / chờ phụ tùng' };
export const BM03_RECOMMEND: Record<string, string> = { dung_xe: 'Dừng xe ngay', truoc_chuyen: 'Sửa trước chuyến tiếp theo', theo_doi: 'Theo dõi / đặt lịch' };
export const BM03_PRIORITY = ['Nghiêm trọng', 'Cao', 'Trung bình', 'Thấp'];
export const BM03_APPROVAL: Record<string, string> = { dong_y: 'Đồng ý', khong_dong_y: 'Không đồng ý', bao_gia: 'Yêu cầu báo giá / bổ sung' };
export const BM05_ITEMS = [
  'Đối chiếu khối lượng công việc theo phiếu giao việc',
  'Kiểm tra rò rỉ dầu, nhiên liệu, nước làm mát, khí nén',
  'Kiểm tra phanh, lái, treo và bánh xe',
  'Kiểm tra động cơ, truyền lực, tiếng ồn/rung',
  'Kiểm tra điện, đèn, còi, thiết bị cảnh báo',
  'Kiểm tra cửa, ghế, dây đai, lối thoát hiểm, thiết bị an toàn',
  'Chạy thử/vận hành thử (khi phù hợp và an toàn)',
  'Kiểm tra khác theo yêu cầu nhà sản xuất',
];
export const BM05_CONCLUSION: Record<string, string> = { dat: 'Nghiệm thu đạt – cho phép bàn giao', chua_dat: 'Chưa đạt – yêu cầu khắc phục, chưa đưa vào khai thác' };
export const BM05_DOCS = ['Phiếu công việc', 'Danh mục phụ tùng', 'Hóa đơn/chứng từ', 'Tài liệu khác'];
export const BM06_CONDITION: Record<string, string> = { binh_thuong: 'Bình thường', luu_y: 'Có lưu ý sau sửa chữa' };
export const BM06_DOCS = ['Phiếu sửa chữa/bảo dưỡng', 'Biên bản nghiệm thu', 'Hóa đơn', 'Khác'];

// ------------------------------------------------------------------ phần in chung
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
export const box = (on: boolean) => (on ? '☑' : '☐');
export const dmy = (iso: string | null | undefined) => (iso ? iso.split('-').reverse().join('/') : '');
export const n0 = (n: number) => Math.round(n).toLocaleString('vi-VN');
const TH = 'border:1px solid #333;padding:4px 5px;font-size:12px;text-align:center;background:#e2e8f0;font-weight:bold';
const TD = 'border:1px solid #333;padding:4px 5px;font-size:12px;vertical-align:top';
/** Ô điền: có giá trị thì in ra, không có thì để đường kẻ trống. */
export const fill = (v: string | number | null | undefined, min = 140) =>
  v != null && String(v).trim() !== '' ? `<b style="border-bottom:1px dotted #555;padding:0 3px">${esc(v)}</b>`
    : `<span style="display:inline-block;min-width:${min}px;border-bottom:1px dotted #555">&nbsp;</span>`;
export const grid = (cols: string[], rows: string[][], widths: string[] = []) =>
  `<table style="width:100%;border-collapse:collapse;margin:4px 0 8px"><tr>${cols.map((h, i) => `<th style="${TH}${widths[i] ? `;width:${widths[i]}` : ''}">${h}</th>`).join('')}</tr>${
    rows.map((r) => `<tr>${r.map((c) => `<td style="${TD}">${c}</td>`).join('')}</tr>`).join('')}</table>`;
export const sec = (t: string) => `<div style="font-weight:bold;font-size:13px;margin:8px 0 3px">${t}</div>`;
export const sheet = (ctx: FormCtx, code: string, title: string, sub: string, body: string) =>
  `<div style="font-size:13px;line-height:1.45">${head(ctx.co)}<div style="text-align:right;font-size:11px;margin-top:4px">Mẫu ${esc(code)}</div>
   <h2 style="text-align:center;margin:4px 0 2px;font-size:17px">${esc(title)}</h2>${sub ? `<p style="text-align:center;margin:0 0 8px;font-size:12px"><i>${sub}</i></p>` : '<div style="height:8px"></div>'}${body}</div>`;
export const signRow = (cols: [string, string][]) =>
  `<table style="width:100%;border-collapse:collapse;margin-top:14px"><tr>${cols.map(([t, h]) => signCol(t, h, '', '', null, Math.round(100 / cols.length))).join('')}</tr></table>`;
const check = (on: boolean, label: string) => `<span style="margin-right:14px">${box(on)} ${esc(label)}</span>`;
const itemRows = (items: CheckItem[], labels: string[]) => labels.map((label, i) => {
  const it = items.find((x) => x.no === i + 1);
  return [String(i + 1), esc(label), box(it?.state === 'dat'), box(it?.state === 'khong_dat'), esc(it?.note ?? '')];
});

// ------------------------------------------------------------------ BM-01
export interface Bm01Data { day: string; plate: string; driver: string; route: string; odo: string; items: CheckItem[]; conclusion: string; note: string }
export function bm01Html(ctx: FormCtx, d: Bm01Data): string {
  const body = `
    <p style="margin:4px 0">Ngày: ${fill(dmy(d.day), 90)} &nbsp; Biển số: ${fill(d.plate, 120)} &nbsp; Lái xe: ${fill(d.driver, 160)}</p>
    <p style="margin:4px 0">Tuyến: ${fill(d.route, 260)} &nbsp; Km đầu ngày: ${fill(d.odo, 120)}</p>
    ${grid(['STT', 'Hạng mục kiểm tra', 'Đạt', 'Không đạt', 'Ghi chú / xử lý'],
      itemRows(d.items, BM01_ITEMS), ['6%', '54%', '8%', '10%', '22%'])}
    <p style="margin:6px 0">Kết luận: ${check(d.conclusion === 'du_dieu_kien', 'Đủ điều kiện khai thác')}${check(d.conclusion === 'khong_du_dieu_kien', 'Không đủ điều kiện – yêu cầu khắc phục/đưa xe kiểm tra')}</p>
    <p style="margin:4px 0">Hư hỏng/kiến nghị: ${fill(d.note, 380)}</p>
    ${signRow([['LÁI XE KIỂM TRA', '(Ký, ghi rõ họ tên)'], ['NGƯỜI TIẾP NHẬN / ĐIỀU HÀNH', '(Ký, ghi rõ họ tên)']])}`;
  return sheet(ctx, 'BM-01', 'PHIẾU KIỂM TRA KỸ THUẬT XE TRƯỚC CHUYẾN / ĐẦU NGÀY', '', body);
}

// ------------------------------------------------------------------ BM-02
export interface Bm02Data { date: string; plate: string; brand: string; vin: string; odo: string; pre: PreCheck | null }
export function bm02Html(ctx: FormCtx, d: Bm02Data): string {
  const p = d.pre;
  const reasons = Object.entries(BM02_REASONS).map(([k, v]) => check(!!p?.reasons.includes(k), k === 'khac' ? `Khác: ${p?.reason_other ?? ''}` : v)).join('');
  const body = `
    <p style="margin:4px 0">Ngày kiểm tra: ${fill(dmy(d.date), 90)} &nbsp; Biển số: ${fill(d.plate, 120)} &nbsp; Km đồng hồ: ${fill(d.odo, 120)}</p>
    <p style="margin:4px 0">Nhãn hiệu/model: ${fill(d.brand, 200)} &nbsp; Số VIN/số khung: ${fill(d.vin, 200)}</p>
    <p style="margin:4px 0">Lý do vào xưởng: ${reasons}</p>
    ${grid(['STT', 'Hệ thống / hạng mục', 'Đạt', 'Không đạt', 'Tình trạng quan sát / đề xuất xử lý'],
      BM02_SYSTEMS.map((s, i) => { const it = p?.items.find((x) => x.no === i + 1); return [String(i + 1), esc(s), box(it?.state === 'dat'), box(it?.state === 'khong_dat'), esc(it?.note ?? '')]; }),
      ['6%', '34%', '8%', '10%', '42%'])}
    <p style="margin:4px 0">Các lỗi được lái xe phản ánh: ${fill(p?.reported, 420)}</p>
    <p style="margin:6px 0">Kết luận kỹ thuật: ${Object.entries(BM02_CONCLUSION).map(([k, v]) => check(p?.conclusion === k, v)).join('')}</p>
    ${signRow([['ĐẠI DIỆN ĐƠN VỊ', 'Ký, ghi rõ họ tên'], ['ĐẠI DIỆN CƠ SỞ BẢO DƯỠNG', 'Ký, ghi rõ họ tên'], ['LÁI XE', 'Ký, ghi rõ họ tên']])}`;
  return sheet(ctx, 'BM-02', 'PHIẾU KIỂM TRA TÌNH TRẠNG XE TRƯỚC BẢO DƯỠNG', '', body);
}

// ------------------------------------------------------------------ BM-03
export interface Bm03Data { code: string; date: string; plate: string; brand: string; odo: string; req: Req | null }
export function bm03Html(ctx: FormCtx, d: Bm03Data): string {
  const r = d.req;
  const lines = [0, 1, 2, 3, 4].map((i) => { const l = r?.lines[i]; return [String(i + 1), esc(l?.part ?? ''), esc(l?.fault ?? ''), esc(l?.priority ?? ''), esc(l?.proposal ?? '')]; });
  const body = `
    <p style="margin:4px 0">Số: ${fill(r?.no || d.code, 110)} &nbsp; Ngày: ${fill(dmy(d.date), 90)}</p>
    <p style="margin:4px 0">Xe biển số: ${fill(d.plate, 120)} &nbsp; Nhãn hiệu: ${fill(d.brand, 160)} &nbsp; Km: ${fill(d.odo, 110)}</p>
    <p style="margin:4px 0">Người phát hiện: ${fill(r?.found_by, 180)} &nbsp; Bộ phận: ${fill(r?.dept, 180)}</p>
    <p style="margin:4px 0">Mô tả hiện tượng/hư hỏng, thời điểm và điều kiện phát sinh: ${fill(r?.description, 380)}</p>
    ${grid(['STT', 'Bộ phận / hạng mục', 'Hiện trạng / lỗi', 'Mức độ ưu tiên', 'Đề xuất sửa chữa / thay thế'], lines, ['6%', '22%', '28%', '16%', '28%'])}
    <p style="margin:6px 0">Đề xuất: ${Object.entries(BM03_RECOMMEND).map(([k, v]) => check(r?.recommend === k, v)).join('')}</p>
    <p style="margin:4px 0">Dự toán chi phí: ${fill(r?.estimate, 200)} &nbsp; Cơ sở đề xuất: ${fill(r?.basis, 220)}</p>
    <p style="margin:6px 0">Phê duyệt của người có thẩm quyền: ${Object.entries(BM03_APPROVAL).map(([k, v]) => check(r?.approval === k, v)).join('')}</p>
    ${signRow([['NGƯỜI ĐỀ NGHỊ PHỤ TRÁCH PHƯƠNG TIỆN', 'Ký, ghi rõ họ tên'], ['NGƯỜI PHÊ DUYỆT', 'Ký, ghi rõ họ tên']])}`;
  return sheet(ctx, 'BM-03', 'PHIẾU YÊU CẦU / ĐỀ NGHỊ SỬA CHỮA PHƯƠNG TIỆN', '', body);
}

// ------------------------------------------------------------------ BM-04
export interface Bm04Line { content: string; qty: number; unit: string | null; assignee: string | null; done_on: string | null; result: string | null; old_part: string | null }
export interface Bm04Data { code: string; date: string; plate: string; odo: string; workshop: string; lines: Bm04Line[]; extra?: { work: string; approval: string } }
export function bm04Html(ctx: FormCtx, d: Bm04Data): string {
  const rows = [0, 1, 2, 3, 4, 5].map((i) => {
    const l = d.lines[i];
    return [String(i + 1), esc(l?.content ?? ''), l ? esc(`${l.qty}${l.unit ? ` ${l.unit}` : ''}`) : '', esc(l?.assignee ?? ''), dmy(l?.done_on ?? null), esc(l?.result ?? '')];
  });
  const olds = d.lines.filter((l) => l.old_part).map((l) => `${esc(l.content)}: ${esc(l.old_part)}`);
  const body = `
    <p style="margin:4px 0">Số phiếu: ${fill(d.code, 130)} &nbsp; Ngày vào xưởng: ${fill(dmy(d.date), 100)} &nbsp; Biển số: ${fill(d.plate, 120)}</p>
    <p style="margin:4px 0">Km vào xưởng: ${fill(d.odo, 120)} &nbsp; Cơ sở thực hiện: ${fill(d.workshop, 300)}</p>
    ${grid(['STT', 'Công việc yêu cầu', 'Phụ tùng / vật tư (SL, ĐVT)', 'Người thực hiện', 'Thời gian', 'Kết quả / ghi chú'], rows, ['6%', '30%', '16%', '16%', '12%', '20%'])}
    <p style="margin:6px 0 2px">Dầu/mỡ và vật tư sử dụng (chủng loại, cấp chất lượng, lượng dùng):</p>
    <div style="border-bottom:1px dotted #555;height:22px"></div><div style="border-bottom:1px dotted #555;height:22px"></div>
    <p style="margin:6px 0 2px">Phụ tùng thay thế (tên, mã, số lượng, tình trạng phụ tùng cũ):</p>
    ${olds.length ? olds.map((o) => `<div style="font-size:12px">– ${o}</div>`).join('') : '<div style="border-bottom:1px dotted #555;height:22px"></div>'}
    <p style="margin:6px 0 2px">Phát sinh ngoài yêu cầu ban đầu và phê duyệt bổ sung:</p>
    ${d.extra?.work ? `<div style="font-size:12px">– ${esc(d.extra.work)}</div>` : '<div style="border-bottom:1px dotted #555;height:22px"></div>'}
    <p style="margin:4px 0">Phê duyệt phát sinh: ${Object.entries(BM03_APPROVAL).map(([k, v]) => check(d.extra?.approval === k, v)).join('')}</p>
    ${signRow([['NGƯỜI GIAO XE / CỐ VẤN KỸ THUẬT', 'Ký, ghi rõ họ tên'], ['KỸ THUẬT XƯỞNG', 'Ký, ghi rõ họ tên'], ['NGƯỜI THỰC HIỆN', 'Ký, ghi rõ họ tên']])}`;
  return sheet(ctx, 'BM-04', 'PHIẾU GIAO VIỆC VÀ THEO DÕI BẢO DƯỠNG, SỬA CHỮA', '', body);
}

// ------------------------------------------------------------------ BM-05
export interface Bm05Data { code: string; date: string; plate: string; odo: string; workshop: string; acc: Acc | null }
export function bm05Html(ctx: FormCtx, d: Bm05Data): string {
  const a = d.acc;
  const body = `
    <p style="margin:4px 0">Hôm nay, ngày ${fill(a?.on ? a.on.split('-')[2] : '', 40)} tháng ${fill(a?.on ? a.on.split('-')[1] : '', 40)} năm ${fill(a?.on ? a.on.split('-')[0] : '', 60)}, tại ${fill(a?.place, 300)}</p>
    <p style="margin:4px 0">Chúng tôi gồm: Đại diện đơn vị ${fill('', 180)}; Đại diện cơ sở bảo dưỡng ${fill(d.workshop, 180)}</p>
    <p style="margin:4px 0">Xe biển số: ${fill(d.plate, 120)} &nbsp; Km sau thực hiện: ${fill(d.odo, 120)} &nbsp; Phiếu công việc số: ${fill(d.code, 120)}</p>
    ${grid(['STT', 'Nội dung kiểm tra / nghiệm thu', 'Đạt', 'Không đạt', 'Ghi chú'],
      itemRows(a?.items ?? [], BM05_ITEMS), ['6%', '54%', '8%', '10%', '22%'])}
    <p style="margin:6px 0">Kết luận: ${Object.entries(BM05_CONCLUSION).map(([k, v]) => check(a?.conclusion === k, v)).join('')}</p>
    <p style="margin:4px 0">Tồn tại / khắc phục bổ sung: ${fill(a?.extra, 380)}</p>
    <p style="margin:4px 0">Tài liệu kèm theo: ${BM05_DOCS.map((x) => check(!!a?.docs.includes(x), x)).join('')}</p>
    ${signRow([['ĐẠI DIỆN ĐƠN VỊ', 'Ký, ghi rõ họ tên'], ['KỸ THUẬT VIÊN / CƠ SỞ', 'Ký, ghi rõ họ tên'], ['LÁI XE (nếu tham gia)', 'Ký, ghi rõ họ tên']])}`;
  return sheet(ctx, 'BM-05', 'BIÊN BẢN KIỂM TRA, NGHIỆM THU SAU BẢO DƯỠNG / SỬA CHỮA', '', body);
}

// ------------------------------------------------------------------ BM-06
export interface Bm06Data { code: string; plate: string; brand: string; odo: string; handover_on: string | null; warranty_months: number | null; warranty_km: number | null; acc: Acc | null }
export function bm06Html(ctx: FormCtx, d: Bm06Data): string {
  const a = d.acc;
  const body = `
    <p style="margin:4px 0">Ngày ${fill(dmy(d.handover_on), 100)}, tại ${fill(a?.place, 330)}, các bên bàn giao xe:</p>
    <p style="margin:4px 0">Xe biển số: ${fill(d.plate, 120)} &nbsp; Nhãn hiệu: ${fill(d.brand, 170)} &nbsp; Km: ${fill(d.odo, 120)} &nbsp; Phiếu: ${fill(d.code, 100)}</p>
    <p style="margin:4px 0">Hạng mục đã hoàn thành: ${fill(a?.done_scope, 480)}</p>
    <p style="margin:4px 0">Tình trạng xe khi bàn giao: ${Object.entries(BM06_CONDITION).map(([k, v]) => check(a?.condition === k, v)).join('')}
      ${a?.condition === 'luu_y' ? `Ghi rõ: ${fill(a.condition_note, 220)}` : 'Ghi rõ: ……………………………'}</p>
    <p style="margin:4px 0">Phụ tùng / vật tư đã thay: ${fill(a?.parts, 480)}</p>
    <p style="margin:4px 0">Bảo hành dịch vụ: ${fill(d.warranty_months ?? '', 60)} tháng hoặc ${fill(d.warranty_km ?? '', 80)} km, tùy điều kiện nào đến trước; điều kiện bảo hành theo phiếu/xác nhận của cơ sở sửa chữa.</p>
    <p style="margin:4px 0;font-size:11.5px"><i>Tham chiếu: Thông tư 53/2014/TT-BGTVT (Điều 6 và Điều 9) quy định thời hạn bảo hành tối thiểu đối với bảo dưỡng định kỳ/sửa chữa là 02 tháng hoặc 1.500 km, tùy điều kiện nào đến trước. Cần xác minh văn bản hiện hành trước khi áp dụng.</i></p>
    <p style="margin:4px 0">Tài liệu giao kèm: ${BM06_DOCS.map((x) => check(!!a?.handover_docs.includes(x), x)).join('')}</p>
    ${signRow([['BÊN GIAO XE', 'Ký, ghi rõ họ tên'], ['BÊN NHẬN XE', 'Ký, ghi rõ họ tên'], ['ĐẠI DIỆN CƠ SỞ', 'Ký, ghi rõ họ tên']])}`;
  return sheet(ctx, 'BM-06', 'BIÊN BẢN BÀN GIAO XE SAU BẢO DƯỠNG / SỬA CHỮA', '', body);
}
