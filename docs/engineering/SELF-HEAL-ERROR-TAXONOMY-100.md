# TMS AI Self-Healing — Taxonomy 100 mã lỗi

## Mục đích và cách dùng

Taxonomy này chuẩn hóa việc phân loại lỗi kỹ thuật cho TMS AI Self-Healing. Mã SH chỉ là **nhãn phân loại**, không thay thế bằng chứng hoặc truy nguyên nguyên nhân gốc. Không được gán mã chỉ vì tên lỗi có vẻ giống nhau.

Mỗi incident/worker phải ghi tối thiểu:

- **Mã SH:** một mã phù hợp; nếu bằng chứng chưa đủ, ghi `UNCLASSIFIED` và nêu dữ liệu còn thiếu.
- **Severity:** P0 (khẩn cấp), P1 (cao), P2 (trung bình), P3 (thấp). Mức mặc định trong bảng chỉ là gợi ý; đánh giá lại theo tác động thực tế.
- **Bằng chứng:** workflow/job/run ID, log đã khử bí mật, test tái hiện, đường dẫn và dòng mã liên quan.
- **Phạm vi:** app (TMS tenant / Super Admin / Shared), module, dependency và môi trường.
- **Root cause + confidence:** nguyên nhân gốc và độ tin cậy; không đoán khi thiếu bằng chứng.
- **Remediation:** patch tối thiểu, lý do chọn cách sửa và nguy cơ còn lại.
- **Verification:** test gốc, test hồi quy liên quan, kết quả PASS/FAIL/SKIPPED và lý do.
- **Trạng thái:** detected, triaged, repairing, awaiting-verification, verified, blocked hoặc accepted-risk.

Chỉ ghi **fixed/retested** khi patch đã được kiểm tra và test liên quan PASS. Một lỗi chưa tái hiện được không được xem là đã sửa. Không tự merge, không triển khai Production, không thao tác dữ liệu nghiệp vụ tenant.

## Severity mặc định

- **P0:** nguy cơ mất dữ liệu, lộ bí mật, vượt tenant boundary hoặc gián đoạn nghiêm trọng.
- **P1:** chức năng trọng yếu hỏng, lỗi bảo mật cao hoặc cổng phát hành bị chặn.
- **P2:** lỗi chức năng/phạm vi hạn chế, có cách tránh tạm thời.
- **P3:** vấn đề nhỏ, cảnh báo hoặc cải tiến không chặn vận hành.

## 20 nhóm / 100 mã

### Nhóm 01 — GitHub Actions và CI workflow

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH001 | Workflow YAML hoặc expression không hợp lệ | P1 |
| SH002 | Required check bị thiếu, đổi tên hoặc không được kích hoạt | P1 |
| SH003 | Job dependency/needs tạo deadlock hoặc bỏ qua sai | P2 |
| SH004 | Workflow permission quá rộng hoặc thiếu quyền tối thiểu | P1 |
| SH005 | Concurrency/cancel policy gây chạy trùng hoặc hủy nhầm | P2 |

### Nhóm 02 — Build, compiler và toolchain

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH006 | Cài dependency thất bại hoặc dependency tree không nhất quán | P2 |
| SH007 | Compiler/transpiler báo lỗi cú pháp hoặc kiểu | P2 |
| SH008 | Bundler không resolve được module, asset hoặc alias | P2 |
| SH009 | Phiên bản Node/Deno/compiler không tương thích | P2 |
| SH010 | Artifact build thiếu, sai nội dung hoặc sai output directory | P1 |

### Nhóm 03 — TypeScript, JavaScript và chất lượng mã

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH011 | Type mismatch làm hỏng contract dữ liệu | P2 |
| SH012 | Import/export hoặc symbol không tồn tại | P2 |
| SH013 | Lint/format/static check thất bại | P3 |
| SH014 | Ép kiểu không an toàn che lỗi runtime | P2 |
| SH015 | Circular dependency hoặc thứ tự khởi tạo module lỗi | P2 |

### Nhóm 04 — Unit và integration test

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH016 | Unit test tái hiện lỗi logic trong một hàm/module | P2 |
| SH017 | Integration test thất bại giữa các thành phần | P1 |
| SH018 | Test flaky, kết quả không ổn định giữa các lần chạy | P2 |
| SH019 | Fixture/mock/test environment không khớp contract thật | P2 |
| SH020 | Thiếu regression test cho lỗi đã biết hoặc đường đi quan trọng | P2 |

