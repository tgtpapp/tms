// Tờ giấy A4 dùng chung cho trình soạn thảo (màn hình), xem trước, in và PDF lưu trữ.
// Trình soạn tự viết (không dùng thư viện bên thứ ba), chỉ dựa vào contenteditable và các hằng số dưới đây.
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

/** CSS phụ cho trang soạn thảo (.word-page): khoảng cách đoạn, bảng, ảnh. Lề và font nằm ngay trên trang (inline style). */
export const WORD_PAGE_CSS = `.word-page p { margin: ${WORD_P_MARGIN}; }
.word-page table { border-collapse: collapse; }
.word-page td, .word-page th { vertical-align: top; }
.word-page img { max-width: 100%; height: auto; }`;

/** Quốc hiệu và tiêu ngữ (bảng 2 cột không viền): cột trái tên cơ quan/công ty, cột phải quốc hiệu và tiêu ngữ. */
export const QUOC_HIEU_HTML =
  `<table class="quoc-hieu-tbl" style="width:100%;border-collapse:collapse;border:0;table-layout:fixed"><tr>` +
  `<td style="width:42%;text-align:center;vertical-align:top;border:0;padding:0 5px"><b>{Công ty}</b><br>Số: {Số văn bản}</td>` +
  `<td style="width:58%;text-align:center;vertical-align:top;border:0;padding:0 5px"><b class="quoc-hieu">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b><br>` +
  `<span style="display:inline-block;border-bottom:1px solid #000;padding-bottom:1px"><b>Độc lập - Tự do - Hạnh phúc</b></span><br><i>{Nơi ký}, {Ngày ký}</i></td>` +
  `</tr></table>`;

/** Ảnh chữ ký (PNG data URL) chèn vào văn bản, kích thước vừa dòng ký. */
export const signatureImgHtml = (dataUrl: string) =>
  `<img src="${dataUrl}" alt="Chữ ký" style="max-height:70px;max-width:190px;vertical-align:middle">`;
