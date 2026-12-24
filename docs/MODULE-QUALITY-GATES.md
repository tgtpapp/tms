# Quy trình sửa chữa và nghiệm thu theo module

> Quy chuẩn áp dụng cho mọi thay đổi TMS. Đây là quy trình kỹ thuật; phạm vi kiểm thử phải được chọn theo thay đổi thực tế, không mặc định chạy toàn bộ hệ thống.

## 1. Nguyên tắc bắt buộc

- Đọc `CLAUDE.md` và `docs/MODULE-REGISTRY.md` trước khi làm.
- Mỗi công việc phải khai báo module sở hữu, mục tiêu, phạm vi file/dịch vụ và tiêu chí nghiệm thu.
- Sửa đúng module; chỉ mở rộng sang shared/dependency khi có bằng chứng phụ thuộc trực tiếp và ghi rõ lý do.
- Tìm nguyên nhân gốc, sửa triệt để, bổ sung hồi quy; không che lỗi bằng cách nới lỏng assertion hoặc bỏ test.
- Chạy kiểm tra theo thứ tự phụ thuộc; bước FAIL thì dừng các bước phụ thuộc, xử lý nguyên nhân rồi chạy lại đúng bước bị ảnh hưởng.
- Không chạy lại bước PASS trên cùng commit nếu đầu vào của bước đó không thay đổi.
- Không được coi `SKIP`, `NOT RUN`, `NO TESTS DEFINED` hoặc test sai ngữ cảnh là PASS.
- Không sửa secrets, quyền nhạy cảm, dữ liệu Production, destructive migration hoặc triển khai Production nếu chưa có phê duyệt phù hợp.

## 2. Chu trình bắt buộc

| Bước | Công việc | Bằng chứng hoàn tất |
|---|---|---|
| 1. Nhận diện | Đọc quy tắc; xác định module, ứng dụng, yêu cầu và tiêu chí chấp nhận | Module/app scope được ghi rõ |
| 2. Tái hiện | Tái hiện lỗi hoặc xác nhận hành vi hiện tại; thu thập log và điều kiện gây lỗi | Test tái hiện, log hoặc bước tái hiện |
| 3. Truy nguyên | Theo luồng UI → state → service/API/RPC → DB/RLS; xác định nguyên nhân gốc | Root cause và bằng chứng |
| 4. Phân tích ảnh hưởng | Liệt kê file, component, service, API, RPC, schema, policy, app và module phụ thuộc | Impact map; lý do cho mọi shared dependency |
| 5. Sửa | Sửa nguyên nhân gốc trong phạm vi tối thiểu đầy đủ; giữ tương thích hợp đồng | Diff đúng phạm vi, không có thay đổi ngoài mục tiêu |
| 6. Code quality | Lint, format, typecheck, kiểm tra import/dead code và cấu hình liên quan | Kết quả từng lệnh |
| 7. Unit/logic | Test logic đúng module, dữ liệu hợp lệ/không hợp lệ, biên, lỗi và concurrency nếu liên quan | Test mục tiêu PASS |
| 8. Integration/data | Kiểm tra API, RPC, DB, migration, transaction, RLS/RBAC, tenant isolation nếu bị ảnh hưởng | Test tích hợp tương ứng PASS |
| 9. UI/UX | Nếu có UI: Desktop, Tablet, Mobile, dark mode; loading/empty/error/success, keyboard và thao tác thực tế | E2E hoặc checklist có bằng chứng |
| 10. Security | Kiểm tra xác thực, phân quyền, tenant boundary, input validation, secret exposure và quyền tối thiểu | Security checks theo rủi ro PASS |
| 11. Performance/reliability | Kiểm tra truy vấn, render, timeout, retry, idempotency, tải và lỗi lặp khi phù hợp | Đo đạc hoặc test mục tiêu |
| 12. E2E | Chạy kịch bản nghiệp vụ đầu-cuối thuộc module; chỉ chạy shared flow khi dependency bị tác động | E2E đúng app/module PASS |
| 13. Regression | Chạy test hồi quy liên quan; xác nhận lỗi gốc không tái diễn và không gây lỗi phụ | Regression PASS |
| 14. CI/acceptance | Xác nhận job đúng scope, kết quả riêng từng app/module và bằng chứng commit | PASS/FAIL/NOT RUN minh bạch |
| 15. Hoàn tất | Cập nhật tài liệu/PR, ghi commit và trạng thái; merge khi đủ điều kiện | Báo cáo nghiệm thu có thể kiểm chứng |

## 3. Phạm vi module chuẩn

Mã và tên dưới đây lấy từ `docs/MODULE-REGISTRY.md`; không tự ý đổi mã hoặc tự tách/gộp module.

