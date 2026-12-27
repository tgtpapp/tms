// Tiêu đề dùng chung cho mọi văn bản hành chính, kinh doanh, nhân sự và hợp đồng.
// Hai cột theo thể thức văn bản: đơn vị ban hành bên trái; Quốc hiệu – Tiêu ngữ bên phải.
const esc = (s: unknown) => String(s ?? '').replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const BLANK = '..............';
function companyNameHtml(name: string): string {
  const value = String(name || 'ĐƠN VỊ BAN HÀNH').trim().toUpperCase().replace(/\\s+/g, ' ');
  // Chuẩn hóa mọi cách ghi loại hình TNHH một thành viên về đúng dạng viết tắt MTV.
  // Không áp dụng cho TNHH hai thành viên trở lên hoặc các loại hình doanh nghiệp khác.
  const normalized = value.replace(
    /^CÔNG TY (?:TRÁCH NHIỆM HỮU HẠN|TNHH) (?:MỘT|1) THÀNH VIÊN(?=\\s|$)/,
    'CÔNG TY TNHH MTV',
  );
  const legal = /^(CÔNG TY TNHH MTV|CÔNG TY TNHH|CÔNG TY CỔ PHẦN|CÔNG TY CP|DOANH NGHIỆP TƯ NHÂN|HỢP TÁC XÃ)\\s+(.+)$/i.exec(normalized);
  return legal ? `${esc(legal[1])}<br>${esc(legal[2])}` : esc(normalized);
}
function quocHieuInner(noi: string, date: string): string {
  return `<b class="quoc-hieu">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b><br><span style="display:inline-block;border-bottom:1px solid #000;padding-bottom:1px"><b>Độc lập - Tự do - Hạnh phúc</b></span>` +
    (date ? `<br><i style="display:block;margin-top:8px">${esc(noi) || BLANK}, ${date}</i>` : '');
}
export function companyHeader(o: { co: string; number?: string; noi?: string; date?: string; address?: string; vv?: string }): string {
  const number = o.number ? `<div style="margin-top:6px">Số: ${esc(o.number)}</div>` : '';
  const address = o.address ? `<div style="font-size:11pt;margin-top:3px">${esc(o.address)}</div>` : '';
  const vv = o.vv ? `<div style="margin-top:2px">V/v ${esc(o.vv.replace(/^V\/v\s*/i, ''))}</div>` : '';
  return `<table class="quoc-hieu-tbl" style="width:100%;border-collapse:collapse;table-layout:fixed;border:0"><tr>` +
    `<td style="width:42%;text-align:center;vertical-align:top;border:0;padding:0 5px"><div style="font-weight:bold;line-height:1.35">${companyNameHtml(o.co)}</div>${address}${number}${vv}</td>` +
    `<td style="width:58%;text-align:center;vertical-align:top;border:0;padding:0 5px">${quocHieuInner(o.noi || '', o.date || '')}</td></tr></table>`;
}
export function docHeader(o: { co: string; number: string; noi: string; date: string; vv?: string }): string { return companyHeader(o); }
export function quocHieuBlock(noi: string, date: string, co = ''): string { return companyHeader({ co, noi, date }); }