# TMS - Đọc lịch từ tab khác (Chrome Extension)

## Phiên bản 1.2.47 – đồng bộ tự động không can thiệp tab đang thao tác

- Watcher chỉ gửi fingerprint; luồng tự động đọc ở chế độ thụ động, không đổi ngày, bộ lọc, không bấm phân trang hoặc tải lại tab.
- Chỉ đồng bộ khi tab đang mở sẵn đúng ngày, Tất cả tuyến và lịch nằm trên một trang. Nếu đang chọn văn bản, khác ngày/bộ lọc hoặc có nhiều trang, tự động bỏ qua thay vì thao tác trên tab.
- Chống đồng bộ lặp bằng fingerprint nội dung snapshot đã xác minh; các thay đổi đến trong lúc đang đồng bộ được xếp lại để xử lý sau.
- Trạng thái/log tự động được lưu riêng; lỗi hoặc trạng thái không đủ điều kiện chỉ dừng nhánh tự động, không ảnh hưởng Ctrl+A/C/V.
- Giữ nguyên hoàn toàn cơ chế Ctrl+A → Ctrl+C → Ctrl+V; hai luồng không dùng chung clipboard hoặc trạng thái thao tác.

## Phiên bản 1.2.44 – giữ nguyên ranh giới cột khi đọc DOM Vexere

- Ưu tiên bóc DOM đang hiển thị thay vì `document.body.innerText`; các ô bảng được nối bằng tab, hạn chế mất cấu trúc cột khi đưa dữ liệu sang bộ phân tích.
- Chỉ dùng `innerText` làm dự phòng khi bộ bóc DOM không thu được nội dung.
- TMS yêu cầu tối thiểu tiện ích `1.2.47`. Cài/làm mới tiện ích để dùng bản mới.


Đọc bảng lịch / vé trên tab Vexere đang mở và đưa vào TMS, không cần Ctrl+A / Ctrl+C. Có hai cách dùng:

1. **Tại chỗ**: trong TMS, Điều hành → **Nhập lịch Vexere / Excel** → **Lấy từ tab Vexere đang mở**. Nội dung đi vào ô dán như dán tay.
2. **Từ xa (Hỏi AI)**: trên điện thoại, mở **Hỏi AI** và nhắn, ví dụ *"lấy lịch vé xe hôm nay và điền vào app"*. Yêu cầu được đưa vào hàng đợi; tiện ích trên **máy tính văn phòng** nhận, đọc tab Vexere, nhập chuyến mới và báo kết quả về khung chat. Không cần mở TMS trên máy văn phòng. Có thể nói ngày cần đọc: *"cập nhật lịch ngày 06/12"* hoặc *"lấy lịch ngày mai"*. Vexere là nguồn chuẩn: với snapshot đúng ngày, đầy đủ và xác minh được, TMS cập nhật đúng giờ/xe/lái của từng chuyến; trường phân công trống từ nguồn được ghi thành NULL, không giữ phân công TMS cũ. Chuyến mới vẫn được tạo dù thiếu xe hoặc lái. Chuyến Vexere đánh dấu Hủy, hoặc chuyến dư trong tuyến/chiều đã xác minh của snapshot đầy đủ, được chuyển trạng thái theo nguồn; chỉ gỡ phân công vận hành, không xóa vé, ghế, thanh toán, phiếu gửi hay lịch sử. Tuyến/ngày ngoài phạm vi snapshot không bị tác động.

## Phiên bản 1.2.42 – chuẩn hóa ngày Vexere và đồng bộ đối soát toàn bộ lịch trong ngày