| Module | Phạm vi nghiệp vụ chính | Kiểm tra mục tiêu ưu tiên |
|---|---|---|
| M01 Nhân sự | Nhân viên, tài xế, chấm công, hồ sơ nhân sự | Unit nghiệp vụ nhân sự; quyền theo vai trò; UI/E2E hồ sơ và chấm công |
| M02 Phương tiện | Hồ sơ xe, đội xe, số km, tình trạng phương tiện | Unit dữ liệu xe/km; validation; UI/E2E quản lý phương tiện |
| M03 Điều hành vận tải | Tuyến, lịch chuyến, phân công xe/lái, điều hành | Unit lịch/chuyến/phân công; xung đột lịch; RPC/transaction; E2E điều hành |
| M04 Kinh doanh | Bán vé, hàng hóa, hợp đồng, giá và doanh thu | Unit giá/tiền/ghế/hàng; idempotency; RPC và phân quyền; E2E bán vé/hàng |
| M05 Bảo dưỡng – nhiên liệu | Bảo trì, sửa chữa, nhiên liệu, định mức | Unit định mức/chi phí/trạng thái; quyền; E2E bảo dưỡng/nhiên liệu |
| M06 Văn bản – hồ sơ | Văn bản, biểu mẫu, hồ sơ và lưu trữ | Unit đọc/ghi/tệp; giới hạn dung lượng; quyền truy cập; E2E hồ sơ |
| M07 Quản trị hệ thống | Người dùng, vai trò, quyền, cấu hình và chi nhánh | RBAC/RLS; tenant isolation; kiểm tra quyền API/RPC; E2E quản trị |
| M08 Giới thiệu nhà xe | Hồ sơ doanh nghiệp, banner, thư viện ảnh, infographic | Unit cấu hình/nội dung; upload/ảnh; responsive UI/E2E |
| M09 Trung tâm AI | AI Command Center, AI Workforce, nhiệm vụ, tri thức, giám sát | Unit orchestration/state; provider/error handling; quyền; E2E luồng AI giả lập |
| M10 Tích hợp | Vé Xe Rẻ, tiện ích trình duyệt và dịch vụ bên ngoài | Contract/adapter; retry/idempotency; regression extension; E2E tích hợp giả lập |

## 4. Ứng dụng Super Admin và lớp dùng chung

- Super Admin là ứng dụng độc lập với TMS nhà xe. Build, typecheck, unit, UI, E2E, runtime và nghiệm thu phải có kết quả riêng.
- `docs/MODULE-REGISTRY.md` hiện định nghĩa M01–M10 nhưng chưa định nghĩa mã SA01–SAxx. Vì vậy không tự tạo mã SA. Các chức năng Super Admin được phân loại theo ứng dụng `admin` cho đến khi chủ đầu tư phê duyệt registry riêng.
- Database/Supabase là lớp dùng chung duy nhất. Migration, RPC, RLS, Auth, trigger và shared Edge Function chỉ kích hoạt kiểm tra tương ứng khi thay đổi chạm vào chúng.
- Một lỗi shared chỉ được gán tác động tới app/module có bằng chứng. Không suy luận rằng một lỗi DB làm cả hai app thất bại.

## 5. Ma trận loại kiểm tra và điều kiện kích hoạt

| Loại kiểm tra | Chạy khi nào | Quy tắc cô lập |
|---|---|---|
| Lint / format / typecheck | File code/config tương ứng thay đổi | Chỉ project/app bị ảnh hưởng |
| Unit | Logic hoặc module tương ứng thay đổi | Chạy file test thuộc module; không chạy toàn bộ suite nếu không cần |
| Integration / API | Service, API, contract hoặc adapter thay đổi | Chỉ contract và consumer thực sự bị ảnh hưởng |
| Database / migration | SQL, migration, schema, trigger, RPC, RLS thay đổi | Shared DB suite; nêu rõ module/app consumer bị tác động |
| UI / accessibility | Component, screen, style, route thay đổi | Chỉ UI của module/app đó |
| E2E | Luồng nghiệp vụ module thay đổi | Chỉ spec module; cross-app chỉ khi thay đổi hợp đồng cross-app |
| Security | Auth, RBAC, RLS, input, dependency hoặc secret boundary thay đổi | Targeted checks; secret/dependency scan toàn repo có thể là shared gate |
| Performance | Query/render/worker/large data path thay đổi | Benchmark đúng đường đi bị ảnh hưởng |
| Build | Entry point hoặc dependency của app thay đổi | Build riêng TMS hoặc Super Admin |
| Deploy validation | Chỉ khi được phép triển khai theo workflow | Preview/app target đúng; Production cần phê duyệt |

## 6. Trạng thái nghiệm thu bắt buộc

