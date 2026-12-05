# TMS - Đọc lịch từ tab khác (Chrome Extension)

Đọc bảng lịch / vé trên tab đang mở (ví dụ trang Vexere) và đưa vào **Nhập điều hành** của TMS, không cần Ctrl+A / Ctrl+C.

## Cài đặt (dùng nội bộ)
1. Mở `chrome://extensions`, bật **Chế độ nhà phát triển**.
2. Bấm **Tải tiện ích đã giải nén**, chọn thư mục `extension/vexere-tab-reader`.
3. Mở TMS (https://thinhphat.pages.dev), tải lại trang. Sau khi sửa `manifest.json` hoặc `background.js`, bấm nút làm mới tiện ích trong `chrome://extensions` rồi tải lại TMS.

Mã tiện ích cố định: `ellhlfoiegcfiacmjpdnhjkacpnplinc` (khai báo bằng `key` trong `manifest.json`, trùng với `TAB_EXT_ID` trong `web/src/lib/tabBridge.ts`).

## Cách dùng
1. Mở trang Vexere (Điều hành xe / Đặt vé) ở một tab khác.
2. Trong TMS: Điều hành → **Nhập lịch Vexere / Excel** → bấm **Lấy từ tab Vexere đang mở**.
3. Nội dung được đưa vào ô dán và đọc như dán tay: xem trước, chọn dòng, áp dụng (lịch, xe, lái xe, vé).

## Quyền và an toàn
- Chỉ trang TMS khai báo trong `externally_connectable` mới gửi được lệnh; `background.js` kiểm tra lại người gửi.
- Tiện ích chỉ đọc chữ của tab được chọn, khi người dùng bấm nút. Không lưu, không gửi đi nơi khác ngoài TMS.
- Không có khóa AI trong tiện ích. Chữ được phân tích bằng bộ đọc có sẵn của TMS (`lib/scheduleImport.ts`, `lib/vexereTickets.ts`).

## Khi báo lỗi
- Chưa bật tiện ích: báo cách cài.
- Không có tab khác: mở trang Vexere ở tab bên cạnh.
- Tab là trang `chrome://…`: chuyển sang tab trang Vexere.
- Không có bảng lịch: mở đúng trang Điều hành xe.
- Trang không cho đọc (PDF, cửa hàng tiện ích): báo không đọc được.

## Tên miền được phép
- `https://thinhphat.pages.dev` (bản chính thức).
- `http://localhost` ở mọi cổng, chỉ để thử trên máy phát triển. Đặt `DEV_LOCALHOST = false` trong `background.js` và xóa `http://localhost/*` trong `manifest.json` trước khi đưa vào dùng thật, vì mọi trang localhost đều có thể gửi lệnh tới tiện ích.
- Thêm tên miền khác: sửa đồng thời `externally_connectable.matches` trong `manifest.json` và `APP_ORIGINS` trong `background.js`. Hai nơi phải khớp nhau.
