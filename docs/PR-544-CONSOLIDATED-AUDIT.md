# PR #544 — Kiểm tra tổng hợp, lỗi đã xử lý và nghiệm thu

- PR: https://github.com/tgtpapp/tms/pull/544
- Repository: `tgtpapp/tms`
- Branch: `fix/m03-vexere-manual-import`
- Base: `main`
- Phạm vi: M03 nhập điều hành Vexere/Excel và M10 tiện ích đọc tab/ngày Vexere.
- Trạng thái: PR vẫn Draft; tài liệu này không cho phép merge hoặc triển khai production.

> Mục tiêu: gom các lỗi đã phát hiện trong quá trình xử lý PR, ghi rõ cách sửa và bằng chứng kiểm thử. Không đánh dấu một hạng mục là đã xác minh nếu chỉ có kiểm thử unit mà chưa có kiểm thử DOM hoặc dữ liệu vận hành thực tế.

## 1. Lỗi đã phát hiện và cách xử lý

| # | Lỗi / rủi ro | Cách xử lý trong PR | Bằng chứng kiểm thử hiện có |
|---|---|---|---|
| 1 | Parser Vexere bỏ sót trạng thái `Hủy` nếu trạng thái xuất hiện sau dòng thống kê vé, vì chuyến đã bị đánh dấu hoàn tất. | Kiểm tra trạng thái hủy trước nhánh bỏ qua chuyến đã hoàn tất. | Fixture snapshot 14 chuyến: 4 hủy, 10 còn hoạt động; assert ngày, số chuyến và danh sách giờ. |
| 2 | `Đã xuất bến` có thể bị nhận nhầm thành tên lái xe. | Bổ sung các trạng thái giao diện Vexere vào danh sách noise; cập nhật nhận diện trạng thái. | Unit test xác nhận tên lái xe thật vẫn được đọc đúng. |
| 3 | Nội dung giao diện Vexere (menu, bộ lọc, nhãn, trạng thái) gây nhiễu dữ liệu chuyến. | Mở rộng bộ lọc noise, nhận diện header tuyến và header số chuyến; hỗ trợ nội dung copy toàn trang. | Fixture văn bản Vexere thực tế trong `web/tests/unit/scheduleImport.test.ts`. |
| 4 | Ngày D/M/YYYY, D.M.YYYY, YYYY-MM-DD và YYYY/MM/DD có thể bị hiểu sai locale hoặc chấp nhận ngày không tồn tại. | Dùng helper ngày dùng chung; kiểm tra round-trip lịch UTC; không dùng `new Date(string)`; từ chối ngày sai, nhiều ngày hoặc nguồn ngày mâu thuẫn. | `extension/vexere-tab-reader/test/date.test.mjs`. |
| 5 | Input ngày chỉ đọc (readonly) hoặc ngày lưu trong thuộc tính cấu trúc có thể không được nhận diện. | Đọc value/defaultValue, data-date/data-value/data-iso, aria-label, title, datetime, placeholder và các data-* liên quan. | Unit test helper; chưa có fixture DOM chạy trình duyệt cho toàn bộ thuộc tính. |
| 6 | Datepicker render ngày thành nhiều phần tử con hoặc dùng cấu trúc framework có thể bị bỏ sót. | Thêm nhận diện ngữ cảnh datepicker, ghép phần ngày bằng `fromSplitParts()`, mở rộng selector cho Ant Design, Flatpickr, React DatePicker, Material UI và date-editor. | Unit test hàm thuần ghép phần ngày; chưa có DOM fixture xác nhận từng framework trên trang Vexere thật. |
| 7 | Bộ chọn DOM cũ có thể loại bỏ root datepicker chỉ vì có nhiều hơn 3 phần tử con. | Cho phép root có ngữ cảnh datepicker rõ ràng đi qua bộ lọc số phần tử con. | Đã kiểm tra code path; còn thiếu fixture DOM/browser test. |
| 8 | Không thể dùng `querySelectorAll` thông thường để tìm phần tử trong Shadow DOM. | Thêm duyệt đệ quy qua open Shadow DOM; không tuyên bố hỗ trợ closed Shadow DOM. | Chưa có fixture trình duyệt cho open/closed Shadow DOM. |
| 9 | Tìm kết quả khớp đầu tiên có thể gán nhầm tuyến/xe/lái/chuyến khi có nhiều bản ghi cùng khóa. | Dùng khớp duy nhất; từ chối trường hợp 0 hoặc nhiều kết quả; phát hiện khóa trùng trong nguồn nhập. | Unit test `uniqueMatch`, `duplicateKeys` và các bài test M03. |
| 10 | Ô lái xe trống trong Excel/CSV có thể bị hiểu nhầm là lệnh hủy chuyến. | Chỉ snapshot Vexere có dấu xác nhận rõ “Chưa xếp lái” mới được xét là thiếu lái; file Excel/CSV không tự tạo lệnh hủy. | Unit test `isExplicitVexereUnassignedDriver`. |
| 11 | Snapshot một phần hoặc thiếu dữ liệu preflight có thể dẫn đến hủy nhầm chuyến không xuất hiện trong nguồn. | Chỉ reconciliation khi snapshot ngày hợp lệ đầy đủ; fail closed khi preflight thiếu hoặc lỗi. | Unit/CI tests trong phạm vi M03; cần acceptance trên dữ liệu thực tế trước nghiệm thu vận hành. |
| 12 | Hủy/khôi phục chuyến có thể xung đột với ghi vé, hàng hoặc phân công đồng thời. | Dùng RPC transaction nguyên tử, khóa tenant/chuyến và trigger đồng bộ khóa khi ghi vé/hàng. | Migration và pgTAP/CI; đây không thay thế stress test concurrency trên môi trường staging. |
| 13 | RPC không xác nhận kết quả hoặc lỗi giữa chừng có thể khiến giao diện báo thành công sai. | Chỉ báo thành công khi RPC xác nhận và đối chiếu sau ghi đạt; lỗi hiển thị trạng thái chưa hoàn tất. | Unit tests M03 và shared regression CI. |
| 14 | Extension và TMS web có thể lệch phiên bản hợp đồng. | Đồng bộ manifest extension, README và phiên bản tối thiểu trong tabBridge lên 1.2.42; nạp date-utils.js trước content.js. | M10 unit tests và workflow syntax/ownership. |

