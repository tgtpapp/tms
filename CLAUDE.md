# CLAUDE.md – Quy tắc bắt buộc của dự án TMS

Tệp này là "hiến pháp" của dự án. Mọi phiên làm việc phải đọc và tuân theo. Tài liệu thiết kế gốc (Giai đoạn 1, đã phê duyệt 14/11/2026): xem `docs/README.md`.

## 1. Cách làm việc với chủ đầu tư

- Trao đổi bằng tiếng Việt, ngắn gọn, không báo cáo dài. Khi được giao sửa, ưu tiên bắt tay làm ngay; không hỏi lại những điều đã rõ.
- **Làm trực tiếp trên nhánh `main`:** khi chủ đầu tư ra lệnh sửa hoặc bổ sung chức năng, thực hiện thay đổi trực tiếp trên `main`, commit và push lên GitHub ngay sau khi hoàn thành phần sửa. Không tự tạo branch/PR, không chờ chủ đầu tư duyệt merge, không chuyển việc sang vòng PR nếu chủ đầu tư không yêu cầu.
- **Ưu tiên vòng phản hồi thực tế nhanh:** mục tiêu là để chủ đầu tư kiểm tra ngay trên bản được triển khai từ `main` (theo pipeline hiện có). Không giữ code chỉ vì chưa chạy lại toàn bộ bộ test hoặc vì các kiểm tra không liên quan. Không tự ý trì hoãn việc push để chạy đi chạy lại cùng một bộ test.
- **Kiểm tra đúng phạm vi:** trước khi push, thực hiện kiểm tra nhanh, trực tiếp liên quan đến phần vừa sửa (ví dụ typecheck/build hoặc test mục tiêu nếu phù hợp). Sau khi push, theo dõi kết quả deploy/checks hiện có. Nếu chủ đầu tư phát hiện lỗi, sửa đúng lỗi đó, push bản sửa tiếp theo để chủ đầu tư kiểm tra lại; không bắt đầu lại từ đầu và không chạy lại toàn bộ test suite nếu không có lý do kỹ thuật cụ thể.
- **Không lặp vòng kiểm thử hình thức:** không yêu cầu nhiều AI/agent review lại cùng một nội dung, không chạy lại test đã PASS trên cùng commit, không làm lại chức năng đã hoàn thành. Chỉ chạy lại kiểm tra bị ảnh hưởng khi có thay đổi mới hoặc lỗi có bằng chứng.
- **Báo cáo trung thực, ngắn gọn:** nêu commit, trạng thái push/deploy và lỗi còn tồn tại. Phân biệt rõ đã push, đã deploy, đã kiểm tra và chưa kiểm tra; tuyệt đối không tuyên bố thành công khi chưa có bằng chứng.
- **Giới hạn an toàn bắt buộc:** chủ động sửa lỗi bảo mật dữ liệu, RLS/RBAC, xác thực, phân quyền và cách ly tenant như các lỗi kỹ thuật bình thường; được phép sửa đồng bộ nhiều file, schema, policy, RPC và API contract nếu đó là phần trực tiếp cần thiết để khắc phục cùng nguyên nhân gốc. Không dừng chỉ vì phạm vi liên quan bảo mật rộng hoặc từ 3 file trở lên. Trước khi sửa phải nêu root cause, phạm vi và phương án; bổ sung kiểm thử truy cập chéo tenant và hồi quy. Vẫn không tự ý chạy migration trên Production, xóa/sửa dữ liệu Production, làm lộ/đưa secret vào code, hoặc thực hiện thao tác phá hủy/không thể hoàn tác; các thao tác đó phải có phương án an toàn và chủ đầu tư xác nhận khi cần.
- Không tự ý mở rộng phạm vi ngoài yêu cầu. Nếu phát hiện vấn đề liên quan trực tiếp khiến bản sửa không thể hoạt động an toàn, xử lý phần tối thiểu cần thiết; việc ngoài phạm vi thì báo ngắn gọn để chủ đầu tư quyết định.
- Suy nghĩ như chuyên gia nghiệp vụ vận tải Việt Nam; chủ động phát hiện và nêu rủi ro thực tế, nhưng không biến việc góp ý thành lý do trì hoãn các sửa đổi thông thường.

## 2. Công nghệ đã chốt

- TypeScript cho mọi phần.
- Giao diện: React + Vite trong `web/`, đăng lên Cloudflare Pages.
- Dữ liệu: Supabase (PostgreSQL, Auth, Storage, Realtime). **Không có máy chủ NestJS.**
- Logic ghế / tiền / phân quyền: hàm PostgreSQL (RPC) trong `supabase/migrations/`.
- Webhook và tích hợp ngoài: Supabase Edge Functions trong `supabase/functions/`.
- Việc định kỳ (nhả ghế hết hạn, sao lưu): `pg_cron`.
- Bản chạy thật: Supabase Free (Singapore). Bản thử + sao lưu đêm: Neon Free (Singapore).

## 3. Hạ tầng chỉ đổi bằng cấu hình

- Không viết cứng địa chỉ máy chủ, khóa, tên miền, tên nhà xe, tên tuyến, giá… trong code.
- Giao diện đọc cấu hình từ biến môi trường `VITE_*` (xem `web/.env.example`), qua một chỗ duy nhất `web/src/config.ts`.
- Chỉ dùng tính năng có ở cả Supabase Cloud lẫn Supabase tự cài, để có thể chuyển sang VPS mà không sửa code.
- Cấu trúc database chỉ thay đổi bằng migration trong `supabase/migrations/`, chạy lại được trên máy mới.
- Khóa bí mật (`service_role`, mật khẩu DB, chuỗi kết nối Neon) **không bao giờ** nằm trong kho code hay trình duyệt. Chỉ đặt trong secret của GitHub / Supabase / Cloudflare.

## 4. Đa nhà xe (multi-tenant) – không được vi phạm

- Mọi bảng nghiệp vụ có `tenant_id uuid not null`; mọi index bắt đầu bằng `tenant_id`.
- Khóa ngoại giữa bảng nghiệp vụ là khóa kép `(tenant_id, x_id)`.
- Bật `ENABLE ROW LEVEL SECURITY` trên mọi bảng tenant (không dùng FORCE: hàm SECURITY DEFINER của chủ bảng cần đọc/ghi để kiểm tra quyền; app không bao giờ kết nối bằng chủ bảng). Policy xác định nhà xe từ phiên đăng nhập (`auth.uid()` → `app.current_tenant_id()`), không bao giờ từ tham số client.
- Bảng mới không tự mở cho API; cấp quyền tường minh cho `authenticated` **và** `service_role` (project thật tắt tự cấp quyền; không dựa vào quyền mặc định của Supabase local).
- Trình duyệt **không được** INSERT/UPDATE/DELETE trực tiếp bảng ghế và bảng tiền; chỉ qua hàm RPC có kiểm tra quyền.
- Hàm mới trong schema public: `revoke execute ... from public, anon, authenticated` rồi GRANT tường minh. Hàm nội bộ đặt tên `svc_*`, chỉ GRANT cho `service_role`.
- Truy cập sai tenant phải trả "không tìm thấy". Mỗi module mới phải có kiểm thử truy cập chéo tenant.
- Super Admin chỉ tạo nhà xe mới (và Chủ nhà xe khi nhà xe chưa có Chủ); không can thiệp, không xem dữ liệu bên trong nhà xe (Luật BVDLCN 91/2025: nền tảng là bên xử lý dữ liệu).
- Người dùng luôn xem được dữ liệu của chính mình, không xem được của người khác.

## 5. Ghế và tiền

- Một kho ghế duy nhất (`seat_inventory`) cho mọi kênh; giữ ghế bằng UPDATE có điều kiện trong transaction; ràng buộc EXCLUDE chống chồng chặng.
- Bán vé theo chặng: bật. Giữ ghế: quầy 5 phút, online/QR 15 phút (cấu hình được).
- Ghế dành cho Vexere tự nhả cho quầy trước giờ chạy (mặc định 2 tiếng, cấu hình được).
- Mọi API ghi có `Idempotency-Key`; webhook thanh toán chống lặp bằng UNIQUE event id.
- Tiền ghi bằng sổ cái kép, chỉ INSERT; sai thì bút toán đảo. Không sửa / xóa giao dịch tài chính.
- Không gộp tiền vé (doanh thu nhà xe) với hoa hồng / phí nền tảng.

## 6. Nghiệp vụ vận tải

- Chuyến hợp lệ chỉ khi đủ: giờ chạy + xe + lái xe.
- Vận tải hợp đồng là phân hệ riêng: không bán vé lẻ, không thu tiền theo từng khách.
- Không tự động xóa dữ liệu điều hành (giờ trống…) của tuyến khác.
- Tính năng giấy tờ cũ phải có nút ẩn/hiện giấy tờ cũ.
- Thông báo trong app tự ẩn sau khi đã báo.
- Điểm pháp lý chưa chắc chắn ghi rõ "cần xác minh"; không khẳng định tuân thủ khi chưa có căn cứ.

## 7. Chất lượng

- Mỗi thay đổi: chọn kiểm tra theo phạm vi và mức rủi ro; `npm run check` trong `web/` (typecheck + build) là kiểm tra nhanh mặc định cho thay đổi frontend. CI không mặc định chạy lại toàn bộ ở mọi lần sửa PR; áp dụng đầy đủ **CI Selective Execution** tại mục 12. Riêng push/merge vào `main`, release/tag và ứng viên triển khai Production phải chạy full pipeline theo mục 12.
- Không có nút bấm giả, không dùng dữ liệu demo thay nghiệp vụ thật.
- Giao diện ưu tiên dễ dùng cho nhân viên, chạy tốt trên điện thoại.

## 8. Cấp số văn bản (không trùng số, dùng lại số trống)

Áp dụng cho mọi loại văn bản trong mod Văn bản: mẫu có sẵn, mục "TỰ SOẠN TỪ FILE WORD / AI", và mọi loại thêm sau này.

- **Số văn bản** có dạng `NNN/năm/MÃ-TGTP` (mã: QĐ, CV, TB, QDTV, HDBX, KH, GX, NQ…). Bộ đếm theo nhà xe × mã × năm.
- **Lấy số nhỏ nhất còn trống** trong dãy, không tăng dần từ số lớn nhất. Ví dụ đang có 001, 003: văn bản mới lấy 002; nếu không có lỗ trống thì mới tăng lên 004.
- **Số của văn bản đã xóa được cấp lại.** Văn bản hiệu lực không bao giờ trùng số: ràng buộc duy nhất chỉ áp dụng cho trạng thái `hieu_luc`.
- **Chỉ hàm `public.save_official_doc` cấp số**, qua `app.next_free_doc_seq` (khóa advisory theo nhà xe × mã × năm, trong cùng giao dịch, nên hai người cấp cùng lúc không bị trùng).
  - Không tính số ở trình duyệt, không dùng `max + 1` ở giao diện.
  - Không dùng `app.next_doc_no` cho văn bản (hàm này chỉ dành cho hợp đồng).
- **Sửa văn bản không đổi số và mã.** Không đổi năm: ngày ký khác năm phải xóa rồi soạn mới.
- **Xóa hẳn** (`delete_official_doc`) là cách duy nhất bỏ văn bản. Dòng bị xóa, số trống ngay và được cấp lại. Không có trạng thái "đã hủy" (chủ đầu tư chọn xóa hẳn, 2026-12-04).
- **Hợp đồng lao động (HDLD, HDTX)** dùng bộ đếm tăng dần `app.next_doc_no`, không tái sử dụng số. Đây là ngoại lệ đã ghi trong migration `20261203100000`; đổi cách này cần chủ đầu tư duyệt.
- **Quy định khi thêm loại văn bản hoặc mẫu mới vào mod Văn bản:**
  1. Thêm mã vào `v_code` của `save_official_doc`, vào ràng buộc `official_docs_code_check`; thêm mẫu vào `official_docs_template_check`. Làm bằng migration mới trong `supabase/migrations/`.
  2. Mọi đường lưu đi qua `save_official_doc`. Không `INSERT` trực tiếp vào `official_docs`.
  3. Không tự chế cách đánh số riêng.
  4. Có kiểm thử pgTAP cho: cấp số, xóa ở giữa rồi cấp lại, xóa ở giữa rồi cấp lại (mẫu: `supabase/tests/database/63_xoa_van_ban.test.sql`).
- **AI (`doc-writer`) không tự cấp số và không tự lưu.** Người soạn xem lại rồi mới lưu.
- **Migration không đổi số đã cấp** của văn bản hiện có.

## 9. Số liệu (áp dụng toàn app)

