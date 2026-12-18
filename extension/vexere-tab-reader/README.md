# TMS - Đọc lịch từ tab khác (Chrome Extension)

Đọc bảng lịch / vé trên tab Vexere đang mở và đưa vào TMS, không cần Ctrl+A / Ctrl+C. Có hai cách dùng:

1. **Tại chỗ**: trong TMS, Điều hành → **Nhập lịch Vexere / Excel** → **Lấy từ tab Vexere đang mở**. Nội dung đi vào ô dán như dán tay.
2. **Từ xa (Hỏi AI)**: trên điện thoại, mở **Hỏi AI** và nhắn, ví dụ *"lấy lịch vé xe hôm nay và điền vào app"*. Yêu cầu được đưa vào hàng đợi; tiện ích trên **máy tính văn phòng** nhận, đọc tab Vexere, nhập chuyến mới và báo kết quả về khung chat. Không cần mở TMS trên máy văn phòng. Có thể nói ngày cần đọc: *"cập nhật lịch ngày 06/12"* hoặc *"lấy lịch ngày mai"*. Ngày khác hôm nay không hủy chuyến chỉ vì vắng khỏi snapshot; chuyến được Vexere hiển thị rõ nhưng thiếu xe hoặc lái được **giữ mở**, phản ánh đúng nguồn thay vì bị ẩn.

## Phiên bản 1.2.43 – chuyến chưa xếp xe được giữ mở, không bị ẩn

- Lỗi ngày 19/12/2026: một chuyến **thực sự chưa xếp xe** (VeXeRe ghi "Chưa xếp xe") trước đây có thể làm dừng **toàn bộ lượt đồng bộ ngày**. Nay chuyến đó được xử lý đúng quy tắc: **giữ mở** (`status = mo`) và gỡ xe/lái để phản ánh đúng việc thiếu phân công theo nguồn, giữ nguyên vé, ghế, thanh toán, giao dịch và lịch sử.
- Nhận diện nhãn VeXeRe bền vững hơn: "Chưa xếp xe", "Chưa có xe" và các biến thể thực tế (hậu tố trong ngoặc, chữ không dấu, chữ thường/hoa) đều được coi là xác nhận chưa xếp. Nhãn này không còn bị đọc nhầm thành tên lái xe hay tên tuyến.
- VeXeRe để trống ô lái (hoặc để dấu "-") khi chuyến chưa xếp: không còn dừng cả ngày, vì thiếu xe đã đủ để giữ chuyến mở. Ô lái trống mà **không** có nhãn xác nhận thì vẫn dừng an toàn, không ghi dữ liệu.
- Chuyến VeXeRe chưa xếp xe ở **giờ mới** (TMS chưa có) được tạo và **giữ mở** ngay, không dừng cả ngày. Chuyến TMS còn lại trong cùng tuyến được **giữ nguyên** và báo cần đối chiếu tay để không bỏ sót vé.
- Chuyến **đủ xe và lái** ở giờ mới vẫn dừng an toàn khi còn chuyến TMS chưa khớp giờ: không có mã chuyến ổn định để biết đó là đổi giờ hay chuyến mới, nên tuyệt đối không ghép gần nhất.
- Đổi giờ chuyến chỉ được thực hiện theo khóa nghiệp vụ xác định (cùng xe hoặc cùng lái xe duy nhất). Chuyến đã xuất bến chưa được quản trị mở khóa không được tự đổi giờ.

## Phiên bản 1.2.41 – đồng bộ đối soát toàn bộ lịch trong ngày