## 2. Hạng mục chưa được chứng minh — không được coi là lỗi đã sửa xong

1. **DOM Vexere thật:** chưa có snapshot/fixture DOM có kiểm soát cho các phiên bản giao diện Vexere. Unit test `fromSplitParts()` chỉ chứng minh thuật toán ghép chuỗi, không chứng minh selector tìm đúng root trên trình duyệt.
2. **Framework datepicker:** chưa xác minh trực tiếp cấu trúc DOM Ant Design, Flatpickr, React DatePicker, Material UI trên trang đang dùng.
3. **Shadow DOM:** code duyệt open Shadow DOM; closed Shadow DOM không thể đọc theo cách này. Chưa có browser fixture cho open shadow root.
4. **iframe:** chưa có kiểm thử đọc ngày bên trong iframe. Cross-origin iframe không thể đọc DOM trực tiếp từ content script trang cha; cần content script chạy trong frame và quyền host phù hợp nếu nghiệp vụ cần hỗ trợ.
5. **Xung đột nguồn ngày:** cần fixture DOM chứng minh không gom nhầm aria-label/title của các ô ngày trong popup lịch thành nhiều ứng viên xung đột với ngày đang chọn.
6. **Concurrency:** pgTAP/structural checks xác minh ràng buộc và transaction; chưa phải stress test nhiều request đồng thời trên staging.
7. **Acceptance vận hành:** cần đối chiếu một lượt copy toàn trang Vexere và một file Excel thật trên preview/staging, kiểm tra từng dòng trước khi nghiệm thu.

## 3. Lệnh kiểm thử / CI cần có trong lượt chạy cuối