### Nhóm 05 — E2E và trình duyệt

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH021 | Selector hoặc locator không còn khớp giao diện | P2 |
| SH022 | Điều hướng, deep link hoặc route browser sai | P1 |
| SH023 | Race condition giữa render, network và thao tác người dùng | P2 |
| SH024 | Lỗi responsive, viewport hoặc accessibility làm chặn thao tác | P2 |
| SH025 | Console error, browser crash hoặc uncaught exception | P1 |

### Nhóm 06 — Giao diện và trạng thái ứng dụng

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH026 | Route hoặc màn hình không được đăng ký đúng | P2 |
| SH027 | Component render crash hoặc boundary không xử lý lỗi | P1 |
| SH028 | Form validation, submit hoặc error feedback sai | P2 |
| SH029 | State bị lệch giữa component, cache và server response | P2 |
| SH030 | Lỗi theme, dark mode, layout hoặc tương tác mobile | P3 |

### Nhóm 07 — Authentication và phiên đăng nhập

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH031 | Đăng nhập thất bại dù thông tin xác thực hợp lệ | P1 |
| SH032 | Token hết hạn/refresh không đúng hoặc mất phiên | P1 |
| SH033 | OIDC issuer, audience, subject hoặc workflow identity không khớp | P1 |
| SH034 | OAuth callback/redirect sai hoặc có nguy cơ open redirect | P1 |
| SH035 | Logout hoặc thu hồi phiên không có hiệu lực | P1 |

### Nhóm 08 — RBAC, RLS và cô lập tenant

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH036 | Truy vấn có nguy cơ đọc/ghi chéo tenant | P0 |
| SH037 | Vai trò được cấp thiếu hoặc thừa quyền | P1 |
| SH038 | RLS policy chặn nhầm hoặc để lộ bản ghi | P0 |
| SH039 | Phạm vi chi nhánh/phòng vé không được áp dụng nhất quán | P1 |
| SH040 | Platform Admin vượt quyền vào dữ liệu vận hành tenant | P0 |

### Nhóm 09 — Database và migration

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH041 | Migration SQL lỗi cú pháp hoặc không chạy lặp an toàn | P1 |
| SH042 | Schema drift giữa môi trường hoặc giữa migration và runtime | P1 |
| SH043 | Index, constraint hoặc foreign key gây lỗi dữ liệu | P1 |
| SH044 | Transaction deadlock, lock kéo dài hoặc rollback lỗi | P1 |
| SH045 | Thứ tự migration/dependency không đúng | P1 |

### Nhóm 10 — RPC và Edge Functions

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH046 | RPC không tồn tại hoặc signature không khớp | P1 |
| SH047 | Edge Function exception hoặc response không hợp lệ | P1 |
| SH048 | Edge Function timeout hoặc vượt giới hạn tài nguyên | P2 |
| SH049 | Input validation thiếu, sai hoặc không fail-closed | P1 |
| SH050 | RPC/Edge xử lý không idempotent, tạo thao tác trùng | P1 |

### Nhóm 11 — API và kết nối mạng

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH051 | HTTP status hoặc response contract không đúng | P2 |
| SH052 | Rate limit hoặc quota gây gián đoạn | P2 |
| SH053 | Timeout/retry/backoff không phù hợp | P2 |
| SH054 | Pagination/cursor làm thiếu hoặc lặp dữ liệu | P2 |
| SH055 | API schema/version mismatch giữa producer và consumer | P1 |

### Nhóm 12 — Storage và tệp

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH056 | Bucket policy hoặc quyền object sai | P1 |
| SH057 | Upload/download thất bại hoặc URL ký không hợp lệ | P2 |
| SH058 | Metadata và nội dung tệp không nhất quán | P2 |
| SH059 | Encoding, parsing hoặc chuyển đổi tệp làm hỏng nội dung | P2 |
| SH060 | Retention/cleanup xóa nhầm hoặc giữ tệp quá hạn | P1 |

### Nhóm 13 — Hiệu năng và tài nguyên

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH061 | Query chậm hoặc thiếu index | P2 |
| SH062 | Memory leak hoặc memory growth bất thường | P1 |
| SH063 | CPU saturation hoặc vòng lặp tính toán quá mức | P1 |
| SH064 | Payload/file quá lớn làm nghẽn xử lý | P2 |
| SH065 | N+1 query hoặc gọi dịch vụ lặp không cần thiết | P2 |

