// Thứ tự lớp nổi dùng chung cho popup (components/Modal.tsx) và lớp phủ toàn màn hình (lib/overlay.tsx).
// Mở sau thì nằm trên: mỗi lớp lấy một số tăng dần, nên lớp phủ mở từ trong popup (cắt ảnh, in giấy tờ…)
// luôn nằm trên popup đó, còn popup mở sau (hộp thoại con) nằm trên popup trước.
// Dùng CHUNG một bộ đếm: hai bộ đếm riêng sẽ đan xen sai thứ tự sau khi đã mở nhiều popup.
let seq = 0;
/** Lớp đầu tiên (popup) — trên thanh tab dưới, dưới thông báo (10010+) và màn quét mã */
const BASE = 9990;
/** Bước nhảy giữa hai lớp: đủ rộng để không đụng các lớp cố định khác */
const STEP = 10;

/** Số z-index cho một lớp nổi mới (gọi một lần khi phần tử được mở) */
export function nextLayer(): number {
  seq += 1;
  return BASE + seq * STEP;
}