- [x] Unit test M03 schedule import — job `Kiểm thử TMS M03`: **Pass** trên HEAD `48b642d...`.
- [x] Unit test M10 extension reader và date-utils — job `Kiểm thử TMS M10`: **Pass** trên HEAD `48b642d...`.
- [x] Workflow Syntax & Ownership Contract — run `51717461003`: **Success**.
- [x] Shared dependency regression — run `51717461017`: **Success**; typecheck/build, Supabase local + migrations, pgTAP, Edge Function và Playwright module E2E đều hoàn tất thành công.
- [x] Đối chiếu workflow với HEAD PR `48b642d011138de8ba7cd37a3ec6d1d8fea48031`; không dùng kết quả của commit cũ để kết luận.
- [x] Không còn job bắt buộc đang chạy hoặc thất bại trong hai workflow trên.

## 4. Nhật ký CI

### Commit `afc482def8a1ad870d1fb93c5421ffb4e5e90b31`

- Syntax & Ownership Contract: **Pass**.
- M03 unit tests: **Pass**.
- M10 unit tests: **Pass**.
- Shared dependency regression: tại thời điểm ghi nhận vẫn đang chạy; không được kết luận pass từ trạng thái này.
- Build/typecheck tenant app trong shared regression: **Pass**.
- Supabase local setup và Deno setup: **Pass**.
- pgTAP, migration và các bước tiếp theo: chờ workflow hoàn tất.


### Commit `a549e360a40171228e1a0ac3cb9c1945efe684e0` — CI regression finding

- Workflow Syntax & Ownership Contract: **Pass**.
- M03 unit tests: **Pass**.
- M10 unit tests: **Pass**.
- Shared dependency regression: **Fail** ở Playwright `web/e2e/vexere-date-dom.spec.ts`.
- Nguyên nhân xác định từ log: fixture chỉ nạp `content.js`, trong khi file này yêu cầu `window.__tmsDateUtils` do `date-utils.js` khởi tạo. Content script ném lỗi trước khi đăng ký `window.__tmsTabRead`; các E2E sau đó lỗi `window.__tmsTabRead is not a function` và timeout.
- Sửa tại commit `0e55c4b138faa6643b47838439630347e3ecb67a`: fixture nạp `date-utils.js` trước `content.js`, cùng thứ tự với `reader.js`. Đây là lỗi harness E2E, không phải bằng chứng parser ngày trên Vexere thật đã sai.
- Cần chạy lại CI trên HEAD mới và xác minh tất cả DOM fixture pass. Chưa được coi lỗi đã đóng cho tới khi CI xác nhận.

### Commit `48b642d011138de8ba7cd37a3ec6d1d8fea48031` — CI rerun sau khi sửa fixture

- CI run `51717461017`: **Success**.
- Syntax & Ownership Contract run `51717461003`: **Success**.
- M03, M10: **Pass**.
- Shared dependency regression: **Success**; Supabase local khởi động và chạy migrations từ đầu; pgTAP permissions/tenant isolation pass; project simulation, Edge Function, login/create-account E2E và Playwright module E2E pass.
- Playwright step `Chạy kiểm thử giao diện theo spec module`: **Success**; bước ghi trace/tóm tắt lỗi bị skip đúng điều kiện vì không có lỗi test.
- Kết luận: lỗi harness do thiếu `date-utils.js` đã được xác minh sửa qua CI. Đây không thay thế acceptance trên dữ liệu Vexere/Excel thực tế; các giới hạn DOM/iframe/Shadow DOM tại mục 2 vẫn còn nguyên.

## 5. Tiêu chí kết thúc

Chỉ đóng lượt xử lý khi:
- Tất cả job bắt buộc trên HEAD cuối cùng hoàn tất thành công, hoặc lỗi được ghi rõ và có hướng xử lý.
- Không còn lỗi parser đã tái hiện được mà chưa có test hồi quy.
- Giới hạn DOM/iframe/shadow root được ghi nhận rõ, không quảng bá là đã hỗ trợ nếu chưa kiểm chứng.
- Acceptance với dữ liệu Vexere/Excel thực tế được thực hiện riêng trước khi đưa vào vận hành.

**Không tự merge PR, không triển khai production và không thay đổi dữ liệu vận hành trong quá trình kiểm tra này.**