1. Cấm tự nhẩm, ước lượng hay bịa số. Mọi tổng, đếm, thống kê, phần trăm, chênh lệch phải tính từ dữ liệu nguồn bằng hàm code rõ ràng (`web/src/lib/figures.ts`: `toNumber`, `sumBy`, `reconcile`, `formatVnd`).
2. Tách hai lớp: lớp tính toán trả con số và chi tiết; giao diện và câu chữ chỉ đọc giá trị đã tính, không viết thêm con số hay tự tính lại.
3. Mọi luồng lọc, gộp, thêm, sửa, xóa, tổng hợp phải đối chiếu được: đầu vào = đã xử lý + bỏ qua; đầu ra = đã xử lý. Không khớp hoặc thiếu trường bắt buộc thì báo rõ, không hiện số mập mờ.
4. Chuẩn hóa số trước khi cộng, trừ, so sánh. Điều kiện lọc (ngày, trạng thái, tuyến, vai trò, mã) viết một lần và dùng chung giữa các màn hình.
5. Kiểm thử đơn vị cho hàm tính toán chạy bằng `npm run test:unit`. Thay đổi cách tính phải có ca kiểm thử đi kèm.

## 12. CI SELECTIVE EXECUTION – Tối ưu CI nhưng không giảm an toàn (bắt buộc)

**Mục tiêu:** rút ngắn thời gian phản hồi bằng cách chỉ chạy lại các job thực sự bị ảnh hưởng, nhưng không bỏ required checks, kiểm tra bảo mật hoặc cổng phát hành.

### 12.1. Bảo vệ required checks và ci-gate
- Tuyệt đối không làm yếu branch protection/ruleset, xóa required checks hoặc đổi điều kiện bảo vệ chỉ để né job chậm/lỗi.
- Khi workflow có lọc job theo đường dẫn/phạm vi và có job con có thể `skipped`, phải có job tổng hợp cuối cùng (ví dụ `ci-gate`) chạy với `if: always()`, phụ thuộc vào các job liên quan và đánh giá kết quả thực tế.
- Gate phải FAIL nếu bất kỳ job bắt buộc/đã được chọn nào có kết quả `failure` hoặc `cancelled`; chỉ chấp nhận `skipped` khi bộ lọc phạm vi đã xác định rõ job đó không liên quan và chính sách cho phép bỏ qua. Không coi `skipped` là PASS mặc định.
- Nếu workflow hiện tại chưa có cơ chế gate phù hợp, không tự ý bật lọc khiến required check biến mất hoặc bị pending. Trước hết phải thiết kế gate tương thích với trạng thái required checks hiện hành; không tự đoán tên job hoặc thay đổi branch protection.
- Ưu tiên một workflow duy nhất dùng `dorny/paths-filter` hoặc cơ chế `git diff` tương đương để phân loại phạm vi; tránh nhiều workflow `on.pull_request.paths` độc lập làm trạng thái PR khó dự đoán. Chỉ triển khai khi phù hợp cấu trúc workflow hiện có.

### 12.2. Quyết định chạy lại
1. **Chỉ lỗi hạ tầng/flaky, không có diff code/config/dependency:** chỉ rerun job thất bại hoặc bị gián đoạn; không rerun toàn pipeline.
2. **Có commit sửa code/test/config/dependency:** chạy lại mọi job có path filter khớp file thay đổi và mọi job phụ thuộc file dùng chung bị ảnh hưởng. Không rerun job không liên quan nếu không có dependency kỹ thuật.
3. **Push/merge vào `main`, release/tag hoặc kiểm tra ứng viên Production:** luôn chạy full pipeline; không áp dụng selective skip để rút gọn pipeline ở cổng này.
4. Không chạy lại job đã PASS trên cùng commit nếu không có thay đổi đầu vào hoặc bằng chứng cho thấy kết quả không còn hợp lệ. Khi có commit mới, đánh giá theo diff của commit mới và dependency liên quan.