- Chuẩn hóa ngày từ input, khối ngày hiển thị và tham số URL; hỗ trợ D/M/YYYY, DD/MM/YYYY, YYYY-MM-DD và YYYY/MM/DD; từ chối ngày không hợp lệ hoặc nguồn ngày mâu thuẫn.
- Đọc tuần tự các trang lịch hoặc phần được mở rộng bằng nút "Xem thêm/Tải thêm".
- Chỉ hoàn tất khi xác minh đã tới trang cuối, đúng ngày và chế độ tất cả tuyến.
- Nếu phân trang không rõ, không chuyển trang được, dữ liệu lặp hoặc bị cắt, tiện ích báo lỗi và không gửi snapshot thiếu sang TMS.
- Mỗi lượt đồng bộ gửi toàn bộ chuyến thuộc snapshot, kể cả dòng xe/lái trống và trạng thái hủy/mở lại. Backend xác minh tenant/ngày/tuyến/chiều; giải phóng phân công cũ trong batch trước khi áp trạng thái cuối, cô lập lỗi từng chuyến và tuyệt đối không gỡ phân công của chuyến khác ngoài snapshot.
- Chuyến mới thiếu xe/lái vẫn được tạo; chuyến hiện hữu có phân công trống theo snapshot sẽ được cập nhật NULL. Chuyến hủy theo nguồn chỉ đổi trạng thái và vô hiệu hóa phân công, không xóa vé/ghế/giao dịch/phiếu gửi/lịch sử; không chặn vì chuyến đã xuất bến hoặc có vé.
- Toàn bộ snapshot ngày chạy trong một transaction. Lỗi cấu trúc, tenant, ngày hoặc danh tính chuyến làm rollback toàn bộ; lỗi phân công riêng của một chuyến trả `ok=false`, khôi phục phân công cũ của chính chuyến đó và không ngăn các chuyến hợp lệ khác. Nếu không thể khôi phục an toàn, giao dịch phải rollback thay vì báo thành công giả.
- TMS đọc lại sau khi ghi. Chỉ báo hoàn tất khi RPC và đối chiếu sau ghi đều đạt; lỗi riêng từng chuyến phải báo **ĐÃ CẬP NHẬT MỘT PHẦN** và liệt kê chuyến chưa áp dụng, không gộp thành lỗi toàn ngày; lỗi snapshot/toàn cục phải báo **CHƯA HOÀN TẤT**.
- TMS yêu cầu tối thiểu tiện ích 1.2.47. Bản 1.2.41 sửa đối soát chuyến thiếu phân công và thông báo khi mất phản hồi sau ghi; bản 1.2.42 sửa chuẩn hóa và xác minh ngày trước khi đọc lịch.

## Tải và cài đặt (dùng nội bộ, một lần cho mỗi máy văn phòng)

**Tải bản mới nhất:** https://thinhphat.pages.dev/tms-doc-lich-tab.zip (đóng gói tự động từ thư mục này mỗi lần đưa giao diện lên, xem `web/scripts/build-extension-zip.mjs`).

1. Giải nén tệp zip vừa tải (được thư mục `tms-doc-lich-tab`).
2. Mở `chrome://extensions`, bật **Chế độ nhà phát triển**.
3. Bấm **Tải tiện ích đã giải nén**, chọn thư mục vừa giải nén. Máy phát triển có thể chọn thẳng thư mục `extension/vexere-tab-reader` trong kho mã.
4. Bấm biểu tượng tiện ích (ghim trên thanh công cụ nếu cần), nhập **mã nhà xe**, **số điện thoại hoặc email** và **mật khẩu** của tài khoản TMS, rồi bấm **Đăng nhập**.
5. Giữ Chrome mở và tab Vexere ở trang **Điều hành xe**. Khi đã đăng nhập tiện ích, tự động phát hiện thay đổi lịch và đồng bộ khi snapshot đầy đủ; không cần bấm nút. Luồng Ctrl+A/C/V vẫn là phương án dự phòng độc lập.

Tài khoản đăng nhập phải có quyền **xem chuyến** (trip.view) và quyền điều hành/xếp xe (**order.add** hoặc **trip.edit**). Luồng Vexere không yêu cầu quyền thủ công **trip.add** để tạo chuyến nguồn; kiểm tra tenant và quyền điều hành vẫn được giữ.

Mã tiện ích cố định: `ellhlfoiegcfiacmjpdnhjkacpnplinc` (khai báo bằng `key` trong `manifest.json`, trùng với `TAB_EXT_ID` trong `web/src/lib/tabBridge.ts`).



