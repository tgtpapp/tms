// @page động cho khung xem trước bản in (Print Preview): @page không gắn theo phần tử được, nên đặt đúng 1 bộ
// ngay trước khi gọi window.print() và dọn sạch khi đóng khung — các luồng in khác (in nhiệt .ve, phoi, lệnh)
// có @page đặt tên riêng nên không bị ảnh hưởng; bản in thường quay về bộ mặc định trong styles.css (A4, 8mm).
// Style được chèn CUỐI <head> nên thắng độ ưu tiên với bộ mặc định khi trùng giá trị.
const ID = 'tms-pv-page-style';

/** A4 dọc: lề trong 10mm (khung NĐ 30 trang giấy có padding riêng, không cộng dồn). */
export const PAGE_A4 = '@page { size: A4 portrait; margin: 10mm; }';
/** K80 (in nhiệt 80mm): không lề trang (phiếu tự có đệm an toàn đầu in), chiều dài tự theo nội dung — không ngắt giữa bill, không giấy trắng thừa. */
export const PAGE_K80 = '@page { size: 80mm auto; margin: 0; }';

export function setPrintPage(css: string): void {
  let el = document.getElementById(ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = ID;
    document.head.appendChild(el);
  }
  el.textContent = css;
}

/** Xóa bộ @page đã đặt (gọi khi đóng khung xem trước / gỡ component in). */
export function clearPrintPage(): void {
  setPrintPage('');
}
