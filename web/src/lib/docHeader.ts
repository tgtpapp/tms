// Tiêu đề văn bản hành chính theo mẫu chuẩn GX-TGTP (001/2026/GX-TGTP).
// Dùng chung cho quyết định, công văn, thông báo, kế hoạch, hợp đồng bãi xe, nội quy và đơn/quyết định thôi việc,
// để mọi loại văn bản có cùng quốc hiệu, tiêu ngữ, tên đơn vị, số ký hiệu và địa danh – ngày tháng.
// Module lá (không import gì trong dự án) để laborRules, resignation, officialDocs cùng dùng được mà không vòng import.

const esc = (s: unknown) => String(s ?? '').replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Ô chưa có dữ liệu: dấu chấm thống nhất (không dùng dấu …). */
export const BLANK = '..............';

/** Quốc hiệu + tiêu ngữ + địa danh, ngày tháng (cột phải của mẫu GX). */
function quocHieuInner(noi: string, date: string): string {
  return `<b class="quoc-hieu">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b><br><span style="display:inline-block;border-bottom:1px solid #000;padding-bottom:1px"><b>Độc lập - Tự do - Hạnh phúc</b></span><br><i style="display:block;margin-top:8px">${esc(noi) || BLANK}, ${date}</i>`;
}

/** Khối đầu trang đầy đủ: tên đơn vị (gạch chân) + Số (+ V/v) bên trái; quốc hiệu, tiêu ngữ, địa danh bên phải. */
export function docHeader(o: { co: string; number: string; noi: string; date: string; vv?: string }): string {
  const CO = esc(o.co.toUpperCase());
  return `<table class="quoc-hieu-tbl" style="width:100%;border-collapse:collapse;table-layout:fixed"><tr>
    <td style="width:38%;text-align:center;vertical-align:top"><div style="font-weight:bold">${CO}</div><div style="width:50%;margin:1px auto 0;border-bottom:1px solid #000"></div><div style="margin-top:6px">Số: ${o.number ? esc(o.number) : '....../....../......'}</div>${o.vv ? `<div style="margin-top:2px">V/v ${esc(o.vv.replace(/^V\/v\s*/i, ''))}</div>` : ''}</td>
    <td style="width:62%;text-align:center;vertical-align:top">${quocHieuInner(o.noi, o.date)}</td></tr></table>`;
}

/** Chỉ quốc hiệu, tiêu ngữ (không có tên đơn vị, không số): đơn thôi việc, hợp đồng bãi xe. Cùng vị trí cột phải như mẫu GX. */
export function quocHieuBlock(noi: string, date: string): string {
  return `<table class="quoc-hieu-tbl" style="width:100%;border-collapse:collapse;table-layout:fixed"><tr><td style="width:38%"></td><td style="width:62%;text-align:center;vertical-align:top">${quocHieuInner(noi, date)}</td></tr></table>`;
}
