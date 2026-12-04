// Tờ giấy A4 dùng chung cho trình soạn thảo (màn hình), xem trước, in và PDF lưu trữ.
// Thể thức NĐ 30/2020/NĐ-CP (Phụ lục I): lề trên 20 mm, dưới 20 mm, trái 30 mm, phải 15 mm.
// Mọi nơi đều lấy các hằng số dưới đây, để bản soạn, bản in và bản PDF có cùng bố cục.

/** Lề (mm) theo thể thức. */
export const SHEET_MM = { top: 20, bottom: 20, left: 30, right: 15 } as const;

/** Mặc định nội dung văn bản tự soạn: Times New Roman 13 pt, giãn dòng 1,3, căn đều hai bên. */
export const WORD_FONT = "'Times New Roman', Times, serif";
export const WORD_SIZE = '13pt';
export const WORD_LINE = '1.3';
/** Khoảng cách giữa các đoạn: 8 px (≈ 6 pt). */
export const WORD_P_MARGIN = '0 0 8px';

/** CSS nội dung bên trong trình soạn thảo: một tờ A4 trắng đặt giữa nền xám nhạt. */
export const EDITOR_CONTENT_CSS = `
html { background: #e5e7eb; }
body {
  box-sizing: border-box; width: 210mm; min-height: 297mm; margin: 14px auto; padding: ${SHEET_MM.top}mm ${SHEET_MM.right}mm ${SHEET_MM.bottom}mm ${SHEET_MM.left}mm;
  background: #fff; box-shadow: 0 4px 18px rgba(0,0,0,.18);
  font-family: ${WORD_FONT}; font-size: ${WORD_SIZE}; line-height: ${WORD_LINE}; color: #000; text-align: justify;
}
p { margin: ${WORD_P_MARGIN}; }
table { border-collapse: collapse; }
td, th { vertical-align: top; }
img { max-width: 100%; }
`;

/** Quốc hiệu và tiêu ngữ (bảng 2 cột không viền): cột trái tên cơ quan/công ty, cột phải quốc hiệu và tiêu ngữ. */
export const QUOC_HIEU_HTML =
  `<table style="width:100%;border-collapse:collapse;border:0;table-layout:fixed"><tr>` +
  `<td style="width:45%;text-align:center;vertical-align:top;border:0;padding:0 6px"><b>{Công ty}</b></td>` +
  `<td style="width:55%;text-align:center;vertical-align:top;border:0;padding:0 6px"><b style="white-space:nowrap">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b><br>` +
  `<span style="display:inline-block;border-bottom:1px solid #000;padding-bottom:1px"><b>Độc lập - Tự do - Hạnh phúc</b></span></td>` +
  `</tr></table><p></p>`;

/** Ảnh chữ ký (PNG data URL) chèn vào văn bản, kích thước vừa dòng ký. */
export const signatureImgHtml = (dataUrl: string) =>
  `<img src="${dataUrl}" alt="Chữ ký" style="max-height:70px;max-width:190px;vertical-align:middle">`;
