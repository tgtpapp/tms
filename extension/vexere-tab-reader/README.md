# TMS - Đọc lịch từ tab khác (Chrome Extension)

Đọc bảng lịch / vé trên tab Vexere đang mở và đưa vào TMS, không cần Ctrl+A / Ctrl+C. Có hai cách dùng:

1. **Tại chỗ**: trong TMS, Điều hành → **Nhập lịch Vexere / Excel** → **Lấy từ tab Vexere đang mở**. Nội dung đi vào ô dán như dán tay.
2. **Từ xa (Hỏi AI)**: trên điện thoại, mở **Hỏi AI** và nhắn, ví dụ *"lấy lịch vé xe hôm nay và điền vào app"*. Yêu cầu được đưa vào hàng đợi; tiện ích trên **máy tính văn phòng** nhận, đọc tab Vexere, nhập chuyến mới và báo kết quả về khung chat. Không cần mở TMS trên máy văn phòng. Có thể nói ngày cần đọc: *"cập nhật lịch ngày 06/12"* hoặc *"lấy lịch ngày mai"*. Ngày khác hôm nay chỉ thêm và điền xe / lái, không tự hủy chuyến (Vexere có thể chưa đăng đủ lịch).

## Cài đặt (dùng nội bộ, một lần cho mỗi máy văn phòng)
1. Mở `chrome://extensions`, bật **Chế độ nhà phát triển**.
2. Bấm **Tải tiện ích đã giải nén**, chọn thư mục `extension/vexere-tab-reader`.
3. Bấm biểu tượng tiện ích (ghim trên thanh công cụ nếu cần), nhập **mã nhà xe**, **số điện thoại hoặc email** và **mật khẩu** của tài khoản TMS, rồi bấm **Đăng nhập**.
4. Giữ Chrome mở và tab Vexere ở trang **Điều hành xe**.

Tài khoản đăng nhập phải có quyền **quản lý chuyến** (trip.manage) và **xếp xe** (can_issue_order), giống khi nhập lịch trong TMS.

Mã tiện ích cố định: `ellhlfoiegcfiacmjpdnhjkacpnplinc` (khai báo bằng `key` trong `manifest.json`, trùng với `TAB_EXT_ID` trong `web/src/lib/tabBridge.ts`).

## Cách hoạt động
- **Đăng nhập**: dùng đúng cách đăng nhập của màn hình TMS (mã nhà xe + SĐT ghép thành email). Tiện ích chỉ giữ token phiên trong trình duyệt đó, tự làm mới, và xóa khi bấm **Đăng xuất** hoặc khi phiên không còn hiệu lực. Không có khóa bí mật trong tiện ích; `config.js` chỉ chứa địa chỉ máy chủ và khóa công khai (như bản web).
- **Nhận lệnh**: tiện ích hỏi hàng đợi `extension_commands` mỗi vài giây khi đang thức, và được đánh thức lại mỗi 30 giây khi Chrome đã cho service worker ngủ. Lệnh cũ nhất được xử lý trước. Hai máy cùng nghe thì chỉ một máy giành được lệnh.
- **Nhiều tuyến**: nếu trang Vexere có ô tuyến dạng danh sách (không có mục "Tất cả tuyến"), tiện ích mở danh sách, đọc **lần lượt từng tuyến** rồi gộp kết quả. Tuyến không có lịch trong ngày thì bỏ qua.
- **Chọn ngày trên lịch**: nếu trang không có ô nhập ngày thì tiện ích bấm đúng ô ngày trên lịch tháng (chuyển tháng khi cần).
- **Chuẩn bị trang Vexere** (chỉ với tab Vexere, trước khi bóc chữ, cả khi bấm nút lẫn khi nhận lệnh từ xa):
  - Ngày: nếu trang không hiện hôm nay thì bấm nút **Hôm nay** (hoặc đặt ngày vào ô ngày). Ngày hiện tại được đọc từ ô ngày hoặc từ tham số `d=` trên địa chỉ trang.
  - Tuyến: nếu đang lọc một tuyến thì chọn **Tất cả tuyến**. Trang không có bộ lọc tuyến thì bỏ qua.
  - Chờ bảng tải xong (tối đa 6 giây cho mỗi bước) rồi mới bóc chữ.
  - Nếu không đổi được, tiện ích dừng và báo lý do thay vì đọc sai ngày: hết phiên đăng nhập, không tìm thấy ô ngày, không đổi được ngày, không tìm thấy mục "Tất cả tuyến".