### Nhóm 14 — Runtime và tính sẵn sàng

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH066 | Health check thất bại hoặc endpoint không phản hồi | P1 |
| SH067 | Worker bị treo, mất heartbeat hoặc không tiến triển | P1 |
| SH068 | Process crash/restart loop | P1 |
| SH069 | Dịch vụ phụ thuộc mất kết nối hoặc unavailable | P2 |
| SH070 | Hệ thống degraded nhưng chưa hoàn toàn unavailable | P2 |

### Nhóm 15 — Bảo mật ứng dụng và bí mật

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH071 | Secret/private key/credential có dấu hiệu bị lộ | P0 |
| SH072 | SQL/command/template injection | P0 |
| SH073 | XSS hoặc HTML injection | P1 |
| SH074 | CSRF hoặc thiếu kiểm tra origin trong luồng nhạy cảm | P1 |
| SH075 | Path traversal, unsafe deserialization hoặc truy cập tệp trái phép | P0 |

### Nhóm 16 — Dependency và supply chain

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH076 | Dependency trực tiếp có advisory nghiêm trọng | P1 |
| SH077 | Dependency bắc cầu có advisory nghiêm trọng | P1 |
| SH078 | Lockfile/integrity/checksum không khớp | P1 |
| SH079 | Package không rõ nguồn gốc hoặc có dấu hiệu bị chiếm quyền | P0 |
| SH080 | Nâng phiên bản gây breaking change hoặc regression | P2 |

### Nhóm 17 — Environment và cấu hình

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH081 | Thiếu biến môi trường bắt buộc | P1 |
| SH082 | Giá trị biến môi trường sai định dạng hoặc sai loại | P1 |
| SH083 | Cấu hình trỏ nhầm app/project/environment | P0 |
| SH084 | Feature flag hoặc tenant setting không đồng bộ | P2 |
| SH085 | Configuration drift giữa preview, staging và production | P1 |

### Nhóm 18 — Logging, tracing và audit

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH086 | Thiếu log có cấu trúc cho lỗi cần truy nguyên | P3 |
| SH087 | Log chứa secret hoặc dữ liệu cá nhân không cần thiết | P0 |
| SH088 | Thiếu correlation ID/trace ID giữa các bước | P2 |
| SH089 | Alert threshold gây báo động giả hoặc bỏ sót | P2 |
| SH090 | Thiếu audit event cho thao tác quản trị nhạy cảm | P1 |

### Nhóm 19 — Scheduler, concurrency và retry

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH091 | Timezone, lịch hoặc cửa sổ chạy cron sai | P2 |
| SH092 | Scheduler tạo nhiều lượt chạy trùng một slot | P1 |
| SH093 | Race condition giữa worker, request hoặc state transition | P1 |
| SH094 | Retry vô hạn hoặc vòng tự sửa không có giới hạn | P0 |
| SH095 | Lock/claim hết hạn hoặc worker bị claim trùng | P1 |

### Nhóm 20 — Release, deploy và rollback

| Mã | Dấu hiệu phân loại | Mức mặc định |
|---|---|---|
| SH096 | Artifact/deploy target trỏ nhầm app hoặc môi trường | P0 |
| SH097 | Asset/cache/version mismatch sau phát hành | P2 |
| SH098 | Post-deploy health/acceptance check thất bại | P1 |
| SH099 | Không có đường rollback an toàn hoặc rollback không hiệu lực | P1 |
| SH100 | Hành động vượt phê duyệt, branch protection hoặc Production boundary | P0 |

## Quy tắc an toàn và nghiệm thu

1. Xác minh bằng log/test/metadata có thể truy nguyên; không suy luận từ một thông báo chung.
2. Phân loại đúng app và module từ ownership manifest; không kéo test module ngoài phạm vi.
3. Không đọc hoặc sửa dữ liệu nghiệp vụ tenant. Không đọc/ghi secret để chứng minh phát hiện; chỉ ghi loại credential, đường dẫn và vị trí đã khử nội dung.
4. Mỗi lần sửa dùng nhánh cô lập, giới hạn vòng/thời gian/tài nguyên; chống dispatch trùng và vòng lặp vô hạn.
5. Sau sửa, chạy lại test gốc và regression liên quan; quét lại tệp đã sửa và so sánh finding trước/sau.
6. Giữ lại finding chưa giải quyết; không xóa cảnh báo, hạ severity hoặc bỏ test để tạo PASS.
7. Không tự merge PR, không Production deploy, không destructive migration hoặc thao tác Production data.
8. Khi thiếu quyền, thiếu bằng chứng, kết quả quét không đầy đủ hoặc cùng nguyên nhân thất bại hai lần, dừng an toàn và ghi blocker.