- `PASS`: kiểm tra đã chạy trên đúng commit và đạt.
- `FAIL`: đã chạy đúng phạm vi nhưng thất bại; phải xử lý trước khi nghiệm thu.
- `NOT RUN`: chưa chạy; ghi rõ lý do.
- `SKIP`: không áp dụng theo dependency; phải có lý do.
- `NO TESTS DEFINED`: chưa có test cho hạng mục; phải hiển thị là khoảng trống chất lượng, không tính PASS.
- `UNMAPPED`: chưa xác định được module sở hữu; chặn nghiệm thu cho tới khi được phân loại.
- `INVALID / MISCONFIGURED`: test sai app, URL, role, fixture hoặc môi trường; không quy lỗi cho app/module.

Báo cáo phải ghi: module/app, commit SHA, file/phạm vi, root cause, thay đổi, các bước đã chạy, trạng thái từng bước, test/job URL và rủi ro còn lại.

## 7. Quy tắc dừng và mở rộng

1. Nếu bước đang chạy FAIL, dừng các bước phụ thuộc; không chạy tiếp để tạo một kết quả tổng hợp gây hiểu nhầm.
2. Nếu file không map được module, báo `UNMAPPED`; không mặc định gán vào TMS, shared hoặc bỏ qua.
3. Nếu cần chạy shared test, ghi dependency cụ thể và đường ảnh hưởng.
4. Nếu test chưa tồn tại, ghi `NO TESTS DEFINED` và tạo test trong phạm vi được giao khi khả thi.
5. Chỉ chạy full suite khi chủ đầu tư yêu cầu hoặc cổng hồi quy chung bắt buộc theo `CLAUDE.md`.
6. Không merge khi kiểm tra bắt buộc còn FAIL/UNMAPPED hoặc thiếu bằng chứng nghiệm thu. Không tự động Production deploy.

## 8. Áp dụng vào CI

CI phải phân loại theo hai tầng: (1) ứng dụng `admin` / `tms` / `shared database`; (2) module M01–M10. Mỗi test spec phải có ownership rõ ràng. Các file nguồn dùng chung phải được khai báo explicit dependency; file không có owner phải fail-closed. Không dùng một lệnh test tổng hợp làm bằng chứng rằng từng module đã được kiểm tra riêng.

Việc triển khai classifier và tách các lệnh test là thay đổi hạ tầng CI xuyên module; chỉ kiểm tra bộ classifier/workflow liên quan trong PR hạ tầng này. Khi áp dụng cho một PR sửa module thông thường, CI chỉ kích hoạt test tương ứng module và shared dependency thực sự bị tác động.
## 9. Trạng thái triển khai CI và khoảng trống đã biết

- Classifier phát hiện app scope, module owner và từ chối UNMAPPED đối với screen/E2E mới chưa có ownership. Mapping là explicit allowlist; không tự gán screen mới vào module gần giống tên.
- Các thay đổi ở screen đã được phân loại một số nhóm M01–M10; components/libs dùng chung hiện vẫn kích hoạt app-level checks vì chưa có dependency graph đủ tin cậy để gán riêng module. Không tuyên bố đã cô lập module cho các file shared đó.
- Unit test module chạy qua `.github/scripts/run-module-unit-tests.sh`. Module chưa có test được báo lỗi `NO TESTS DEFINED` và chặn nghiệm thu thay vì coi là PASS.
- E2E VeXeRe dùng spec riêng `web/e2e/vexere-date-dom.spec.ts`. Các luồng E2E khác hiện vẫn là app-level/shared smoke hoặc chưa có test module-specific; cảnh báo thiếu test không được ghi nhận thành PASS.
- Supabase migration/schema là shared database contract. Khi migration thay đổi, kiểm tra database rộng là có chủ đích vì cần dựng schema từ đầu; không chạy full migration chỉ vì một thay đổi screen module đã được phân loại riêng.
- Các test pgTAP hiện còn tập trung ở một suite chung. Chưa tuyên bố đã tách pgTAP theo module cho đến khi ownership của từng file SQL và lệnh chạy chọn lọc được xác minh.
- `web/package.json` không được tham chiếu test file không tồn tại. Script CI phải xác minh các đường dẫn test trước khi chạy để lỗi thiếu file không bị hiểu nhầm thành lỗi nghiệp vụ.

## 10. Điều kiện không được hiểu nhầm là hoàn tất

CI xanh chỉ chứng minh các job thực sự được chạy đã PASS. Nó không chứng minh module hoàn chỉnh nếu còn `NO TESTS DEFINED`, E2E chưa có, shared source chưa có ownership, hoặc các tiêu chí UI/bảo mật/hiệu năng chưa được đo. Báo cáo nghiệm thu phải nêu rõ từng khoảng trống.