- **Xử lý**: đọc tab Vexere (chỉ đọc tab có chữ "vexere" trong tiêu đề hoặc địa chỉ; không thấy thì báo lỗi, không đọc tab khác), bóc chữ, phân tích bằng cùng bộ xử lý của web (`web/src/lib/tabImport.ts`, đóng gói vào `lib/tabImport.js`).
- **Chỉ thêm mới**: chuyến chưa có được tạo qua `add_extra_trip` và xếp xe / lái xe qua `import_schedule`. Chuyến đã có, khác xe hoặc lái, hoặc đã hủy chỉ được báo lại; không sửa, không xóa.
- **Vé (tab Hành khách)**: sau khi đọc lịch, tiện ích mở từng chuyến trong ngày chưa xuất bến, đọc bảng **Hành khách** (ghế, tên, SĐT, tiền, trạng thái) rồi đồng bộ qua `sync_vexere_tickets`. Chuyến khớp theo giờ + tuyến + chiều; khớp không đúng một chuyến thì bỏ qua và báo. Đọc thiếu dòng hoặc gặp trạng thái lạ thì **không đồng bộ chuyến đó**, để không hủy nhầm vé. Chuyến đã xuất bến không đồng bộ vé nữa. Vé được nhận diện theo chuyến + ghế + SĐT (không dùng mã vé). Điểm đón / trả không được đồng bộ. Tài khoản đăng nhập cần quyền bán vé (`sell.add`), nếu thiếu sẽ báo lỗi trong kết quả.
- **Kết quả**: ghi vào chính dòng lệnh (`xong` kèm số chuyến thêm mới, bỏ qua, cần sửa tay; hoặc `loi` kèm lý do). Điện thoại nhận ngay qua realtime.

## Giới hạn cần biết
- Chrome phải đang mở trên máy văn phòng. Nếu máy đang ngủ hoặc Chrome đóng, lệnh chờ đến khi Chrome mở lại.
- Điện thoại chờ tối đa **30 giây**. Quá giờ, khung chat báo kiểm tra máy tính văn phòng; lệnh vẫn được xử lý và kết quả muộn (trong 10 phút) vẫn hiện trong chat.
- Lệnh bị kẹt ở trạng thái đang xử lý quá 2 phút được đánh dấu lỗi để gửi lại.
- Cách nhận diện ô ngày, nút "Hôm nay" và bộ lọc tuyến dựa trên cấu trúc trang Vexere hiện tại. Nếu Vexere đổi giao diện, tiện ích sẽ báo không tìm thấy ô đó thay vì đoán; khi đó cần cập nhật `content.js`.
- Tên tuyến trong Vexere phải khớp tuyến trong TMS. Dòng không khớp được báo để nhập tay, tiện ích không tự tạo tuyến, xe hay lái xe mới.

## Quyền và an toàn
- Chỉ trang TMS khai báo trong `externally_connectable` mới gửi được lệnh đọc tại chỗ; `background.js` kiểm tra lại người gửi.
- Tiện ích chỉ đọc chữ của tab Vexere, không lưu chữ đó và không gửi đi nơi khác ngoài máy chủ TMS.
- Không có khóa AI trong tiện ích. Việc phân tích dùng bộ xử lý có sẵn của TMS, không dùng AI.
- Hàng đợi được bảo vệ bằng RLS theo nhà xe (migration `20261206100000_lenh_mo_tab_tu_xa.sql`).

## Tên miền được phép
- `https://thinhphat.pages.dev` (bản chính thức).
- `http://localhost` ở mọi cổng, chỉ để thử trên máy phát triển. Đặt `DEV_LOCALHOST = false` trong `background.js` và xóa `http://localhost/*` trong `manifest.json` trước khi đưa vào dùng thật, vì mọi trang localhost đều có thể gửi lệnh đọc tới tiện ích.
- Thêm tên miền khác: sửa đồng thời `externally_connectable.matches` trong `manifest.json` và `APP_ORIGINS` trong `background.js`. Hai nơi phải khớp nhau.

## Cho người phát triển
- Sửa `web/src/lib/tabImport.ts` hoặc đổi `web/.env.production` thì chạy `cd web && npm run build:ext` để cập nhật `lib/tabImport.js` và `config.js`, rồi commit cả hai. `npm run check` sẽ báo nếu bản đóng gói đã cũ.
- Sau khi sửa tiện ích: bấm nút làm mới tiện ích trong `chrome://extensions`, rồi tải lại TMS.
- Khi báo lỗi: xem dòng "Gần nhất" trong popup của tiện ích.
- `content.js` đổi bộ lọc trên trang thật. Khi sửa, kiểm thử trên trang mô phỏng hoặc trang thật trước khi đưa vào dùng.
- Kiểm thử không cần trình duyệt (chạy từ `extension/vexere-tab-reader`): `node --experimental-default-type=module test/queue.test.mjs` (hàng đợi: đăng nhập, claim, đọc, nhập, lỗi, làm mới phiên) và `node --experimental-default-type=module test/background.test.mjs` (12 ca lệnh đọc từ app).
- Các lỗi đọc tại chỗ: chưa bật tiện ích (báo cách cài); không có tab khác; tab là `chrome://…`; không có bảng lịch; trang không cho đọc (PDF, cửa hàng tiện ích).
