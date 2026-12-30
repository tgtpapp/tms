# TMS - Đọc lịch từ tab khác (Chrome Extension)

## Phiên bản 1.2.44 – giữ nguyên ranh giới cột khi đọc DOM Vexere

- Ưu tiên bóc DOM đang hiển thị thay vì `document.body.innerText`; các ô bảng được nối bằng tab, hạn chế mất cấu trúc cột khi đưa dữ liệu sang bộ phân tích.
- Chỉ dùng `innerText` làm dự phòng khi bộ bóc DOM không thu được nội dung.
- TMS yêu cầu tối thiểu tiện ích `1.2.44`. Cài/làm mới tiện ích để dùng bản mới.


Đọc bảng lịch / vé trên tab Vexere đang mở và đưa vào TMS, không cần Ctrl+A / Ctrl+C. Có hai cách dùng:

1. **Tại chỗ**: trong TMS, Điều hành → **Nhập lịch Vexere / Excel** → **Lấy từ tab Vexere đang mở**. Nội dung đi vào ô dán như dán tay.
2. **Từ xa (Hỏi AI)**: trên điện thoại, mở **Hỏi AI** và nhắn, ví dụ *"lấy lịch vé xe hôm nay và điền vào app"*. Yêu cầu được đưa vào hàng đợi; tiện ích trên **máy tính văn phòng** nhận, đọc tab Vexere, nhập chuyến mới và báo kết quả về khung chat. Không cần mở TMS trên máy văn phòng. Có thể nói ngày cần đọc: *"cập nhật lịch ngày 06/12"* hoặc *"lấy lịch ngày mai"*. Chuyến vắng khỏi snapshot không tự động bị hủy. Trạng thái "Chưa xếp xe/lái" chỉ gỡ đúng phân công theo nguồn, vẫn giữ chuyến hoạt động; chỉ trạng thái Hủy rõ ràng mới hủy chuyến. Chuyến mới chưa xếp đủ xe/lái vẫn được tạo nếu snapshot xác nhận rõ trạng thái này.

## Phiên bản 1.2.42 – chuẩn hóa ngày Vexere và đồng bộ đối soát toàn bộ lịch trong ngày

- Chuẩn hóa ngày từ input, khối ngày hiển thị và tham số URL; hỗ trợ D/M/YYYY, DD/MM/YYYY, YYYY-MM-DD và YYYY/MM/DD; từ chối ngày không hợp lệ hoặc nguồn ngày mâu thuẫn.
- Đọc tuần tự các trang lịch hoặc phần được mở rộng bằng nút "Xem thêm/Tải thêm".
- Chỉ hoàn tất khi xác minh đã tới trang cuối, đúng ngày và chế độ tất cả tuyến.
- Nếu phân trang không rõ, không chuyển trang được, dữ liệu lặp hoặc bị cắt, tiện ích báo lỗi và không gửi snapshot thiếu sang TMS.
- Mỗi lượt đồng bộ gửi các chuyến cần áp dụng trong snapshot và xử lý nguyên tử theo tenant/ngày. Backend chỉ cập nhật chuyến nguồn, không tự gỡ xe/lái của chuyến khác để nhường tài nguyên; lịch sử tổ lái cũ được giữ bằng bản ghi inactive, không DELETE rồi tạo lại.
- "Chưa xếp xe" hoặc "Chưa xếp lái" không phải lệnh Hủy. Gửi đúng phân công xe/lái từ Vexere, kể cả giá trị null để gỡ phân công cũ; giữ nguyên trạng thái chuyến, vé, ghế và lịch sử. Chỉ trạng thái Hủy tường minh mới được hủy mềm; hủy/mở lại không xóa vé hay giao dịch.
- Nếu header Vexere báo có chuyến Hủy nhưng các dòng Hủy bị ẩn/không đọc được, snapshot bị coi là thiếu dữ liệu và toàn bộ đồng bộ ngày bị BLOCKED. Phải hiển thị đầy đủ dòng Hủy hoặc cung cấp mã chuyến ổn định; không đoán chuyến theo giờ gần nhất.
- Nếu giờ khởi hành thay đổi, tiện ích chỉ ghép lại chuyến cũ bằng tổ hợp tuyến/ngày + xe/lái khi xác định duy nhất một chuyến; nếu xe/lái đều thay đổi hoặc có nhiều ứng viên, BLOCKED toàn bộ ngày, không tự ghép theo giờ gần nhất.
- Trùng giờ xe/lái không chặn lịch Vexere: TMS vẫn cập nhật đúng chuyến nguồn, không tự gỡ/sửa chuyến khác để nhường tài nguyên và trả cảnh báo vận hành. Chỉ định danh mơ hồ hoặc sơ đồ ghế xe mới không tương thích với vé hiện hữu mới BLOCKED/rollback toàn ngày.
- Ghi lịch, hủy mềm và phân công nằm trong một transaction; lỗi giữa chừng rollback toàn bộ. Sau ghi, TMS đọc lại để đối chiếu.
- Kết quả chỉ tính là cập nhật thành công khi RPC xác nhận và đối chiếu lại sau ghi đạt; có bất kỳ lỗi nào, khung chat và log máy văn phòng phải báo "CHƯA HOÀN TẤT" ngay từ đầu thay vì báo thêm mới/đổi chuyến thành công.
- TMS yêu cầu tối thiểu tiện ích 1.2.42. Bản 1.2.41 sửa đối soát chuyến thiếu phân công và thông báo khi mất phản hồi sau ghi; bản 1.2.42 sửa chuẩn hóa và xác minh ngày trước khi đọc lịch.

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
- **Vé xe rẻ (Vexere) là nguồn chuẩn tuyệt đối cho lịch**: snapshot hợp lệ quyết định giờ, xe, lái, chuyến mới, hủy và mở lại. Không dùng quy tắc điều hành TMS để âm thầm giữ lịch cũ hoặc bỏ qua cập nhật. Khi lịch đổi/hủy/mở lại, phải giữ nguyên vé, ghế, khách hàng, thanh toán, công nợ, phiếu gửi, ledger và lịch sử; tuyệt đối không xóa vé/giao dịch, đổi ghế hoặc hoàn tiền tự động.
- **Không suy đoán danh tính chuyến**: dùng ID ổn định của Vexere nếu có; nếu không, chỉ ghép khi bộ khóa nghiệp vụ xác định duy nhất. Nhiều ứng viên hoặc không đủ bằng chứng thì BLOCKED dòng mơ hồ, không ghép theo giờ gần nhất và không tạo trùng.
- **Xung đột lịch và sơ đồ ghế**: không được âm thầm bỏ qua lịch Vexere. Giữ nguyên toàn bộ dữ liệu vé/ghế/giao dịch; nếu đổi xe làm sơ đồ ghế không tương thích, báo BLOCKED rõ lý do để xử lý, không tự đổi nhãn ghế. Hủy/mở lại chỉ đổi trạng thái chuyến, không xóa bản ghi.
- **Vùng khóa chủ đầu tư**: luồng Vexere là PROTECTED / OWNER-LOCKED theo CLAUDE.md mục 0.2 và docs/architecture/VEXERE-SOURCE-OF-TRUTH.md. AI/worker không được tự ý sửa ngoài nhiệm vụ có chỉ đạo trực tiếp của Chủ đầu tư.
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
