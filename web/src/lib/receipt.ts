// Biên lai khổ K80 (80mm) dùng chung cho khung xem trước bản in: nội dung dọc như bill in nhiệt,
// lề trong 2–3mm do khung (.k80-doc) đảm nhiệm, chữ 12px, số tiền căn phải, đường kẻ đứt phân mục.
// Toàn bộ chuỗi dữ liệu đều được escape — không nhúng HTML người dùng. Các loại phiếu mới chỉ cần
// dựng ReceiptData là có bản K80; khổ A4 vẫn do mỗi loại phiếu tự dựng như hiện có.
export interface ReceiptItem { label: string; qty?: string; amount?: string }
export interface ReceiptData {
  company?: { name: string; address?: string; phone?: string };
  title: string;
  meta?: [string, string][];
  items?: ReceiptItem[];
  totals?: [string, string][];
  note?: string;
  footer?: string[];
}

const esc = (t: unknown) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const hr = '<div style="border-top:1px dashed #000;margin:4px 0"></div>';
const row = (l: string, r: string, bold = false) =>
  `<tr><td style="padding:1px 0;vertical-align:top">${esc(l)}</td><td style="padding:1px 0 1px 6px;text-align:right;white-space:nowrap;vertical-align:top">${bold ? `<b>${esc(r)}</b>` : esc(r)}</td></tr>`;
const table = (rows: string) => `<table style="width:100%;border-collapse:collapse">${rows}</table>`;

/** HTML biên lai K80: chuỗi style inline tự chứa (in / xem trước đều giống nhau), không dùng class ngoài. */
export function receiptHtml(d: ReceiptData): string {
  const c = d.company;
  const head = c
    ? `${c.name ? `<div style="text-align:center;font-weight:bold">${esc(c.name)}</div>` : ''}`
      + `${c.address ? `<div style="text-align:center">${esc(c.address)}</div>` : ''}`
      + `${c.phone ? `<div style="text-align:center">ĐT: ${esc(c.phone)}</div>` : ''}${hr}`
    : '';
  const meta = d.meta?.length ? `${table(d.meta.map(([l, r]) => row(l, r)).join(''))}${hr}` : '';
  const items = d.items?.length
    ? d.items.map((i, k) =>
        `<div style="margin-top:2px">${esc(`${k + 1}. ${i.label}`)}</div>`
        + (i.qty || i.amount ? table(row(i.qty ? `   ${i.qty}` : '', i.amount ?? '')) : ''),
      ).join('') + hr
    : '';
  const totals = d.totals?.length ? `${table(d.totals.map(([l, r]) => row(l, r, true)).join(''))}${hr}` : '';
  const tail = [
    d.note ? `<div style="font-style:italic">${esc(d.note)}</div>` : '',
    ...(d.footer ?? []).map((f) => `<div style="text-align:center;margin-top:2px">${esc(f)}</div>`),
  ].filter(Boolean).join('');
  return head
    + `<div style="text-align:center;font-weight:bold;text-transform:uppercase">${esc(d.title)}</div>${hr}`
    + meta + items + totals + tail;
}