- Đọc tuần tự các trang lịch hoặc phần được mở rộng bằng nút "Xem thêm/Tải thêm".
- Chỉ hoàn tất khi xác minh đã tới trang cuối, đúng ngày và chế độ tất cả tuyến.
- Nếu phân trang không rõ, không chuyển trang được, dữ liệu lặp hoặc bị cắt, tiện ích báo lỗi và không gửi snapshot thiếu sang TMS.
- Mỗi lượt đồng bộ gửi toàn bộ chuyến có phân công trong snapshot; backend giải phóng phân công cũ của cả lô rồi mới áp trạng thái cuối, tránh xung đột giả khi đổi xe/lái giữa các chuyến.
- Chuyến thiếu xe HOẶC thiếu lái (Vexere xác nhận rõ) được **giữ mở** và gỡ xe/lái để phản ánh đúng nguồn; không xóa vé, ghế, thanh toán hoặc giao dịch. Vexere xác nhận "Chưa xếp xe" là đủ để giữ chuyến mở, không cần thêm nhãn "Chưa xếp lái".
- Ghi lịch, giữ mở và phân công nằm trong một transaction; lỗi giữa chừng rollback toàn bộ. Sau ghi, TMS đọc lại để đối chiếu.
- Kết quả chỉ tính là cập nhật thành công khi RPC xác nhận và đối chiếu lại sau ghi đạt; có bất kỳ lỗi nào, khung chat và log máy văn phòng phải báo "CHƯA HOÀN TẤT" ngay từ đầu thay vì báo thêm mới/đổi chuyến thành công.
- TMS yêu cầu tối thiểu tiện ích 1.2.43. Bản 1.2.43 sửa lỗi đồng bộ ngày 19/12/2026: chuyến thực sự chưa xếp xe được giữ mở thay vì bị ẩn hoặc làm hỏng cả ngày.

## Tải và cài đặt (dùng nội bộ, một lần cho mỗi máy văn phòng)

**Tải bản mới nhất:** https://thinhphat.pages.dev/tms-doc-lich-tab.zip (đóng gói tự động từ thư mục này mỗi lần đưa giao diện lên, xem `web/scripts/build-extension-zip.mjs`).

1. Giải nén tệp zip vừa tải (được thư mục `tms-doc-lich-tab`).
2. Mở `chrome://extensions`, bật **Chế độ nhà phát triển**.
3. Bấm **Tải tiện ích đã giải nén**, chọn thư mục vừa giải nén. Máy phát triển có thể chọn thẳng thư mục `extension/vexere-tab-reader` trong kho mã.
4. Bấm biểu tượng tiện ích (ghim trên thanh công cụ nếu cần), nhập **mã nhà xe**, **số điện thoại hoặc email** và **mật khẩu** của tài khoản TMS, rồi bấm **Đăng nhập**.
5. Giữ Chrome mở và tab Vexere ở trang **Điều hành xe**.

Tài khoản đăng nhập phải có quyền **thêm chuyến** (trip.add) và **xem chuyến** (trip.view), cùng quyền xếp xe như khi nhập lịch trong TMS, giống khi nhập lịch trong TMS.

Mã tiện ích cố định: `ellhlfoiegcfiacmjpdnhjkacpnplinc` (khai báo bằng `key` trong `manifest.json`, trùng với `TAB_EXT_ID` trong `web/src/lib/tabBridge.ts`).

## Cách hoạt động
- **Đăng nhập**: dùng đúng cách đăng nhập của màn hình TMS (mã nhà xe + SĐT ghép thành email). Tiện ích chỉ giữ token phiên trong trình duyệt đó, tự làm mới, và xóa khi bấm **Đăng xuất** hoặc khi phiên không còn hiệu lực. Không có khóa bí mật trong tiện ích; `config.js` chỉ chứa địa chỉ máy chủ và khóa công khai (như bản web).
- **Nhận lệnh**: tiện ích hỏi hàng đợi `extension_commands` mỗi vài giây khi đang thức, và được đánh thức lại mỗi 30 giây khi Chrome đã cho service worker ngủ. Lệnh cũ nhất được xử lý trước. Hai máy cùng nghe thì chỉ một máy giành được lệnh.
- **Chuẩn bị trang Vexere** (chỉ với tab Vexere, trước khi bóc chữ, cả khi bấm nút lẫn khi nhận lệnh từ xa):
  - Ngày: nếu trang không hiện hôm nay thì bấm nút **Hôm nay** (hoặc đặt ngày vào ô ngày). Ngày hiện tại được đọc từ ô ngày hoặc từ tham số `d=` trên địa chỉ trang.
  - Tuyến: nếu đang lọc một tuyến thì chọn **Tất cả tuyến**. Trang không có bộ lọc tuyến thì bỏ qua.
  - Chờ bảng tải xong (tối đa 6 giây cho mỗi bước) rồi mới bóc chữ.
  - Nếu không đổi được, tiện ích dừng và báo lý do thay vì đọc sai ngày: hết phiên đăng nhập, không tìm thấy ô ngày, không đổi được ngày, không tìm thấy mục "Tất cả tuyến".