## Quy tắc bắt buộc: tự động và Ctrl+A/C/V phải độc lập

Tiện ích có hai cơ chế riêng biệt; mọi thay đổi phải tuân thủ CLAUDE.md mục 0.2.1:

- **Tự động:** tự phát hiện thay đổi tab Vexere, đọc và đồng bộ khi snapshot đầy đủ, đúng ngày/tenant và xác minh được. Nếu dữ liệu thiếu hoặc xảy ra lỗi, dừng nhánh tự động an toàn và báo lỗi; tuyệt đối không gửi snapshot thiếu.
- **Ctrl dự phòng:** giữ nguyên luồng Ctrl+A → Ctrl+C → Ctrl+V đang hoạt động, bao gồm hành vi, clipboard, điểm tích hợp và khả năng dùng độc lập. Không được xóa, thay thế, tái cấu trúc hoặc buộc Ctrl phụ thuộc vào auto nếu chưa có chỉ đạo riêng của Chủ đầu tư.
- Hai cơ chế không được tranh chấp trạng thái, tab, clipboard, queue, retry hoặc quyền điều khiển; lỗi auto không được khóa, làm treo hoặc vô hiệu hóa Ctrl.
- Mỗi cơ chế phải có kiểm thử riêng. Mọi thay đổi auto chỉ được chấp nhận khi kiểm thử auto và toàn bộ hồi quy Ctrl liên quan đều PASS; test chưa chạy không được coi là PASS.

Mặc định: auto là chính, Ctrl+A/C/V là dự phòng luôn sẵn sàng.

## Cách hoạt động
- **Đăng nhập**: dùng đúng cách đăng nhập của màn hình TMS (mã nhà xe + SĐT ghép thành email). Tiện ích chỉ giữ token phiên trong trình duyệt đó, tự làm mới, và xóa khi bấm **Đăng xuất** hoặc khi phiên không còn hiệu lực. Không có khóa bí mật trong tiện ích; `config.js` chỉ chứa địa chỉ máy chủ và khóa công khai (như bản web).
- **Tự động phát hiện**: `auto-watch.js` theo dõi DOM trong isolated world, chờ 2 giây yên rồi gửi fingerprint (không gửi nội dung trang/clipboard). Background xác thực nguồn tab Vexere; queue tự động đọc lại, xác minh snapshot đầy đủ và đồng bộ. Fingerprint snapshot nội dung ngăn ghi lặp; sự kiện đến khi đang xử lý được xếp hàng riêng.
- **Nhận lệnh từ xa**: tiện ích hỏi hàng đợi `extension_commands` mỗi vài giây khi đang thức, và được đánh thức lại mỗi 30 giây khi Chrome đã cho service worker ngủ. Lệnh cũ nhất được xử lý trước. Hai máy cùng nghe thì chỉ một máy giành được lệnh.
- **Chuẩn bị trang Vexere** (chỉ với tab Vexere, trước khi bóc chữ, cả khi bấm nút lẫn khi nhận lệnh từ xa):
  - Ngày: nếu trang không hiện hôm nay thì bấm nút **Hôm nay** (hoặc đặt ngày vào ô ngày). Ngày hiện tại được đọc từ ô ngày hoặc từ tham số `d=` trên địa chỉ trang.
  - Tuyến: nếu đang lọc một tuyến thì chọn **Tất cả tuyến**. Trang không có bộ lọc tuyến thì bỏ qua.
  - Chờ bảng tải xong (tối đa 6 giây cho mỗi bước) rồi mới bóc chữ.
  - Nếu không đổi được, tiện ích dừng và báo lý do thay vì đọc sai ngày: hết phiên đăng nhập, không tìm thấy ô ngày, không đổi được ngày, không tìm thấy mục "Tất cả tuyến".