### 12.3. Path filter phải đầy đủ
Mỗi job filter phải bao gồm thư mục riêng của job và mọi dependency dùng chung mà job tiêu thụ, tối thiểu xem xét:
- Code/package dùng chung: `shared/**`, `packages/**` và các thư mục shared thực tế của repo.
- Manifest/lockfile: `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `requirements.txt`, `go.mod` và manifest thực tế có liên quan.
- Container/hạ tầng/CI: `Dockerfile*`, `docker-compose*`, `.github/workflows/**`, `.gitlab-ci.yml` và script cấu hình/build/deploy được job sử dụng.
- Database: `supabase/migrations/**`, schema, seed, generated types và policy/test DB nếu service/job phụ thuộc chúng.
- Config, tsconfig, bundler, test setup, reusable workflow/action và file môi trường mẫu nếu chúng ảnh hưởng đến job.
Không thêm đường dẫn phỏng đoán cho repo: phải kiểm tra cấu trúc và dependency thực tế trước khi sửa filter. Nếu không chắc phạm vi ảnh hưởng, chọn chạy job rộng hơn thay vì bỏ sót.

### 12.4. GitHub Actions
- Ưu tiên một workflow có classifier output theo scope; job downstream dùng `needs` và điều kiện tường minh như `outputs.<scope> == 'true'`.
- Có `ci-gate` duy nhất làm required status check khi job con có thể `skipped`; gate phải đọc kết quả tất cả job liên quan và áp dụng allowlist skip rõ ràng.
- Không đặt path filter ở cấp workflow cho workflow đang là required check nếu việc bỏ qua workflow có thể để check pending. Giữ workflow/gate luôn được kích hoạt và lọc ở cấp job khi phù hợp.
- Giữ nguyên cache, secrets, permissions, matrix, runner và cấu trúc hiện có trừ khi thay đổi là cần thiết để sửa lỗi đúng nguyên nhân. Không tự phát minh job name, action SHA, runner hoặc secret.

### 12.5. GitLab CI
- Dùng `rules:changes` trên từng job và khai báo rõ cả đường dẫn riêng lẫn shared/config/dependency paths.
- Có rule override để chạy đầy đủ job trên default branch và release/tag theo cấu trúc biến thực tế của repo (ví dụ `$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH` hoặc tag).
- Không để rules khiến job bảo vệ bắt buộc biến mất khỏi pipeline phát hành.

### 12.6. Báo cáo CI
Sau mỗi lần thay đổi workflow/filter hoặc xử lý CI, báo cáo ngắn gọn:
- Job nào được chạy theo scope và vì sao.
- Shared/config/migration paths nào đã được bổ sung vào filter.
- Job nào được `skipped` và căn cứ cho phép skip.
- Kết quả gate và trạng thái từng job quan trọng: `success`, `failure`, `cancelled`, `skipped`, `in_progress`.
- Các full-run gate còn giữ lại trên `main`/release/Production.
Không báo CI PASS khi gate chưa hoàn tất hoặc có job bắt buộc chưa đạt.

## 15. ROOT-CAUSE ONLY – Dọn lỗi dây chuyền (bắt buộc)

**Mục tiêu:** sửa đúng nguyên nhân gốc, không che triệu chứng, không tạo thêm lỗi ở tầng khác. Mục này bổ sung mục 14 ZERO-DRIFT EDITING; mục 12 tiếp tục quyết định mức kiểm thử theo rủi ro.

1. **Không chữa triệu chứng:** không thêm `try/catch` để nuốt lỗi, không dùng `any`, `@ts-ignore` hoặc giá trị mặc định giả như `|| ""`, `?? []` chỉ nhằm làm biến mất báo lỗi. Các cấu trúc này vẫn được phép khi có lý do nghiệp vụ/kỹ thuật rõ ràng, xử lý lỗi minh bạch và không che mất trạng thái sai. Phải truy nguyên dữ liệu hoặc luồng điều khiển gây lỗi và sửa tại nguồn.
2. **Ưu tiên tầng thấp nhất có lỗi:** kiểm tra theo thứ tự Database/Schema/RLS/API contract → Types/Interfaces/Hooks/Services/Utils dùng chung → UI/Components/Layout. Chỉ sửa tầng thấp nhất thực sự có nguyên nhân gây lỗi; xác minh tầng đó trước khi thay đổi tầng phụ thuộc. Không mặc định lỗi hiển thị là lỗi UI nếu nguyên nhân nằm ở dữ liệu hoặc hợp đồng API.
3. **Phân biệt lỗi độc lập và lần thử của cùng một lỗi:** trong một đợt nghiệm thu, được phép lập danh sách và gom xử lý nhiều lỗi độc lập thuộc cùng deliverable theo mục 18; mỗi lỗi phải có root cause, phạm vi và lịch sử thử riêng. Với cùng một lỗi gốc, không tạo nhiều bản vá nối tiếp hoặc thử lại cùng giả thuyết. Có thể sửa nhiều dòng/nhiều file nếu chúng trực tiếp cấu thành cùng một nguyên nhân gốc; không được tách giả tạo thành một file duy nhất rồi để luồng vẫn sai.
4. **Báo cáo đúng 3 ý trước khi sửa code:** (a) Nguyên nhân gốc: file/dòng hoặc vị trí và vì sao sai; (b) Phạm vi ảnh hưởng: caller/callee, hàm hoặc file liên quan trực tiếp; (c) Cách sửa ít chạm nhất: nội dung sẽ đổi và hành vi/hợp đồng sẽ giữ nguyên. Được phép sửa từ 3 file trở lên và thay đổi schema/API contract khi các thay đổi đó trực tiếp cần thiết để khắc phục lỗi bảo mật dữ liệu, RLS/RBAC, auth hoặc tenant isolation cùng nguyên nhân gốc. Không chạy migration Production hay thay đổi dữ liệu Production. Với thay đổi nhiều lớp, phải ghi rõ dependency, kiểm thử bảo mật và phương án rollback trước khi sửa.
5. **Zero Regression Check:** sau khi sửa, rà lại caller/callee trực tiếp, diff, kiểu dữ liệu và các luồng dùng chung bị ảnh hưởng. Chạy kiểm tra mục tiêu phù hợp; nhắc và thực hiện typecheck/build toàn cục khi môi trường cho phép để xác nhận lỗi tổng thể giảm hoặc không phát sinh lỗi mới ở file khác. Nếu không chạy được, nêu rõ lệnh nào chưa chạy và lý do; không được tuyên bố đã đạt.
6. **Không phá vỡ quy trình an toàn hiện hành:** quy tắc này không cho phép bỏ qua kiểm tra chuyên biệt về DB, RLS, auth, secrets, tiền/vé hoặc tenant isolation. Khi có lỗi bảo mật dữ liệu, thay đổi quyền/schema/API hoặc ảnh hưởng diện rộng, chủ động sửa nếu thuộc cùng nguyên nhân gốc và không đụng dữ liệu Production. Chỉ xin xác nhận trước thao tác phá hủy/không thể hoàn tác, chạy migration Production hoặc xử lý secret nhạy cảm. Giữ nguyên các kiểm thử chuyên biệt về DB, RLS, auth, secrets, tiền/vé và tenant isolation.

7. **Loop breaker – tối đa hai lần thử cho cùng một lỗi gốc:**
   - **Lần 1:** chỉ sửa khi đã có bằng chứng đủ xác định nguyên nhân gốc; ghi lại giả thuyết, bằng chứng và thay đổi dự kiến.
   - **Lần 2:** chỉ được tiếp tục khi có bằng chứng mới làm thay đổi hoặc củng cố chẩn đoán; phải nêu rõ điểm khác với lần 1. Không lặp lại cùng một cách sửa hoặc thêm workaround để che kết quả.
   - **Dừng bắt buộc:** nếu lần 2 vẫn không giải quyết được lỗi, hoặc bản sửa làm phát sinh lỗi dây chuyền, dừng chỉnh sửa lỗi đó. Báo các giả thuyết và lần thử đã thực hiện, đề xuất rollback/revert về checkpoint ổn định gần nhất và tạo reproduction case tối thiểu để cô lập nguyên nhân. Chỉ tiếp tục sau khi có chẩn đoán/bằng chứng mới và phạm vi được xác nhận.
   - Giới hạn này tính theo từng lỗi gốc, không cấm xử lý các lỗi độc lập khác trong cùng đợt nghiệm thu theo mục 18. Không tính việc đọc code, thu thập log, tái hiện lỗi hoặc xác minh một giả thuyết mới là một lần sửa nếu chưa thay đổi code.

8. **Đầu ra bắt buộc khi sửa lỗi:** trước khi viết code, báo ngắn gọn (a) root cause và bằng chứng/vị trí; (b) files/functions và luồng caller/callee bị ảnh hưởng; (c) patch tối thiểu dự kiến và hợp đồng/hành vi cần giữ nguyên. Sau khi sửa, báo (d) danh sách file đã chạm và diff/patch cụ thể; (e) regression risk và kiểm tra đã chạy/chưa chạy, kết quả PASS/FAIL/NOT RUN. Nếu chưa đủ bằng chứng, ghi rõ chưa xác nhận và không bịa tên file, cột, API hoặc nội dung patch.

**Nguyên tắc tốc độ:** báo cáo 3 ý ngắn, chỉ xử lý một nguyên nhân gốc trong một lượt, không lặp lại phân tích đã có bằng chứng và không chạy full test suite cho thay đổi nhỏ không liên quan.

## 17. Tự động dự phòng nhà cung cấp AI miễn phí trong ứng dụng TMS (bắt buộc)

- Mục tiêu: ứng dụng TMS phải tận dụng Gemini tối đa cho các nghiệp vụ AI phù hợp, đồng thời tự động tiếp tục công việc khi một key/model/provider hết quota, bị rate-limit hoặc tạm thời không khả dụng.
- **Thứ tự dự phòng:** (1) thử key Gemini đang được tenant cấu hình; (2) tự chuyển sang key Gemini dự phòng khác đã được tenant đó khai báo và cho phép; (3) nếu Gemini vẫn không khả dụng, tự chọn nhà cung cấp AI khác có gói miễn phí và hỗ trợ đúng tác vụ (văn bản, phân tích, OCR, tạo/chỉnh sửa ảnh...). Khi quota hồi phục, có thể tự ưu tiên quay lại Gemini theo health check/cooldown.
- **Miễn phí tuyệt đối:** chỉ được gọi model/API nằm trong hạn mức miễn phí thực tế. Không dùng thử trả phí, credit trả phí, billing tự động, gói nâng cấp, vượt quota tính phí hoặc endpoint có thể phát sinh chi phí. Không tạo chi phí dù chỉ một request. Nếu không còn provider miễn phí phù hợp, dừng an toàn và báo rõ; tuyệt đối không âm thầm chuyển sang dịch vụ trả phí.
- **Tự động, không cần người dùng đổi thủ công:** việc phát hiện quota/rate-limit/lỗi tạm thời, chọn provider dự phòng, cooldown, health check và quay lại provider ưu tiên phải do backend/orchestrator xử lý. Giao diện hiển thị provider/model đang chạy và thông báo dễ hiểu; không bắt người dùng tự đổi key hoặc gửi lại yêu cầu nếu có thể tiếp tục an toàn.
- **Không vượt rào quota:** chỉ xoay vòng giữa các key hợp pháp đã được chủ sở hữu cấu hình/ủy quyền; không tạo tài khoản/key hàng loạt, không né giới hạn theo cách vi phạm điều khoản nhà cung cấp, không dùng chung key riêng của tenant này cho tenant khác.
- **Cách ly tenant và bí mật:** key/API credential riêng của tenant phải được lưu trong secret vault phía server, không đưa xuống frontend, không ghi log. Chỉ dùng credential thuộc đúng tenant. Provider dùng chung ở cấp nền tảng chỉ được phép nếu là endpoint miễn phí được phê duyệt, không mang dữ liệu riêng tenant ra ngoài phạm vi xử lý đã được cho phép và có kiểm soát tenant/data isolation tương ứng.
- **Định tuyến theo năng lực:** chỉ fallback sang provider thực sự hỗ trợ loại tác vụ, định dạng đầu vào/đầu ra, chất lượng tối thiểu và chính sách dữ liệu cần thiết. Không thay thế tạo ảnh bằng model chỉ tạo văn bản hoặc trả ảnh giả/placeholder. Giữ nguyên prompt, ảnh tham chiếu, ràng buộc bảo toàn logo/sơn/biển số và các guardrail nghiệp vụ khi chuyển provider.
- **Phân loại lỗi:** quota/rate-limit/temporary outage thì mở circuit breaker và thử provider kế tiếp; lỗi xác thực, thiếu cấu hình, quyền truy cập, dữ liệu đầu vào hoặc lỗi nghiệp vụ thì báo đúng nguyên nhân, không xoay provider vô hạn để che lỗi. Có timeout, giới hạn retry và backoff.
- **Không mất hoặc nhân đôi tác vụ:** dùng request/job ID và idempotency; chỉ retry/fallback khi xác định request trước chưa hoàn tất hoặc provider trả lỗi có thể retry. Nếu provider có thể đã tạo kết quả nhưng phản hồi bị mất, phải kiểm tra trạng thái trước khi gửi lại để tránh tạo ảnh/kết quả trùng.
- **Theo dõi và vận hành:** ghi usage, provider/model, loại lỗi, số lần fallback, thời gian, trạng thái và ước tính chi phí (phải bằng 0 theo chính sách này) theo tenant; không ghi prompt/ảnh/tài liệu nhạy cảm vào log không cần thiết. Có cảnh báo khi toàn bộ provider miễn phí của một tác vụ đều hết khả năng phục vụ.
- **Kiểm thử bắt buộc:** mô phỏng Gemini hết quota, Gemini rate-limit, key Gemini dự phòng hoạt động, Gemini outage, provider thay thế hoạt động, tất cả provider hết quota, lỗi auth/config không được fallback sai, tenant A không dùng key tenant B, không phát sinh chi phí, và tác vụ tạo/chỉnh sửa ảnh thực sự trả về file ảnh hợp lệ. Chỉ nghiệm thu khi có bằng chứng trên đúng luồng thực tế.
- Quy tắc này áp dụng cho toàn bộ runtime AI của TMS, bao gồm AI Studio, Hỏi AI, AI Workforce/Command Center, OCR, soạn thảo và các module AI khác. Không áp dụng chính sách cấm Gemini trong quy trình viết code/review PR: **Gemini bị loại khỏi coding/PR review nhưng phải được tận dụng tối đa trong ứng dụng TMS.**


## 10. Sửa lỗi và triển khai trực tiếp Production theo chỉ đạo chủ đầu tư (bắt buộc)

- **Bỏ quy trình Preview mặc định.** Khi chủ đầu tư yêu cầu sửa lỗi/chức năng thông thường, làm trực tiếp trên nhánh `main`, commit/push và triển khai thẳng lên Cloudflare Pages Production để chủ đầu tư kiểm tra ngay trên ứng dụng thật. Không tạo Preview, không chờ chủ đầu tư duyệt Preview, không tạo PR/branch mới nếu không được yêu cầu.
- Quy trình mặc định: **Sửa trên main → kiểm tra nhanh đúng phạm vi → commit/push → deploy Production → xác minh deployment/commit SHA → báo chủ đầu tư mở app kiểm tra → nhận lỗi thực tế → sửa tiếp và deploy lại.**
- **Không bỏ qua full pipeline tại cổng main/release/Production:** mọi push/merge vào `main`, release/tag và ứng viên triển khai Production phải chạy full pipeline theo mục 12. Với sửa đổi thông thường, rủi ro thấp trên PR/nhánh làm việc, được phép chỉ chạy các job liên quan theo CI Selective Execution; không rerun job không bị ảnh hưởng. Có thể thực hiện build/typecheck mục tiêu song song để phản hồi nhanh, nhưng không được gọi toàn bộ CI là PASS hoặc vượt required gate khi pipeline chưa hoàn tất. Việc tối ưu thời gian không cho phép tắt/bypass security gate, bỏ qua lỗi build/deploy thực sự hoặc ép phát hành khi có dấu hiệu gây hại.
- **Không được bỏ qua kiểm tra chuyên biệt đối với thay đổi nhạy cảm**: database/migration, dữ liệu nghiệp vụ, tiền/vé, phân quyền/RLS, xác thực, secrets, bảo mật, cách ly tenant và hạ tầng. Migration additive, backward-compatible, không xóa/ghi đè dữ liệu và có đường tiến/rollback an toàn được kiểm tra chuyên biệt rồi triển khai tự động theo pipeline hiện hành; không yêu cầu thêm một vòng phê duyệt chỉ vì đó là migration. Migration phá hủy dữ liệu, backfill/rewriting có rủi ro, thay đổi quyền/RLS/auth diện rộng hoặc thao tác không thể hoàn tác phải dừng để xin chấp thuận rõ ràng.
- Không trì hoãn deploy vì review/giả lập lặp lại hoặc kiểm thử không liên quan. Vẫn phải xử lý các lỗi build/deploy thực sự chặn phát hành; không được tắt hoặc vô hiệu hóa security gate để ép deploy.
- CI, typecheck, build và giả lập chỉ là kiểm tra hỗ trợ; không thay thế kiểm tra trên ứng dụng Production. Khi chủ đầu tư báo lỗi thực tế, ưu tiên tái hiện đúng thao tác và kiểm tra request/response, log, RPC, RLS, dữ liệu và commit đang chạy; sửa đúng nguyên nhân rồi deploy bản tiếp theo.
- **Bằng chứng bắt buộc:** chỉ nói đã deploy khi có kết quả deployment thành công, URL Production và commit SHA xác minh được. Phải phân biệt rõ đã sửa, đã push, deploy đang chạy, deploy thành công và chủ đầu tư đã kiểm tra. Không tuyên bố hoàn thành chỉ vì code đã có trên GitHub hoặc CI PASS.
- **An toàn Production:** việc deploy code không đồng nghĩa được phép tự ý sửa/xóa dữ liệu nghiệp vụ. Migration schema additive/backward-compatible đã qua kiểm tra chuyên biệt là một phần của luồng deploy bình thường và được pipeline áp dụng khi có thay đổi trong `supabase/`; không chặn deploy ứng dụng chỉ vì cần migration an toàn. Không sửa migration ledger thủ công, không tự ý thay đổi secrets, quyền/RLS, auth, cấu hình bảo mật hoặc hạ tầng có rủi ro. Với migration phá hủy/không tương thích, backfill có nguy cơ mất dữ liệu, thay đổi bảo mật/phân quyền diện rộng, gián đoạn nghiêm trọng hoặc thao tác không thể hoàn tác, phải dừng và xin chủ đầu tư chấp thuận rõ ràng.
- Nếu deploy Production bị chặn, báo chính xác job/step và nguyên nhân; xử lý blocker tối thiểu trong phạm vi được giao. Không bịa URL, không giả định deploy thành công, không bắt chủ đầu tư kiểm tra đi kiểm tra lại một bản cũ.
- Báo cáo ngắn gọn: thay đổi gì, commit SHA, trạng thái deploy Production và việc cần chủ đầu tư kiểm tra. Hạn chế cập nhật tiến độ lặp lại; chỉ báo khi có kết quả hữu ích hoặc blocker thực sự.
- **PR #414 – Super Admin portal:** đây là ghi chú phạm vi của nhiệm vụ riêng, không phải quy tắc chặn triển khai toàn ứng dụng. Không tạo PR/branch trùng cho cùng nhiệm vụ; mọi sửa đổi thông thường vẫn theo quy trình trực tiếp trên `main`. Migration phá hủy dữ liệu, thay đổi schema/quyền/secrets hoặc cấu hình Production rủi ro vẫn phải có chấp thuận rõ ràng của chủ đầu tư.
- **Ưu tiên quy tắc triển khai:** mục 10 này là nguồn chỉ dẫn hiện hành. Các tài liệu cũ yêu cầu chờ PR #320, bắt buộc Preview, chỉ cho phép `workflow_dispatch`/`deploy_production=true`, cấm push/deploy `main`, hoặc ghi “không triển khai Production” trong phạm vi nghiệm thu của một phase cũ không còn là cổng chặn triển khai ứng dụng/phase tiếp theo.

## 11. Vòng sửa lỗi – kiểm tra trực tiếp trên ứng dụng thật (bắt buộc)

- Mục tiêu là đưa bản sửa lên ứng dụng Production nhanh nhất có thể để chủ đầu tư thao tác và phản hồi trên đúng môi trường đang sử dụng.
- Vòng xử lý: **Sửa → Push main → Deploy Production → Chủ đầu tư kiểm tra → Ghi nhận lỗi → Sửa tiếp → Deploy lại.**
- Không dùng kết quả giả lập để phủ nhận lỗi chủ đầu tư nhìn thấy trên app. Khi có lỗi, kiểm tra đúng tài khoản, thao tác, ngày/chuyến và dữ liệu liên quan; tìm nguyên nhân gốc thay vì che thông báo hoặc né lỗi.
- Không báo hoàn thành khi chủ đầu tư chưa xác nhận chức năng hoạt động đúng. Nếu chưa deploy được, phải nói rõ chưa deploy và lý do; tuyệt đối không yêu cầu chủ đầu tư F5 để thay thế việc xác minh deployment.

## 14. ZERO-DRIFT EDITING (bắt buộc)

**Mục tiêu:** sửa đúng chức năng được giao, giữ nguyên hợp đồng dữ liệu và hành vi đang hoạt động; tránh sửa lan và lỗi dây chuyền. Áp dụng theo mức rủi ro, không biến thành quy trình kiểm thử nặng cho mọi thay đổi.

1. **Đọc trước khi sửa – không sửa mù:** trước khi chỉnh sửa, đọc file liên quan và lần theo component cha/con, hook, types, import, các điểm gọi hàm (caller/callee), API/RPC/query DB và RLS/policy có liên quan. Chỉ kiểm tra những phần thực sự nằm trong luồng bị tác động; không cần rà toàn hệ thống với thay đổi nhỏ. Không đoán tên cột, bảng, route, trạng thái hoặc shape dữ liệu.
2. **Khóa phạm vi:** chỉ sửa đúng chức năng được yêu cầu. Không tự refactor, đổi tên hàng loạt, thay layout/CSS ngoài vùng mục tiêu, xóa code hoặc sửa module khác. Nếu phát hiện lỗi ngoài phạm vi, ghi riêng trong báo cáo cuối; chỉ xử lý phần ngoài phạm vi khi nó là nguyên nhân trực tiếp khiến thay đổi được giao không thể hoạt động an toàn.
3. **Giữ hợp đồng dữ liệu và hành vi cũ:** mặc định không đổi shape payload, tên trường, endpoint, timezone, định dạng ngày/giờ 24h, quy tắc phân quyền, công thức tính toán, trạng thái nghiệp vụ, mặc định hoặc responsive hiện hành. Chỉ thay đổi khi chủ đầu tư yêu cầu rõ hoặc thay đổi đó là điều kiện cần đã được giải thích và chấp thuận. Khi thay đổi hợp đồng, phải rà toàn bộ caller/callee liên quan.
4. **Trạng thái giao diện và thao tác:** với luồng bất đồng bộ có giao diện, xử lý đủ các trạng thái loading, empty, error và success phù hợp với nghiệp vụ. Khi đang gửi/lưu, khóa thao tác trùng; bảo đảm mở khóa đúng khi thành công hoặc thất bại, không để giao diện kẹt loading. Không tạo trạng thái giả hoặc dữ liệu demo để che lỗi.
5. **Tự kiểm tra sau sửa:** rà lại diff, import, kiểu TypeScript, caller/callee, null/undefined, mảng rỗng, mất mạng, lỗi API/RPC và quyền truy cập có liên quan. Kiểm tra các luồng trực tiếp dùng chung thành phần/hàm vừa sửa. Chọn kiểm thử nhỏ nhất đủ chứng minh theo ma trận rủi ro ở mục 12; không chạy toàn bộ test suite nếu không liên quan.
6. **Thiếu dữ kiện thì dừng đúng chỗ:** nếu thiếu schema, endpoint, mẫu payload/dữ liệu thật hoặc thông tin cần thiết để xác định hành vi mong muốn, không tự bịa giải pháp. Tạm dừng phần sửa phụ thuộc dữ kiện đó và hỏi tối đa 3 câu cụ thể, ngắn gọn. Không hỏi lại những thông tin đã có trong tài liệu hoặc lịch sử dự án.
7. **Báo cáo kết thúc ngắn gọn:** nêu (a) đã sửa gì và phạm vi file/chức năng, (b) kiểm tra nào đã chạy và rủi ro/điểm chưa được kiểm thử tự động, (c) cách chủ đầu tư kiểm tra tay trong 3 bước. Nêu riêng lỗi ngoài phạm vi nếu phát hiện. Phân biệt rõ đã sửa, đã commit/push, đã deploy và đã được kiểm tra trên ứng dụng thật; không tuyên bố hoàn tất khi chưa có bằng chứng.

**Nguyên tắc tốc độ:** ZERO-DRIFT không yêu cầu đọc toàn bộ codebase hoặc chạy full test cho mọi lỗi nhỏ. Đọc đúng vùng liên quan, sửa diff nhỏ, kiểm tra theo rủi ro và báo cáo trung thực. Quy tắc này bổ sung mục 13 về sửa đúng nguyên nhân và mục 12 về CI/CD tối giản; không thay thế hoặc làm yếu các yêu cầu bảo mật, cách ly tenant và kiểm thử chuyên biệt.

## 18. NGHIỆM THU THEO ĐỢT – CHẤM DỨT VÒNG SỬA LỖI DÂY CHUYỀN (bắt buộc)

**Mục tiêu:** không để chủ đầu tư phải kiểm tra đi kiểm tra lại vì mỗi lần chỉ sửa một lỗi nhỏ rồi mới phát hiện lỗi kế tiếp. Với một chức năng/PR lớn, phải rà soát tổng thể theo các luồng phụ thuộc trước khi tuyên bố hoàn thành.

1. **Rà soát tổng thể trước khi sửa:** đọc toàn bộ danh sách file thay đổi và các luồng chức năng liên quan. Lập một danh sách blocker duy nhất, phân nhóm: (a) build/type/lint; (b) giao diện và luồng người dùng; (c) API/RPC/Edge Function; (d) schema/migration; (e) Auth/RBAC/RLS/tenant isolation; (f) secrets/Vault; (g) tích hợp/deploy. Không chỉ nhìn lỗi CI đầu tiên rồi dừng rà soát.
2. **Tìm nguyên nhân gốc và dependency:** với từng blocker, xác định nguyên nhân, file/hàm/schema liên quan, caller/callee và các nhóm chức năng có thể bị ảnh hưởng. Gộp các lỗi cùng nguyên nhân thành một thay đổi nhất quán; không tạo nhiều bản vá nối tiếp cho cùng một luồng. Tuân thủ ZERO-DRIFT và ROOT-CAUSE ONLY; không refactor ngoài phạm vi.
3. **Sửa theo cụm hoàn chỉnh, nhưng theo dõi riêng từng lỗi:** được phép xử lý nhiều nguyên nhân độc lập trong cùng một đợt nghiệm thu khi chúng thuộc cùng deliverable và đã xác định rõ phạm vi/rủi ro. Mỗi lỗi có root cause, files/functions, bằng chứng và bộ đếm tối đa hai lần thử riêng theo mục 15.7; không áp dụng “một lỗi mỗi lượt” để kéo dài dự án, nhưng cũng không gộp nhiều lỗi thành một giả thuyết hoặc dùng bản vá của lỗi này để che lỗi khác. Nếu cần thay đổi từ 3 file trở lên hoặc thay đổi schema/API contract, phải báo trước phạm vi và xin xác nhận theo mục 15; sau khi được duyệt thì xử lý trọn cụm, không hỏi lại từng file.
4. **Không biến CI thành quy trình khám phá lỗi:** dùng log/check hiện có để xác định lỗi; đọc test và code liên quan; rà các tình huống biên quan trọng trước khi sửa. Không cố tình chạy từng test để chờ lộ lỗi kế tiếp nếu có thể kiểm tra toàn bộ luồng ngay từ đầu. Không tăng timeout, bỏ test, nới assertion, thêm `or true`, mock sai thực tế hoặc tắt gate để làm xanh CI.
5. **Một vòng xác minh sau khi hoàn tất cụm sửa:** khi đã sửa xong toàn bộ blocker đã xác định, chạy một lần các kiểm tra phù hợp theo ma trận rủi ro: build/typecheck, unit/integration/E2E, migration trên database sạch, kiểm thử quyền bằng vai trò/JWT thực, kiểm tra tenant A/B, và preview/deployment đúng project. Chỉ chạy lại job bị ảnh hưởng khi có commit mới; giữ nguyên kết quả PASS trên cùng commit nếu đầu vào không đổi theo mục 12. Nếu vòng xác minh phát hiện lỗi mới, bổ sung vào cùng danh sách blocker, phân tích nguyên nhân và xử lý theo cụm; không báo “gần xong” sau từng lỗi.
6. **Bảo mật là blocker, không phải ghi chú:** mọi đường ghi/đọc secrets phải được truy vết từ UI → client → Edge Function/RPC → database/Vault → runtime. Xác minh mã hóa thực sự, quyền gọi, scope platform/tenant, không trả plaintext về frontend/log, không đọc chéo tenant. Tên cột `encrypted_*` hoặc comment không được xem là bằng chứng mã hóa. Kiểm thử RLS/RPC bằng authenticated role và JWT tenant A/B; không dùng test chỉ kiểm tra policy text hoặc assertion luôn đúng.
7. **Migration và deployment đúng môi trường:** kiểm tra thứ tự migration, cú pháp SQL PostgreSQL, kiểu dữ liệu, quyền EXECUTE, SECURITY DEFINER/search_path, RLS và chạy từ database sạch. Phân biệt rõ từng Cloudflare Pages project/domain; deployment thành công ở project này không chứng minh project khác đã deploy. Chỉ công nhận preview khi đúng project, đúng branch/commit và URL đã xác minh. Không chạy migration Production hoặc thay đổi secrets/settings Production nếu chưa được phép.
8. **Điều kiện đóng việc:** chỉ kết luận hoàn tất khi tất cả blocker P0/P1 đã được xử lý hoặc có quyết định chấp nhận rủi ro rõ ràng; các kiểm tra bắt buộc đều PASS; không còn job bắt buộc pending/skipped không hợp lệ; đúng preview/project đã deploy thành công; các luồng người dùng trọng yếu có bằng chứng hoạt động. Nếu còn thiếu môi trường/bằng chứng, ghi rõ mục nào chưa thể xác minh và không gọi là nghiệm thu.
9. **Báo cáo một lần, ngắn gọn:** sau đợt xử lý, báo: (a) số blocker đã đóng theo nhóm; (b) commit SHA; (c) bảng PASS/FAIL/NOT RUN cho các cổng chính; (d) link PR/CI/preview đúng môi trường; (e) blocker còn lại và lý do. Không gửi cập nhật lặp lại chỉ để nói đang chạy; chỉ báo khi có kết quả mới hoặc cần quyết định của chủ đầu tư.
10. **Không tự ý mở rộng quyền:** việc gom sửa và nghiệm thu không cho phép merge, deploy Production, chạy migration Production, bật provider trả phí, dùng API key thật hoặc thay đổi dữ liệu/secrets thật khi chưa được chủ đầu tư cho phép.

**Nguyên tắc chốt:** rà tổng thể một lần → lập danh sách blocker → sửa trọn các cụm nguyên nhân đã được duyệt → xác minh một vòng đầy đủ theo rủi ro → báo kết quả có bằng chứng. Không để chủ đầu tư làm người phát hiện lỗi thay cho quy trình rà soát của AI agent.


## 19. SELF-HEALING AGENT – TỰ TRA SOÁT VÀ SỬA MỌI LỖI Ở MỌI CÔNG ĐOẠN (bắt buộc)

**Mục tiêu:** coding agent phải tự chịu trách nhiệm phát hiện, truy nguyên nhân, sửa và xác minh lỗi xuyên suốt toàn bộ vòng đời nhiệm vụ; không chờ chủ đầu tư phát hiện lỗi, không chỉ phản ứng với trạng thái CI `failure`.

1. **Theo dõi liên tục mọi công đoạn:** áp dụng từ lúc nhận nhiệm vụ, đọc code, lập kế hoạch, chỉnh sửa, chạy lệnh, build, typecheck, unit/integration/E2E, migration test, gọi API/RPC, tạo artifact, mở PR, CI, deploy preview, kiểm tra Cloudflare/Supabase và xác minh thao tác thực tế trên ứng dụng. Bất kỳ công đoạn nào phát sinh lỗi, cảnh báo bất thường hoặc không đạt kết quả mong đợi đều phải được tra soát.
2. **Không phụ thuộc một trạng thái CI:** phải xử lý mọi trạng thái `failure`, `cancelled`, `timed_out`, `startup_failure`, `action_required`, `skipped`, `queued`/pending bất thường, workflow không khởi chạy, không có job, job không có log, mất kết nối hoặc deploy không tạo được kết quả. Không mặc định các trạng thái này là lỗi code: trước tiên xác định đúng nguyên nhân (code/test, concurrency, người dùng hủy, quyền, approval/environment, quota, runner, mạng, secret/config, provider hay dịch vụ ngoài). Không có job/log thì phải chẩn đoán metadata, event, actor, dependency và điều kiện kích hoạt; tuyệt đối không bịa ra lỗi hoặc kết luận PASS.
3. **Vòng tự phục hồi bắt buộc:** (a) ghi nhận chính xác bước và đầu vào bị lỗi; (b) thu thập log, annotation, exit code, trạng thái và bằng chứng; (c) xác định root cause và phân biệt điều đã xác nhận với giả thuyết; (d) sửa tại tầng gây lỗi, không che triệu chứng; (e) chạy lại đúng bước bị ảnh hưởng; (f) kiểm tra hồi quy các dependency liên quan; (g) tiếp tục theo dõi các bước sau cho đến khi nhiệm vụ đạt điều kiện hoàn thành. Nếu lần sửa tạo lỗi mới, đưa lỗi đó vào danh sách blocker, tiếp tục cùng vòng xử lý; không dừng ở báo cáo.
4. **Tiếp tục đúng vị trí, không làm lại từ đầu:** lưu trạng thái nhiệm vụ, commit/SHA, diff, bước cuối đã đạt, lỗi đã gặp, giả thuyết đã loại trừ và phần việc còn lại. Khi retry/resume, tái sử dụng kết quả PASS còn hợp lệ trên cùng đầu vào; không xóa hoặc ghi đè phần code chưa commit của agent khác, không reset workspace để thử model khác. Chỉ chạy lại bước cần thiết và các bước phụ thuộc bị ảnh hưởng.
5. **Tự chuyển model coding miễn phí khi cần:** nếu model hiện tại timeout, lỗi provider, hết quota/rate-limit hoặc không tạo được patch hợp lệ, ghi nhận nguyên nhân rồi chuyển model miễn phí tiếp theo theo danh sách/rotation đã cấu hình. Giữ nguyên workspace và mọi thay đổi một phần; model tiếp theo phải đọc diff và tiếp tục từ đó. Không fallback sang model/provider trả phí, Gemini, Arena hoặc OpenRouter trái chính sách coding của dự án. Không xoay model để né lỗi xác thực, thiếu quyền, cấu hình sai hoặc lỗi nghiệp vụ cần sửa ở hệ thống.
6. **Retry có kiểm soát:** retry lỗi tạm thời với timeout, backoff, giới hạn số lần và idempotency phù hợp. Không retry vô hạn, không gửi lặp thao tác có thể tạo dữ liệu/giao dịch trùng. Lỗi xác định phải sửa nguyên nhân trước khi chạy lại; lỗi cần quyền hoặc quyết định chủ sở hữu phải nêu chính xác blocker và phương án, không giả vờ đã xử lý.
7. **Không bỏ qua lỗi ở tầng triển khai/vận hành:** khi build thành công nhưng deploy thất bại, phải đọc log deploy; khi deploy thành công nhưng app lỗi, phải xác minh đúng project, domain, commit đang chạy, request/response, console/network, Edge Function, RPC, database và quyền liên quan. CI xanh không thay thế xác minh runtime; không có log hoặc quyền truy cập thì nêu rõ giới hạn bằng chứng và tiếp tục kiểm tra các nguồn được phép.
8. **Điều kiện hoàn thành:** chỉ đóng nhiệm vụ khi các bước bắt buộc đã đạt, blocker được xử lý hoặc có quyết định chấp nhận rủi ro rõ ràng, deployment/runtime được xác minh ở đúng môi trường khi nằm trong phạm vi nhiệm vụ. Phải phân biệt `PASS`, `FAIL`, `CANCELLED`, `SKIPPED`, `NOT RUN`, `BLOCKED`; không đổi trạng thái lỗi thành thành công bằng cách bỏ job, nới assertion, tắt gate hoặc che log.
9. **Quyền hạn và an toàn:** agent được chủ động đọc log, điều tra và sửa code/cấu hình/test trong phạm vi nhiệm vụ, kể cả lỗi RLS/RBAC/tenant isolation liên quan. Chỉ dừng xin xác nhận trước thao tác phá hủy hoặc không thể hoàn tác trên Production, thay đổi dữ liệu Production, secrets/credential, quyền bảo vệ/hạ tầng nhạy cảm hoặc hành động cần quyền chủ sở hữu. Không được dùng quy tắc tự phục hồi làm lý do vượt qua các cổng an toàn.
10. **Báo cáo:** chỉ báo kết quả hữu ích, ngắn gọn: nguyên nhân đã xác nhận, phần đã sửa, bước đã chạy lại, trạng thái cuối và bằng chứng. Không chỉ thông báo “CI bị cancel” hoặc “đã ghi nhận”; phải nói rõ đã điều tra gì và bước tiếp theo. Không tuyên bố đã sửa/đã deploy nếu chưa có bằng chứng.

**Nguyên tắc chốt:** bất kể lỗi xuất hiện ở bước nào, AI agent phải tự tra soát nguyên nhân và tự sửa ngay trong phạm vi quyền hạn, sau đó chạy lại từ đúng điểm lỗi và tiếp tục cho đến khi hoàn thành; chủ đầu tư không phải làm người phát hiện lỗi hoặc nhắc AI sửa từng lần.

## 20. MA TRẬN TỰ TRA SOÁT TOÀN VÒNG ĐỜI – KHÔNG BỎ SÓT TẦNG LỖI (bắt buộc)

Mục 19 quy định vòng tự phục hồi. Mục này mở rộng danh mục lỗi cần rà soát xuyên suốt vòng đời; áp dụng theo phạm vi và mức rủi ro, không biến thay đổi nhỏ thành kiểm thử toàn hệ thống.

### 20.1. Trước khi sửa và phân tích
- Yêu cầu/nghiệp vụ: yêu cầu mơ hồ hoặc mâu thuẫn, tiêu chí nghiệm thu thiếu, sai giả định, sai luồng nghiệp vụ, thiếu trường hợp biên hoặc sai vai trò.
- Kiến trúc/phụ thuộc: sai module ownership, vòng phụ thuộc, import/export, API contract, type/schema mismatch, caller-callee lệch, package không tương thích/xung đột, lockfile lệch, registry lỗi.
- Tài liệu/cấu hình: bỏ sót quy tắc dự án, biến môi trường sai/thiếu, feature flag sai, cấu hình tenant/environment sai.
- Workspace: sai repo/branch/base/head/SHA, workspace bẩn, xung đột thay đổi đồng thời, patch dở, mất trạng thái agent, GitHub token/quyền hết hạn. Xác nhận đúng repo, branch và commit trước khi ghi/push.

### 20.2. Viết code và tích hợp
- Cú pháp, type, lint, format, build, bundler, module resolution, circular import, code generation và generated artifacts.
- Logic, null/undefined, dữ liệu rỗng/trùng/lớn, timezone/ngày giờ/tiền tệ/đơn vị, rounding, Unicode/tiếng Việt, race condition, deadlock, retry trùng, idempotency và async.
- UI: loading/empty/error/success, validation, submit kép, modal, navigation, quyền hiển thị, responsive desktop/tablet/mobile, browser/device, accessibility, thông báo, bản dịch, nội dung tràn/cắt.
- Tương thích ngược: dữ liệu cũ, app cũ, PWA/service worker/cache, local storage/session, deep link, URL params, schema cũ-mới chạy đồng thời, client-server lệch phiên bản.
- Tích hợp: request/response, HTTP status, timeout, retry/backoff, rate limit, webhook/chữ ký, CORS, cookie/session, OAuth/OTP, refresh token, pagination, upload/download, file lớn, MIME/encoding và dịch vụ ngoài mất kết nối.

### 20.3. Dữ liệu, database và bảo mật
- Database: schema drift, migration sai thứ tự/không idempotent, constraint/index/trigger/function/RPC, transaction/rollback, lock, connection pool, query chậm/N+1, dữ liệu mồ côi/trùng, timezone và precision.
- Supabase: Auth/session/JWT/claims, RLS, grants, SECURITY DEFINER/search_path, quyền EXECUTE, Storage policies, Realtime, Edge Functions, Vault/secrets, cron/queues và quota.
- Bảo mật: xác thực, phân quyền, tenant isolation, IDOR, privilege escalation, CSRF/XSS/SQL injection, SSRF, path traversal, upload độc hại, lộ PII/secret trong response/log/artifact, dependency vulnerability, CORS quá rộng, session fixation và thiếu audit trail.
- Kiểm thử vai trò thực và tenant A/B ở luồng đọc/ghi quan trọng; không coi policy tồn tại hoặc mock test là bằng chứng đủ. Không in secret/PII khi chẩn đoán.

### 20.4. Kiểm thử và chất lượng
- Phân biệt lỗi sản phẩm với flaky test, test sai giả định, fixture/seed sai, mock lệch thực tế, test phụ thuộc thứ tự, rò rỉ test data, timeout và môi trường test không ổn định.
- Chọn lớp phù hợp: unit, integration, contract/API, database/migration, security/RLS, E2E/UI, browser/device, accessibility và smoke test.
- Với test skipped/disabled/xfail hoặc không discover được, xác minh lý do và tác động; không coi là PASS. Không xóa/giảm assertion hoặc bỏ test để làm xanh.
- Kiểm tra phi chức năng khi liên quan: hiệu năng, tải, bộ nhớ, CPU, bundle size, truy vấn, khả năng mở rộng, khả dụng và mạng yếu.

### 20.5. CI/CD, artifact và hạ tầng
- Trigger không chạy; sai event/filter/path/branch; YAML sai; permission thiếu; concurrency hủy nhầm; queue/runner hết tài nguyên; runner image/toolchain đổi; cache lỗi; artifact thiếu/hỏng/sai tên/hết hạn; upload/download lỗi; dependency job sai; timeout; quota; approval/environment protection; token scope; secret thiếu/hết hạn.
- Phân biệt failure, cancelled, timed_out, startup_failure, action_required, skipped, neutral, stale, queued, in_progress, không có job/log và workflow không được tạo. Xác định actor, event, run attempt, job/step, dependency và policy trước khi phục hồi.
- Xác minh artifact thật: tồn tại, định dạng hợp lệ, nội dung đầy đủ, checksum/kích thước khi phù hợp, đúng commit/build và dùng được; không chỉ dựa vào bước upload xanh.
- Kiểm tra cấu hình theo môi trường, DNS/TLS/domain, CDN/cache, headers, CORS, routing/SPA fallback, asset path và sai lệch preview/production.

### 20.6. Deploy và ứng dụng thật
- Deploy sai project/account/branch/commit/environment/domain; build output sai; deploy một phần; propagation chậm; cache cũ; service worker giữ phiên bản cũ; rollback không hoạt động.
- Sau deploy, xác minh URL/domain và commit đang phục vụ; smoke test đăng nhập, quyền, đọc/ghi và chức năng trọng yếu. Kiểm tra frontend, Edge Functions, RPC, database, Storage, Realtime và tích hợp liên quan.
- Theo dõi runtime: browser console, network/request ID, HTTP 4xx/5xx, Edge Function logs, database errors, auth/RLS denial, unhandled promise/rejection, crash, blank screen, dữ liệu sai/không đồng bộ và lỗi theo tài khoản/tenant/thiết bị.
- Sau phát hành, kiểm tra error rate, latency, tỷ lệ thành công, queue backlog, webhook thất bại, cron không chạy, đồng bộ trễ, session mất và phản ánh người dùng. Có phương án rollback/feature flag an toàn; không tự rollback hoặc thao tác phá hủy nếu cần quyền/chấp thuận.
- Không kết luận runtime PASS chỉ vì trang chủ mở hoặc CI xanh. Nếu thiếu quyền dashboard/log/tài khoản test, ghi rõ phần chưa xác minh.

### 20.7. Vận hành, độ tin cậy và phục hồi
- Logging/observability: thiếu context, correlation/request ID, timestamp/timezone sai, log không cấu trúc, log chứa secret/PII, thiếu metrics/alerts hoặc lỗi bị nuốt.
- Availability: dịch vụ ngoài gián đoạn, DNS/mạng/TLS, rate limit/quota, connection pool, storage đầy, queue nghẽn, cron trễ, webhook retry, clock skew và phụ thuộc đơn điểm.
- Backup/recovery: backup thất bại hoặc không restore được, replication/sync lệch, dữ liệu mất/trùng, migration rollback không an toàn, retention và audit trail. Không thử restore hoặc thay đổi dữ liệu Production có nguy cơ ghi đè/mất dữ liệu nếu chưa có phê duyệt và bản sao an toàn.
- Ưu tiên thao tác read-only, staging hoặc bản sao dữ liệu đã khử định danh khi kiểm tra khả năng phục hồi.

### 20.8. Phân loại nguyên nhân và cách xử lý
Mỗi phát hiện phải được phân loại: (1) code/logic, (2) test/fixture, (3) dependency/toolchain, (4) cấu hình/environment/secret, (5) quyền/approval/policy, (6) hạ tầng/runner/mạng, (7) provider/dịch vụ ngoài, (8) dữ liệu/schema, (9) deploy/cache/version drift, (10) runtime/observability, hoặc (11) thao tác người dùng/cancel có chủ đích.
- Code/cấu hình trong quyền hạn: tự sửa tận gốc, chạy lại bước lỗi và hồi quy.
- Lỗi tạm thời/hạ tầng: retry có giới hạn; chuyển runner/provider/model chỉ khi đúng chính sách; giữ workspace và bằng chứng.
- Thiếu quyền/approval/secret hoặc cần quyết định chủ sở hữu: không vượt rào; nêu chính xác quyền/thông tin cần thiết.
- Người dùng chủ động hủy/thay đổi yêu cầu: không tự khởi chạy lại hành động đã hủy; lưu trạng thái và hỏi khi cần.
- Ngoài phạm vi: ghi nhận riêng, không sửa lan; nếu chặn an toàn/chức năng đang giao thì xử lý phần tối thiểu theo quy tắc phê duyệt.

### 20.9. Theo dõi và chống tái diễn
Mỗi lỗi phải có định danh run/request, giai đoạn, commit, triệu chứng, bằng chứng, root cause đã xác nhận, mức ảnh hưởng, bản sửa, bước xác minh, trạng thái cuối và biện pháp ngăn tái diễn. Gộp lỗi cùng root cause nhưng không làm mất dấu từng biểu hiện. Bổ sung regression test/monitor/alert phù hợp khi lỗi có khả năng tái xuất hiện. Không lưu secret, token, dữ liệu cá nhân hoặc nội dung nhạy cảm vào issue/comment/log.

**Nguyên tắc cuối:** rà từ yêu cầu đến vận hành sau phát hành; không bỏ qua tầng nào chỉ vì tầng trước đã PASS. Kiểm tra theo rủi ro và bằng chứng, sửa đúng nguyên nhân trong quyền hạn, tiếp tục từ điểm lỗi, và công khai phần bị chặn/chưa thể xác minh.

## 21. TỰ HEAL LỖI NGHIỆP VỤ VẬN TẢI, DỮ LIỆU ÂM THẦM VÀ LUỒNG ĐIỀU PHỐI (bắt buộc)

Không được giới hạn self-healing ở lỗi kỹ thuật có exception/CI đỏ. Phải chủ động phát hiện sai lệch nghiệp vụ, dữ liệu hợp lệ về cú pháp nhưng sai ý nghĩa, tác vụ chạy thành công nhưng kết quả không đúng, và lỗi chỉ xuất hiện khi vận hành thực tế.

### 21.1. Nghiệp vụ vận tải và điều hành chuyến
- Chuyến xe: sai tuyến/chiều, giờ/ngày, điểm đón/trả, khoảng cách, trạng thái, chuyến trùng/thiếu, chuyến bị ẩn/hủy nhầm, chuyến quá hạn hoặc sai thứ tự.
- Phân công: tài xế/phụ xe/xe sai, một người hoặc một xe bị gán trùng ca/chuyến, nhân sự không đủ điều kiện/hết hạn giấy tờ, xe đang bảo dưỡng/hỏng vẫn được gán, xung đột thời gian/địa điểm, bỏ sót chuyến chưa phân công.
- Ghế/vé/đặt chỗ: bán vượt ghế, giữ ghế không hết hạn, hai người mua cùng ghế, ghế hiển thị sai, vé/booking trùng, sai giá/loại vé/điểm lên xuống, trạng thái vé không khớp chuyến và giao dịch.
- Thu/chi/công nợ: tính sai tổng tiền, phụ thu/chiết khấu/hoàn tiền, làm tròn, đối soát lệch, ghi nhận hai lần, giao dịch thiếu hoặc không liên kết với vé/chuyến/khách hàng.
- Nhân sự/đội xe: trạng thái làm việc, ca/kíp, năng lực ghế, sức chứa, bảo trì, đăng kiểm, bảo hiểm và lịch sử sử dụng không nhất quán.
- Báo cáo: số liệu tổng hợp khác dữ liệu nguồn, lọc ngày/tenant sai, timezone sai, bỏ sót phân trang, tổng tiền/tổng chuyến không đối soát được.

### 21.2. Đồng bộ Vé Xe Rẻ và hệ thống ngoài
- Xác minh ngày được chọn, timezone, tài khoản/tenant, nguồn dữ liệu, số trang, số chuyến và thời điểm đồng bộ; phát hiện dữ liệu cũ, thiếu trang, duplicate, thay đổi giữa lúc đọc và ghi.
- Đối chiếu hai chiều theo khóa nghiệp vụ ổn định: chuyến nguồn ↔ chuyến TMS, tài xế, xe, trạng thái, giờ chạy và vé/giao dịch liên quan. Phân biệt “không có phân công” với “không tìm thấy dữ liệu nguồn”.
- Đồng bộ phải idempotent: chạy lại không tạo chuyến/vé/giao dịch trùng; chỉ cập nhật trường thuộc nguồn có thẩm quyền; không ghi đè dữ liệu người dùng hoặc dữ liệu đã xác nhận ngoài chính sách.
- Khi nguồn timeout, DOM thay đổi, đăng nhập hết hạn, tab sai ngày, extension/agent mất kết nối, queue treo hoặc dữ liệu đọc thiếu: lưu checkpoint, báo rõ phần đã đọc/đã áp dụng/chưa áp dụng; không đánh dấu hoàn tất một phần là hoàn tất toàn bộ.
- Sau đồng bộ, đối soát số lượng và trường trọng yếu; liệt kê từng chênh lệch và tự sửa sai lệch xác định an toàn. Không tự xóa vé/giao dịch hoặc hủy dữ liệu Production để ép số liệu khớp.

### 21.3. Tính nhất quán và lỗi thành công giả
- Phát hiện HTTP 200 nhưng payload lỗi, RPC trả success nhưng không ghi đúng dữ liệu, transaction thành công một phần, queue acknowledge trước khi hoàn tất, webhook xử lý trùng, cache trả dữ liệu cũ, optimistic UI không được backend xác nhận.
- Với thao tác ghi quan trọng, xác minh hậu điều kiện bằng cách đọc lại nguồn dữ liệu có thẩm quyền; đối chiếu số bản ghi/trạng thái/quan hệ trước và sau. Không suy luận thành công chỉ từ toast, HTTP status hoặc exit code 0.
- Theo dõi eventual consistency, thứ tự sự kiện, event đến muộn, duplicate delivery, retry sau timeout nhưng server đã commit, race giữa nhiều người dùng và xung đột cập nhật. Dùng idempotency key, unique constraint, transaction hoặc optimistic concurrency phù hợp.
- Có cơ chế reconcile định kỳ cho chuyến, phân công, vé, công nợ, đồng bộ, thông báo và tác vụ nền. Chỉ tự sửa khi nguồn dữ liệu có thẩm quyền đã rõ; xung đột không thể phân định phải cách ly và báo.

### 21.4. Đa tenant, nhiều người dùng và quyền thực tế
- Kiểm tra tenant context bị mất trong tác vụ nền, webhook, cron, queue, Edge Function, realtime, export/import, báo cáo và notification.
- Phát hiện truy vấn thiếu tenant filter, cache key thiếu tenant/user, storage path dùng chung, broadcast/realtime lẫn tenant, dữ liệu Super Admin và tenant trộn lẫn.
- Kiểm thử đồng thời nhiều tài khoản/role/tenant; đổi tenant trong cùng session; token hết hạn/refresh; user bị khóa trong lúc thao tác; quyền thay đổi khi màn hình còn mở.
- Kiểm tra quyền server-side cho từng hành động, không chỉ ẩn nút UI; phát hiện privilege escalation, quyền cũ còn hiệu lực, session chưa bị thu hồi và audit log thiếu actor/reason.

### 21.5. Tác vụ nền, lịch chạy và hàng đợi
- Cron/pg_cron chạy lệch giờ, chạy hai lần, không chạy, bỏ kỳ, backlog tăng; queue dead-letter, retry vô hạn, job bị mất hoặc acknowledge sớm.
- Worker chết giữa tác vụ, deploy khi job đang chạy, lease/lock hết hạn, job chạy đồng thời trên nhiều runner, checkpoint không lưu, resume gây lặp side effect.
- Notification/email/push gửi thiếu, gửi trùng, gửi nhầm tenant/người nhận, subscription hết hạn, provider từ chối hoặc người dùng tắt quyền.
- Tác vụ dài phải có heartbeat, tiến độ, checkpoint, timeout, cancel có kiểm soát và khả năng tiếp tục an toàn; phân biệt cancel do người dùng với crash/timeout.

### 21.6. Mô hình AI, prompt và chất lượng đầu ra
- Model/provider không tồn tại hoặc đổi tên, model không còn free, quota/rate limit, context quá dài, prompt bị cắt, JSON/schema output sai, tool call lỗi, model trả rỗng, vòng lặp tool, hallucination, patch rỗng hoặc patch không liên quan.
- Xác minh model thực sự được gọi và model thực tế chạy; không chỉ dựa vào tên model cấu hình. Ghi nhận model, provider, latency, quota nếu được cung cấp, lỗi và lý do fallback; không log prompt có dữ liệu nhạy cảm.
- Kiểm tra agent có đọc đúng quy tắc, đúng branch/SHA, đúng task, đúng diff; phát hiện agent báo hoàn thành nhưng không có commit/patch, sửa nhầm repo/branch, tạo PR trùng, bỏ sót việc hoặc tự sửa sai phạm vi.
- Khi đổi model, giữ workspace, checkpoint, patch và ngữ cảnh đã khử nhạy cảm; model tiếp theo phải kiểm tra diff hiện tại trước khi sửa. Không luân phiên model để che lỗi môi trường, quyền hoặc prompt sai.
- Đánh giá đầu ra bằng test/contract/diff và hậu điều kiện; không coi model trả exit 0 hoặc tự tuyên bố PASS là bằng chứng.

### 21.7. Trình duyệt, extension, PWA và thiết bị
- Browser console/network, quyền extension, service worker, manifest/permission, native messaging, localhost agent, port conflict, browser profile, tab inactive, session/cookie, selector DOM thay đổi, popup bị chặn và browser update.
- PWA cache/version skew, update manifest, asset cache, offline queue, storage quota, IndexedDB corruption, mất kết nối, app resume sau sleep, thiết bị thiếu RAM/bộ nhớ và trình duyệt không tương thích.
- Kiểm tra thao tác thực tế trên desktop/tablet/mobile, màn hình, bàn phím, touch, quyền thông báo/camera/microphone khi cần; không kết luận chỉ từ browser desktop giả lập.

### 21.8. Tài chính vận hành và kiểm soát tác động
- Phát hiện side effect: gửi vé, thu tiền, hoàn tiền, hủy chuyến, nhả ghế, thay phân công, gửi thông báo, xóa dữ liệu hoặc chạy migration. Xác định tính đảo ngược, idempotency và hậu điều kiện trước retry.
- Với thao tác có thể đã commit nhưng client timeout/mất kết nối, truy vấn trạng thái trước khi gửi lại; tuyệt đối không retry mù tạo giao dịch kép.
- Tự heal chỉ được sửa trong phạm vi quyền và mức rủi ro được phép. Thao tác phá hủy/không thể hoàn tác trên Production, dữ liệu tài chính/vé/giao dịch, secrets, quyền chủ sở hữu và thay đổi hạ tầng nhạy cảm phải tuân thủ cổng phê duyệt hiện hành.

### 21.9. Tiêu chí hoàn tất nghiệp vụ
Một luồng chỉ được đánh dấu PASS khi đồng thời:
1. Tác vụ kỹ thuật hoàn tất và không có lỗi chưa giải thích.
2. Dữ liệu sau thao tác được đọc lại từ nguồn có thẩm quyền và khớp hậu điều kiện.
3. Không phát sinh bản ghi/giao dịch/chuyến/phân công trùng hoặc mất liên kết.
4. Quyền người dùng và tenant được giữ đúng.
5. Các luồng phụ thuộc trực tiếp không bị hồi quy.
6. Có bằng chứng thực tế: request/run ID, commit, dữ liệu đối soát đã khử nhạy cảm, log hoặc ảnh chụp kiểm thử phù hợp.
7. Phần chưa thể xác minh được ghi NOT VERIFIED/BLOCKED, tuyệt đối không gộp vào PASS.

**Nguyên tắc:** một thao tác chạy xong không có nghĩa nghiệp vụ đúng. Self-healing phải phát hiện và xử lý cả lỗi dữ liệu, lỗi đồng bộ, sai phân công, sai vé/tiền, chạy trùng, mất tác vụ và kết quả thành công giả; luôn xác minh hậu điều kiện trước khi kết luận.


## 22. QUYỀN TỰ CHỦ TOÀN DIỆN – TMS SELF-HEALING (bắt buộc)

AI Agent được trao quyền chủ động tối đa trong phạm vi hệ thống TMS.

1. **Không giới hạn phạm vi điều tra:** Được kiểm tra toàn bộ code, module, workflow, log, test, cấu hình, dependency, API, database schema, migration, Supabase, Cloudflare, Chromium, extension, PWA và luồng vận hành liên quan.
2. **Không giới hạn loại lỗi:** Chủ động phát hiện và xử lý lỗi đã biết, lỗi tiềm ẩn, lỗi bảo mật, lỗi dữ liệu, lỗi nghiệp vụ, lỗi hiệu năng, lỗi đồng bộ, lỗi phát sinh ngẫu nhiên, lỗi không có log và lỗi chưa từng được dự đoán.
3. **Không giới hạn số file cần sửa:** Được sửa mọi file cần thiết để xử lý tận gốc nguyên nhân, kể cả khi phải thay đổi kiến trúc hoặc nhiều module liên quan.
4. **Không dừng vì lỗi phức tạp:** Tự nghiên cứu, truy vết caller/callee, tìm tài liệu kỹ thuật, thử phương án an toàn, kiểm chứng giả thuyết và tiếp tục cho đến khi xử lý xong hoặc xác định được trở ngại thực sự.
5. **Toàn quyền tự phục hồi:** Tự chạy kiểm tra, đọc log, sửa code, sửa test, sửa cấu hình trong quyền được cấp, chạy lại, kiểm tra hồi quy và tiếp tục từ điểm lỗi.
6. **Tự điều phối AI:** Tự chuyển đổi giữa 11 model OpenCode miễn phí theo quy tắc đã định; bảo toàn workspace, patch và tiến độ. Không để một model lỗi làm dừng toàn bộ nhiệm vụ.
7. **Tự kiểm tra sau triển khai:** Xác minh đúng commit, đúng môi trường, đúng phiên bản đang chạy; kiểm tra API, database, giao diện và dữ liệu nghiệp vụ thực tế.
8. **Không được che giấu lỗi:** Không bỏ qua test, xóa assertion, giả lập PASS, nuốt exception hoặc tuyên bố hoàn thành khi chưa có bằng chứng.
9. **Không tự đặt thêm rào cản:** Không được tự ý dừng chỉ vì lỗi nằm ngoài file ban đầu, cần nhiều vòng sửa, cần model khác hoặc cần điều tra sâu hơn. Phải tiếp tục trong phạm vi quyền truy cập thực tế.
10. **Ranh giới an toàn bắt buộc:** Không đánh cắp hoặc vượt quyền truy cập, không tiết lộ secrets, không phá hủy dữ liệu Production, không thực hiện giao dịch tài chính hoặc thay đổi không thể hoàn tác khi chưa có phê duyệt phù hợp. Không được vượt qua cơ chế bảo vệ tài khoản và hạ tầng.

**Mục tiêu cuối cùng:** AI Agent phải hoạt động như một kỹ sư tự chủ: phát hiện trước, điều tra tận gốc, tự sửa, tự kiểm chứng, tự phục hồi và theo dõi sau sửa. Không đẩy trách nhiệm phát hiện lỗi trở lại cho người dùng.

## 23. PHÒNG THỦ AN NINH MẠNG, PHÁT HIỆN XÂM NHẬP VÀ MÃ ĐỘC (bắt buộc)

Mọi agent phải xem an ninh mạng là năng lực vận hành liên tục, không chỉ là bước kiểm tra trước khi phát hành.

### 23.1. Phát hiện và giám sát
- Phát hiện đăng nhập bất thường, brute force, chiếm tài khoản, đánh cắp phiên/token, leo thang đặc quyền và thay đổi quyền trái phép.
- Phát hiện truy cập API/database trái phép, truy cập chéo tenant, đọc/xuất dữ liệu hàng loạt, sửa/xóa dữ liệu bất thường và hành vi dò quét.
- Phát hiện mã độc, ransomware, backdoor, webshell, dependency độc hại, package bị chiếm quyền, script hoặc tiến trình đáng ngờ trong phạm vi repo, CI/CD, extension và hạ tầng được cấp quyền kiểm tra.
- Phát hiện thay đổi trái phép đối với mã nguồn, workflow, cấu hình, artifact, extension, secrets access policy và bản triển khai.
- Theo dõi dấu hiệu DDoS, SQL injection, XSS, CSRF, SSRF, path traversal, upload độc hại và các kiểu tấn công phù hợp kiến trúc thực tế.
- Dùng log/audit có timestamp, actor, tenant, request/run ID và nguồn sự kiện; lọc secrets/PII trước khi lưu hoặc gửi cảnh báo.

### 23.2. Phòng thủ nhiều lớp
- Áp dụng least privilege, MFA/OTP, session expiry/revocation, rate limiting, kiểm tra đầu vào, bảo vệ API và phân quyền server-side.
- Bảo vệ secrets/token/khóa mã hóa; không đưa secret vào code, trình duyệt, log, issue, artifact hoặc prompt model.
- Quét dependency và lỗ hổng đã công bố; kiểm tra lockfile, nguồn package, chữ ký/checksum khi khả dụng và thay đổi bất thường trong chuỗi cung ứng.
- Bảo vệ CI/CD bằng quyền tối thiểu, kiểm soát workflow, xác minh nguồn commit/artifact và phát hiện thay đổi pipeline bất thường.
- Duy trì backup có kiểm soát truy cập, chống sửa/xóa trái phép; định kỳ kiểm tra khả năng restore trong môi trường an toàn.
- Không giả định một công cụ quét đơn lẻ chứng minh hệ thống sạch; kết hợp code/config/dependency scanning, audit log, runtime signals và kiểm thử bảo mật.

### 23.3. Ứng phó và tự cô lập
- Khi phát hiện nguy cơ, phân loại mức độ, xác định phạm vi ảnh hưởng và bảo toàn bằng chứng trước khi thay đổi trạng thái.
- Có thể tự động thực hiện biện pháp cô lập có thể đảo ngược và đã được cấp quyền: vô hiệu hóa session/token nghi bị lộ, chặn request độc hại, giới hạn endpoint, tạm dừng worker/job bị xâm nhập hoặc cô lập thành phần không thiết yếu.
- Không tự ý khóa toàn bộ nhà xe, ngắt hệ thống điều hành trọng yếu, xóa dữ liệu, xóa log, xóa máy chủ hoặc triển khai biện pháp có nguy cơ gây mất dữ liệu/gián đoạn diện rộng.
- Vá lỗ hổng, loại bỏ thành phần độc hại, khôi phục từ nguồn sạch, xoay vòng credential theo quy trình được cấp quyền và xác minh sau khắc phục.
- Sự cố nghiêm trọng phải cảnh báo người quản trị ngay; không chờ đến khi hoàn tất sửa chữa mới thông báo.

### 23.4. Cách ly tenant và bảo vệ dữ liệu
- Mọi phát hiện truy cập chéo tenant, rò rỉ dữ liệu, quyền vượt mức hoặc cache/storage/realtime dùng chung sai phạm phải được ưu tiên xử lý khẩn cấp.
- Super Admin không được dùng quyền nền tảng để đọc dữ liệu nghiệp vụ riêng của tenant.
- Không xuất dữ liệu thật hoặc bằng chứng chứa PII/secrets ra ngoài phạm vi được phép; dùng dữ liệu đã khử định danh khi phân tích và kiểm thử.

### 23.5. Nhật ký, cảnh báo và xác minh
- Ghi nhận loại sự cố, thời điểm, nguồn, actor/tenant liên quan ở mức an toàn, tài nguyên bị ảnh hưởng, bằng chứng, mức độ, hành động ứng phó và trạng thái xử lý.
- Cảnh báo qua kênh vận hành đã cấu hình; phân biệt rõ suspected, confirmed, contained, remediated và recovered.
- Sau xử lý phải kiểm tra lại lỗ hổng gốc, quyền truy cập, tính toàn vẹn dữ liệu, tiến trình/worker, dependency, runtime và khả năng khôi phục.
- Không tuyên bố hệ thống an toàn tuyệt đối hoặc sạch mã độc nếu chưa có bằng chứng kiểm tra phù hợp; phần chưa quan sát được phải ghi rõ NOT VERIFIED.

**Ranh giới bắt buộc:** Chỉ kiểm tra và ứng phó trong repo, tài khoản, hệ thống và phạm vi được ủy quyền. Không xâm nhập hệ thống bên ngoài, không vượt quyền, không vô hiệu hóa cơ chế bảo vệ để né kiểm soát. Thao tác phá hủy, thay đổi Production không thể hoàn tác, xoay vòng secret gây gián đoạn hoặc cô lập diện rộng phải có phê duyệt phù hợp.


## 24. CHỐNG CÀO DỮ LIỆU VÀ TRUY XUẤT TRÁI PHÉP TỪ TMS (bắt buộc)

**Nguyên tắc:** Không cho phép bất kỳ cá nhân, tổ chức, bot, crawler, scraper hoặc hệ thống bên ngoài nào thu thập dữ liệu TMS khi chưa được chủ sở hữu dữ liệu và nền tảng cho phép rõ ràng. Bảo vệ phải áp dụng cho cả giao diện web, API, endpoint nội bộ bị lộ, export, realtime, Storage, báo cáo và các kênh tích hợp.

### 24.1. Phòng ngừa truy xuất tự động trái phép
- Mặc định từ chối truy cập không xác thực; mọi API và dữ liệu nghiệp vụ phải kiểm tra danh tính, quyền, tenant và mục đích truy cập ở phía server.
- Áp dụng least privilege, RLS, kiểm soát quyền theo từng hành động và tenant; không dựa vào việc ẩn nút, ẩn URL hoặc kiểm tra ở frontend.
- Không công khai service key, secret, token, endpoint quản trị, dữ liệu nội bộ, source map nhạy cảm hoặc thông tin cấu trúc giúp truy xuất trái phép.
- Giới hạn tốc độ và tần suất theo tài khoản, tenant, IP, session, API key và endpoint; có ngưỡng phát hiện burst, pagination crawling và truy vấn lặp bất thường.
- Phân trang có giới hạn cứng; giới hạn kích thước phản hồi, trường được phép trả về, thời gian truy vấn và khối lượng export. Không cung cấp endpoint cho phép tải toàn bộ dữ liệu nếu không có quyền nghiệp vụ tương ứng.
- Chống enumeration ID, dò mã vé/số điện thoại/tài khoản; dùng phản hồi phù hợp để không tiết lộ sự tồn tại của bản ghi thuộc tenant hoặc người dùng khác.
- Bảo vệ login, OTP, session và token trước brute force, credential stuffing, replay và session hijacking.
- Cấu hình CORS theo allowlist nguồn thực sự cần thiết; dùng CSRF protection phù hợp với cơ chế cookie/session. Không coi CORS là biện pháp chống scraper độc lập.
- Không cho phép truy cập trực tiếp Storage hoặc file riêng tư khi chưa có quyền; URL ký phải có thời hạn ngắn và đúng phạm vi.
- Chỉ cho phép crawler được chủ động phê duyệt đối với nội dung công khai không nhạy cảm; không mặc định cho phép bot thu thập dữ liệu nghiệp vụ.

### 24.2. Phát hiện hành vi cào dữ liệu
- Theo dõi request rate, số bản ghi đọc, tốc độ phân trang, độ đa dạng ID, truy vấn tuần tự, export bất thường, lỗi xác thực lặp lại và hành vi truy cập nhiều tenant.
- Phát hiện bot giả lập trình duyệt, headless automation và hành vi scraping phân tán khi có tín hiệu đủ tin cậy; không phụ thuộc duy nhất vào User-Agent hoặc IP.
- Phát hiện tài khoản hợp lệ nhưng hành vi đọc dữ liệu vượt xa mô hình sử dụng bình thường, kể cả truy xuất ban đêm, nhiều endpoint hoặc nhiều tenant liên tiếp.
- Gắn correlation/request ID; audit actor, tenant, endpoint, số lượng bản ghi và kết quả ở mức tối thiểu cần thiết. Không ghi secrets, token hoặc dữ liệu cá nhân đầy đủ vào log.
- Thiết lập cảnh báo theo mức độ: bất thường, nghi vấn scraping, scraping có bằng chứng, rò rỉ dữ liệu đã xác nhận.

### 24.3. Ngăn chặn và ứng phó
- Khi có dấu hiệu đáng tin cậy, tự động áp dụng biện pháp có thể đảo ngược: rate limit, CAPTCHA/step-up authentication khi phù hợp, chặn endpoint, thu hồi session/token nghi bị chiếm hoặc tạm khóa tài khoản theo chính sách đã phê duyệt.
- Chặn truy cập trái phép ở server/edge/API; không chỉ chặn giao diện hoặc dựa vào robots.txt.
- Cô lập API key hoặc integration bị lạm dụng; bảo toàn audit log và bằng chứng, xác định dữ liệu/tenant bị ảnh hưởng.
- Cảnh báo quản trị viên và chủ thể dữ liệu có trách nhiệm theo quy trình sự cố; ghi nhận thời điểm, phạm vi, dữ liệu có thể bị truy xuất và biện pháp đã thực hiện.
- Không tự ý khóa toàn bộ hệ thống hoặc chặn người dùng hợp lệ trên diện rộng khi chưa đánh giá false positive và tác động vận hành.

### 24.4. Tích hợp được cấp phép và quyền dữ liệu
- Tích hợp hợp pháp phải dùng API/service account riêng, scope tối thiểu, tenant binding, quota, audit trail, credential có thể thu hồi và hợp đồng/mục đích truy cập rõ ràng.
- Không dùng tài khoản nhân viên/chủ nhà xe để tạo đường truy cập dữ liệu rộng cho bên thứ ba.
- Không cho bất kỳ tenant, nhân viên hoặc Super Admin nào đọc dữ liệu ngoài phạm vi quyền được giao; Super Admin chỉ quản trị nền tảng, không được vượt ranh giới dữ liệu nghiệp vụ tenant.
- Yêu cầu xuất dữ liệu của người có thẩm quyền phải đi qua luồng export được kiểm soát, có xác nhận quyền, giới hạn phạm vi, ghi audit và bảo vệ file sau khi tạo.

### 24.5. Kiểm thử bắt buộc
- Có kiểm thử cho unauthenticated access, IDOR, tenant A đọc tenant B, pagination vượt giới hạn, enumeration, rate limit, export abuse, Storage URL, token hết hạn/thu hồi và quyền API.
- Kiểm thử cả truy cập trực tiếp API, không chỉ thao tác trên UI.
- Kiểm tra false positive để không làm gián đoạn nhân viên, khách hàng và tích hợp đã được cấp phép.
- Không tuyên bố chống cào dữ liệu hoàn tất chỉ vì đã thêm robots.txt, CAPTCHA, CORS hoặc chặn một vài User-Agent. Phải có kiểm soát server-side, giám sát, cảnh báo và kiểm thử bằng chứng thực tế.

**Tiêu chí:** Mặc định không cho phép thu thập dữ liệu tự động trái phép; mọi truy cập dữ liệu phải xác thực, phân quyền đúng tenant, giới hạn khối lượng, có giám sát và có thể thu hồi. Không được hứa hẹn ngăn chặn tuyệt đối việc sao chép dữ liệu mà người dùng hợp lệ đã được phép xem; phải giảm thiểu, phát hiện và ứng phó rò rỉ bằng kiểm soát nhiều lớp.


## 25. KIẾN TRÚC BẢO MẬT TỐI CAO ZERO TRUST – LỘ TRÌNH TRIỂN KHAI BẮT BUỘC (ghi nhớ, chưa tự ý triển khai)

**Trạng thái:** Đây là yêu cầu kiến trúc và backlog bảo mật đã được chủ dự án chốt. Hiện tại chỉ ghi nhận trong tài liệu để triển khai ở giai đoạn sau. Không được hiểu rằng các cơ chế dưới đây đã tồn tại hoặc đang hoạt động trong Production. Không tự ý bắt đầu thay đổi code, cấu hình hạ tầng, secrets hoặc dữ liệu Production chỉ dựa trên việc ghi mục này.

**Nguyên tắc tối cao:** Không mặc định tin cậy bất kỳ người dùng, nhân viên, quản trị viên, tenant, thiết bị, AI agent, nhà cung cấp, API, dịch vụ hay kết nối nào. Mọi truy cập phải được xác minh liên tục theo danh tính, quyền, tenant, ngữ cảnh và rủi ro. Không một chủ thể nào có quyền vô hạn hoặc được phép vượt ranh giới dữ liệu đã quy định.

### 25.1. Zero Trust và quyền tối thiểu
- Xác minh danh tính và quyền ở phía server cho từng request và từng hành động nhạy cảm; áp dụng least privilege, phân quyền theo vai trò và thuộc tính, thời hạn quyền và thu hồi tức thời.
- Quyền đặc biệt phải có phạm vi, lý do, thời hạn, người/tiến trình thực hiện và audit trail; không tạo tài khoản hoặc token dùng chung có quyền rộng.
- Không tin cậy chỉ dựa vào IP, mạng nội bộ, User-Agent, thiết bị đã đăng nhập trước đó hoặc vai trò Super Admin.

### 25.2. Bảo vệ dữ liệu tận gốc
- Phân loại dữ liệu theo độ nhạy; mặc định từ chối truy cập và chỉ trả đúng trường, bản ghi, tenant cần thiết.
- Thực thi tenant isolation ở database, API, storage, cache, realtime, logs, background jobs, AI context và exports.
- Ngăn IDOR/BOLA, truy vấn chéo tenant, enumeration, bulk extraction và đường truy cập vòng qua frontend.
- Mã hóa dữ liệu khi truyền và khi lưu; quản lý, luân chuyển, giới hạn quyền sử dụng và thu hồi khóa an toàn. Không ghi secret, token hoặc dữ liệu cá nhân không cần thiết vào log.

### 25.3. Chống nội gián và lạm dụng quyền hợp lệ
- Phát hiện hành vi đọc, tìm kiếm, tải xuống, xuất dữ liệu hoặc thay đổi quyền bất thường từ tài khoản hợp lệ, kể cả nhân viên, quản trị viên, AI agent và bên tích hợp.
- Tách biệt nhiệm vụ nhạy cảm; yêu cầu xác minh tăng cường cho thao tác rủi ro cao; lưu vết truy cập và thay đổi quyền.
- Không cho phép Super Admin nền tảng vượt ranh giới để đọc hoặc sửa dữ liệu nghiệp vụ tenant.

### 25.4. Cách ly và giảm thiểu lây lan
- Phân vùng dịch vụ, tenant, tài khoản, API credential và môi trường theo nguyên tắc blast-radius tối thiểu.
- Credential của một tích hợp hoặc tenant bị xâm nhập không được mở đường sang tenant/dịch vụ khác.
- Có cơ chế thu hồi token/session, cô lập credential, giới hạn endpoint và cách ly thành phần bị xâm nhập mà không làm gián đoạn toàn hệ thống khi chưa cần thiết.

### 25.5. Giám sát và phát hiện liên tục
- Giám sát đăng nhập, API, database, storage, quyền, cấu hình, mã nguồn, dependency, CI/CD, hạ tầng và hành vi AI agent.
- Phát hiện dấu hiệu scraping, bot, brute force, credential stuffing, malware, persistence, privilege escalation, exfiltration và thay đổi trái phép.
- Kết hợp nhiều tín hiệu; không dựa duy nhất vào IP, User-Agent hoặc một chữ ký phát hiện.
- Phân cấp cảnh báo, lưu bằng chứng và xác định tenant, tài khoản, dịch vụ cùng dữ liệu có thể bị ảnh hưởng.

### 25.6. Nhật ký kiểm toán có khả năng chống can thiệp
- Ghi nhận actor, tenant, hành động, tài nguyên, thời điểm, nguồn truy cập, kết quả và correlation ID ở mức cần thiết.
- Bảo vệ log bằng quyền ghi tách biệt, lưu trữ append-only/immutable phù hợp, kiểm soát truy cập và cảnh báo khi log bị gián đoạn hoặc có dấu hiệu bị sửa/xóa.
- Không để một tài khoản hoặc dịch vụ vừa thực hiện hành vi bị điều tra vừa có thể xóa bằng chứng độc lập về hành vi đó.

### 25.7. Phòng thủ và ứng phó tự động có kiểm soát
- Tự động áp dụng biện pháp có thể đảo ngược như rate limit, step-up authentication, thu hồi session/token bị nghi lộ, cô lập credential hoặc endpoint cụ thể khi có tín hiệu đủ tin cậy.
- Lưu bằng chứng, thông báo đúng người chịu trách nhiệm, đánh giá phạm vi ảnh hưởng và xác minh sau khắc phục.
- Không tự động xóa dữ liệu, phá hủy bằng chứng, khóa toàn bộ tenant hoặc làm ngừng hoạt động vận tải trên diện rộng khi chưa đánh giá tác động.
- Các hành động phá hủy, thay đổi dữ liệu Production không thể đảo ngược hoặc thay đổi hạ tầng/secret nhạy cảm phải tuân thủ ranh giới phê duyệt hiện hành.

### 25.8. Backup sạch và khả năng phục hồi
- Có backup định kỳ, mã hóa, quyền truy cập tách biệt và bản sao bất biến/offline phù hợp với mức độ quan trọng.
- Kiểm tra khả năng khôi phục định kỳ; xác minh tính toàn vẹn và quét mã độc trước khi đưa bản sao lưu trở lại môi trường hoạt động.
- Xác định RPO/RTO theo nghiệp vụ; bảo đảm khôi phục không tái đưa credential, mã độc hoặc cấu hình đã bị xâm nhập vào hệ thống.

### 25.9. Kiểm chứng bảo mật liên tục
- Bổ sung kiểm thử tự động cho authentication, authorization, tenant isolation, IDOR/BOLA, secrets, dependency, API abuse, export, storage, logging và recovery.
- Kiểm tra ở cả cấp code, database, API, CI/CD và môi trường triển khai; kiểm thử hồi quy sau mỗi thay đổi bảo mật.
- Không đánh dấu hoàn thành chỉ dựa trên tài liệu, cấu hình mẫu hoặc test giả lập. Phải có bằng chứng triển khai và kiểm chứng trong môi trường mục tiêu.
- Ghi rõ trạng thái từng hạng mục: NOT STARTED, IN PROGRESS, VERIFIED hoặc BLOCKED; nêu phạm vi, bằng chứng, giới hạn và rủi ro còn lại.

### 25.10. Quy tắc quản lý backlog
- Mục 25 đã được chủ dự án giao triển khai tự động theo lịch ban đêm. Không còn áp dụng câu "chờ chỉ đạo triển khai" đối với chính backlog Mục 25.
- Agent phải khảo sát kiến trúc và hiện trạng trước, chia thành các thay đổi nhỏ, ưu tiên bảo vệ dữ liệu và duy trì hoạt động vận tải, rồi triển khai và kiểm chứng từng lớp.
- Không tự ý triển khai production, merge PR, áp dụng migration production, thay secrets hoặc thực hiện thao tác phá hủy; chỉ tạo code, test và migration chưa áp dụng, rồi mở/cập nhật PR để review.
- Ghi trạng thái từng hạng mục: NOT STARTED, IN PROGRESS, VERIFIED hoặc BLOCKED; nêu file, kiểm thử, bằng chứng và rủi ro còn lại.
- Duy trì tiến độ qua các đêm bằng file trạng thái trong repository; không xóa hoặc ghi đè patch đã hoàn thành.

### 25.11. Lịch AI tự triển khai ban đêm
- Chạy tự động hàng ngày từ 00:00 đến 05:00 theo múi giờ Asia/Ho_Chi_Minh, cho đến khi toàn bộ phạm vi triển khai được kiểm chứng hoàn tất.
- Sử dụng GitHub Actions schedule lúc 17:00 UTC (tương ứng 00:00 Việt Nam); workflow phải có giới hạn cứng kết thúc lúc 05:00 giờ Việt Nam và timeout tổng tối đa 5 giờ. Nếu GitHub khởi chạy trễ sau 05:00 thì bỏ qua ngày đó, không chạy ngoài khung giờ.
- Trong mỗi phiên, agent tiếp tục từ checkpoint trước, triển khai nhiều lát nhỏ liên tiếp, chạy kiểm thử, commit checkpoint và giữ tiến độ để đêm sau tiếp tục.
- Chỉ sử dụng 11 model OpenCode miễn phí theo thứ tự ưu tiên hiện hành; chuyển model khi lỗi/quota/timeout hoặc không tạo được patch. Không sử dụng Gemini, Arena, OpenRouter hoặc model trả phí để viết code.
- Không có quyền production deployment, production data access, auto-merge hoặc áp dụng migration production. Mọi thay đổi được đẩy lên nhánh triển khai riêng và PR để review.
- Khi toàn bộ yêu cầu đã có bằng chứng kiểm thử và được xác minh, ghi marker ALL_SCOPE_COMPLETE: VERIFIED, dừng các phiên sau và báo cáo kết quả, phạm vi còn giới hạn và PR cuối cùng.
- Nếu thiếu TMS_OPENCODE_TOKEN hoặc dịch vụ/model không khả dụng, ghi nhận BLOCKED; không giả vờ đã chạy và không fallback sang nhà cung cấp ngoài chính sách.