- **Xử lý**: đọc tab Vexere (chỉ đọc tab có chữ "vexere" trong tiêu đề hoặc địa chỉ; không thấy thì báo lỗi, không đọc tab khác), bóc chữ, phân tích bằng cùng bộ xử lý của web (`web/src/lib/tabImport.ts`, đóng gói vào `lib/tabImport.js`).
- **Vé xe rẻ (Vexere) là chuẩn**: bấm cập nhật thì TMS đối soát toàn bộ snapshot của ngày. Các chuyến khớp tuyến/chiều/giờ được gửi chung một batch, kể cả chuyến không đổi; backend giải phóng phân công cũ của cả batch trước khi gán xe/lái theo trạng thái cuối. Chuyến mới được thêm; chuyến đã hủy tự động mà Vexere có lại được mở lại nếu an toàn. Nếu Vexere xác nhận thiếu xe hoặc thiếu lái, chuyến được **giữ mở** và gỡ xe/lái để phản ánh đúng nguồn, đồng thời giữ nguyên vé và dữ liệu giao dịch. Chuyến đã xuất bến được bảo toàn lịch sử. Nếu giờ thay đổi nhưng snapshot không có mã chuyến ổn định để nhận diện, hệ thống dừng an toàn thay vì ghép theo giờ gần nhất.
- **Giữ mở, không xóa dữ liệu**: chuyến thiếu xe/lái được giữ ở trạng thái mở (`mo`) và gỡ phân công để phản ánh đúng nguồn; chuyến không còn trong snapshot đầy đủ mới được chuyển sang trạng thái hủy để ẩn khỏi Điều hành; vé, ghế, thanh toán, giao dịch và lịch sử luôn được giữ. Chuyến đã xuất bến không bị hủy tự động.
- **Phiên bản**: mọi phản hồi đọc tab và mọi lỗi trong hàng đợi đều ghi số phiên bản đang chạy. TMS yêu cầu bản tối thiểu `TAB_EXT_MIN_VERSION` (web/src/lib/tabBridge.ts); máy còn bản cũ sẽ được báo cài lại thay vì báo lỗi chung chung.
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
- `http://localhost` đã tắt trong bản dùng thật (`DEV_LOCALHOST = false` trong `background.js`, không còn `http://localhost/*` trong `manifest.json`), vì mọi trang localhost đều có thể gửi lệnh đọc tới tiện ích. Muốn thử trên máy phát triển: bật tạm `DEV_LOCALHOST` và thêm lại `http://localhost/*`, rồi tắt lại trước khi commit.
- Thêm tên miền khác: sửa đồng thời `externally_connectable.matches` trong `manifest.json` và `APP_ORIGINS` trong `background.js`. Hai nơi phải khớp nhau.

## Cho người phát triển
- Sửa `web/src/lib/tabImport.ts` hoặc đổi `web/.env.production` thì chạy `cd web && npm run build:ext` để cập nhật `lib/tabImport.js` và `config.js`, rồi commit cả hai. `npm run check` sẽ báo nếu bản đóng gói đã cũ.
- Sau khi sửa tiện ích: bấm nút làm mới tiện ích trong `chrome://extensions`, rồi tải lại TMS.
- Khi báo lỗi: xem dòng "Gần nhất" trong popup của tiện ích.
- `content.js` đổi bộ lọc trên trang thật. Khi sửa, kiểm thử trên trang mô phỏng hoặc trang thật trước khi đưa vào dùng.
- Kiểm thử không cần trình duyệt (chạy từ `extension/vexere-tab-reader`): `node --experimental-default-type=module test/queue.test.mjs` (hàng đợi: đăng nhập, claim, đọc, nhập, lỗi, làm mới phiên) và `node --experimental-default-type=module test/background.test.mjs` (12 ca lệnh đọc từ app).
- Các lỗi đọc tại chỗ: chưa bật tiện ích (báo cách cài); không có tab khác; tab là `chrome://…`; không có bảng lịch; trang không cho đọc (PDF, cửa hàng tiện ích).


- Bản 1.2.39 khôi phục luồng chọn ngày của bản trước; giữ nguyên cơ chế xác minh phân trang và chặn đồng bộ snapshot thiếu từ 1.2.38.