- **Xử lý**: đọc tab Vexere (chỉ đọc tab có chữ "vexere" trong tiêu đề hoặc địa chỉ; không thấy thì báo lỗi, không đọc tab khác), bóc chữ, phân tích bằng cùng bộ xử lý của web (`web/src/lib/tabImport.ts`, đóng gói vào `lib/tabImport.js`).
- **Phân công theo nguồn tuyệt đối**: với mọi chuyến xác định được, TMS phải gỡ xe/lái/phụ xe cũ của chính chuyến rồi áp đúng dữ liệu Vexere, kể cả trường trống; không giữ phân công cũ bằng COALESCE. Chuyến tăng cường, đổi giờ/qua giờ, hủy/mở lại, chuyến đã xuất bến hoặc có vé/phiếu gửi đều theo nguồn. Xung đột chỉ ghi cảnh báo, không chặn. Vé/ghế/khách/tiền/phiếu gửi/lịch sử luôn giữ nguyên.
- **Vé xe rẻ (Vexere) là nguồn chuẩn tuyệt đối cho lịch**: snapshot hợp lệ quyết định giờ, xe, lái, chuyến mới, hủy và mở lại. Không dùng quy tắc điều hành TMS để âm thầm giữ lịch cũ hoặc bỏ qua cập nhật. Khi lịch đổi/hủy/mở lại, phải giữ nguyên vé, ghế, khách hàng, thanh toán, công nợ, phiếu gửi, ledger và lịch sử; tuyệt đối không xóa vé/giao dịch, đổi ghế hoặc hoàn tiền tự động.
- **Không suy đoán danh tính chuyến**: dùng ID ổn định của Vexere nếu có; nếu không, chỉ ghép khi bộ khóa nghiệp vụ xác định duy nhất. Nhiều ứng viên hoặc không đủ bằng chứng thì BLOCKED dòng mơ hồ, không ghép theo giờ gần nhất và không tạo trùng.
- **Xung đột lịch và sơ đồ ghế**: không được dùng xung đột xe/lái/giờ/sơ đồ ghế để chặn lịch Vexere. Giữ nguyên toàn bộ dữ liệu vé/ghế/giao dịch; nếu xe mới không tương thích sơ đồ vé, vẫn cập nhật xe vật lý theo Vexere, giữ sơ đồ ghế/vé hiện hữu và ghi cảnh báo seat_layout. Hủy/mở lại chỉ đổi trạng thái chuyến, không xóa bản ghi.
- **Vùng khóa chủ đầu tư**: luồng Vexere là PROTECTED / OWNER-LOCKED theo CLAUDE.md mục 0.2 và docs/architecture/VEXERE-SOURCE-OF-TRUTH.md. AI/worker không được tự ý sửa ngoài nhiệm vụ có chỉ đạo trực tiếp của Chủ đầu tư.
- **Phiên bản**: mọi phản hồi đọc tab và mọi lỗi trong hàng đợi đều ghi số phiên bản đang chạy. TMS yêu cầu bản tối thiểu `TAB_EXT_MIN_VERSION` (web/src/lib/tabBridge.ts); máy còn bản cũ sẽ được báo cài lại thay vì báo lỗi chung chung.
- **Kết quả**: log tự động (`autoLastLog`) và log hàng đợi/thủ công (`lastLog`) được tách riêng trong popup; auto lỗi không ghi đè trạng thái hàng đợi. Luồng Ctrl+A/C/V không bị watcher can thiệp.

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
- Kiểm thử không cần trình duyệt (chạy từ `extension/vexere-tab-reader`): `node --experimental-default-type=module test/queue.test.mjs` (hàng đợi: đăng nhập, claim, đọc, nhập, lỗi, làm mới phiên) và `node --experimental-default-type=module test/background.test.mjs` (các ca lệnh đọc từ app) và `node --experimental-default-type=module test/auto-watch.test.mjs` (watcher không truy cập clipboard/phím Ctrl).
- Các lỗi đọc tại chỗ: chưa bật tiện ích (báo cách cài); không có tab khác; tab là `chrome://…`; không có bảng lịch; trang không cho đọc (PDF, cửa hàng tiện ích).


- Bản 1.2.39 khôi phục luồng chọn ngày của bản trước; giữ nguyên cơ chế xác minh phân trang và chặn đồng bộ snapshot thiếu từ 1.2.38.
