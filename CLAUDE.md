# CLAUDE.md – Quy tắc bắt buộc của dự án TMS

Tệp này là "hiến pháp" của dự án. Mọi phiên làm việc phải đọc và tuân theo. Tài liệu thiết kế gốc (Giai đoạn 1, đã phê duyệt 14/11/2026): xem `docs/README.md`.

## 1. Cách làm việc với chủ đầu tư

- Trao đổi bằng tiếng Việt, ngắn gọn, không báo cáo dài. Khi được giao sửa, ưu tiên bắt tay làm ngay; không hỏi lại những điều đã rõ.
- **Làm trực tiếp trên nhánh `main`:** khi chủ đầu tư ra lệnh sửa hoặc bổ sung chức năng, thực hiện thay đổi trực tiếp trên `main`, commit và push lên GitHub ngay sau khi hoàn thành phần sửa. Không tự tạo branch/PR, không chờ chủ đầu tư duyệt merge, không chuyển việc sang vòng PR nếu chủ đầu tư không yêu cầu.
- **Ưu tiên vòng phản hồi thực tế nhanh:** mục tiêu là để chủ đầu tư kiểm tra ngay trên bản được triển khai từ `main` (theo pipeline hiện có). Không giữ code chỉ vì chưa chạy lại toàn bộ bộ test hoặc vì các kiểm tra không liên quan. Không tự ý trì hoãn việc push để chạy đi chạy lại cùng một bộ test.
- **Kiểm tra đúng phạm vi:** trước khi push, thực hiện kiểm tra nhanh, trực tiếp liên quan đến phần vừa sửa (ví dụ typecheck/build hoặc test mục tiêu nếu phù hợp). Sau khi push, theo dõi kết quả deploy/checks hiện có. Nếu chủ đầu tư phát hiện lỗi, sửa đúng lỗi đó, push bản sửa tiếp theo để chủ đầu tư kiểm tra lại; không bắt đầu lại từ đầu và không chạy lại toàn bộ test suite nếu không có lý do kỹ thuật cụ thể.
- **Không lặp vòng kiểm thử hình thức:** không yêu cầu nhiều AI/agent review lại cùng một nội dung, không chạy lại test đã PASS trên cùng commit, không làm lại chức năng đã hoàn thành. Chỉ chạy lại kiểm tra bị ảnh hưởng khi có thay đổi mới hoặc lỗi có bằng chứng.
- **Báo cáo trung thực, ngắn gọn:** nêu commit, trạng thái push/deploy và lỗi còn tồn tại. Phân biệt rõ đã push, đã deploy, đã kiểm tra và chưa kiểm tra; tuyệt đối không tuyên bố thành công khi chưa có bằng chứng.
- **Giới hạn an toàn bắt buộc:** không push thay đổi có nguy cơ xóa/mất dữ liệu, làm lộ bí mật, phá vỡ cách ly tenant, làm sai sổ tiền/vé hoặc gây gián đoạn nghiêm trọng khi chưa có phương án an toàn. Với migration phá hủy dữ liệu, thay đổi bảo mật/phân quyền diện rộng hoặc thao tác không thể hoàn tác, phải dừng và báo chủ đầu tư trước khi thực hiện. Không tự ý thay đổi dữ liệu Production.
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

- Không chạy `npm run check` toàn bộ cho mọi thay đổi. Chọn kiểm tra theo ma trận tại mục 12: sửa nhỏ chỉ typecheck/build hoặc test mục tiêu; chỉ chạy kiểm thử sâu khi phạm vi thay đổi thực sự yêu cầu.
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
- **Không bắt buộc chờ toàn bộ CI đối với sửa đổi thông thường, rủi ro thấp** (giao diện, icon, bố cục, sửa lỗi frontend không đụng dữ liệu/quyền/bảo mật): được phép bỏ qua thời gian chờ CI toàn bộ để rút ngắn vòng phản hồi. Trước khi deploy vẫn phải kiểm tra nhanh đúng phạm vi (ví dụ typecheck/build frontend hoặc kiểm tra tương đương); nếu kiểm tra nhanh đạt và pipeline triển khai cho phép, tiến hành Production để chủ đầu tư kiểm tra thực tế. Việc bỏ qua chờ CI không có nghĩa là giả mạo kết quả, tắt/bypass security gate, bỏ qua lỗi build/deploy thực sự hoặc ép phát hành khi có dấu hiệu gây hại.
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


## 12. Quy trình CI/CD tối giản theo mức rủi ro (bắt buộc)

**Nguyên tắc:** kiểm tra nhỏ nhất đủ chứng minh phần vừa sửa hoạt động; không chạy toàn bộ test suite theo thói quen. Không chạy lại test đã PASS trên cùng commit. Không để một lỗi giao diện nhỏ phải chờ khởi động Supabase, chạy toàn bộ migration và Playwright.

### Ma trận kiểm tra

| Loại thay đổi | Kiểm tra bắt buộc | Không chạy mặc định |
|---|---|---|
| Chỉ tài liệu, comment, Markdown | Kiểm tra diff; định dạng nếu có công cụ | Typecheck, build, Supabase, Playwright |
| Giao diện/CSS/icon/câu chữ, lỗi frontend nhỏ | Typecheck + build frontend; test mục tiêu nếu có logic bị ảnh hưởng | Supabase, toàn bộ unit test, pgTAP, Edge E2E, Playwright toàn bộ |
| Logic frontend/hàm tính toán/trạng thái | Typecheck + unit test đúng module + build | Test module không liên quan, Supabase nếu không đụng backend |
| Extension/VeXeRe | Build extension + test đúng phần extension; regression ngày VeXeRe khi sửa luồng ngày/lịch | Supabase và Playwright toàn app nếu không ảnh hưởng tích hợp đó |
| Edge Function/AI Worker/backend không đổi schema | deno check function bị sửa + unit test backend liên quan + secret scan | Full migration/pgTAP và Playwright nếu không đụng DB/quyền/UI flow liên quan |
| Migration/RPC/schema/RLS/quyền/tenant/auth | Migration từ đầu trên DB local; pgTAP liên quan, nhất là cách ly tenant/quyền; test RPC/Edge bị ảnh hưởng | Playwright toàn bộ nếu không ảnh hưởng giao diện; chỉ E2E luồng liên quan |
| Luồng nghiệp vụ xuyên suốt/thay đổi diện rộng | Kiểm thử tích hợp và E2E đúng luồng bị tác động; full suite khi thay đổi nền tảng hoặc không khoanh vùng được rủi ro | Suite không liên quan |

### Quy tắc chạy CI nhanh

1. Phân loại file thay đổi bằng diff/path trước khi chọn job. Không mặc định mọi Pull Request đều cần Supabase local.
2. Mọi thay đổi code vẫn phải qua secret scan. Kiểm tra lỗ hổng dependency khi thay package.json/lockfile hoặc theo lịch; không cài/phân tích dependency nặng nếu dependency không đổi và cache hợp lệ.
3. Frontend thông thường: cài dependency bằng cache + npm run typecheck + npm run build. Chạy unit test đúng module nếu thay đổi logic. Không gọi npm run check vì lệnh này gom cả unit suite, extension và zip.
4. Backend chỉ chạy deno check và test của function/module thay đổi. Chỉ boot Supabase local, chạy migration/pgTAP khi sửa supabase/migrations/, RPC, schema, RLS, quyền, auth hoặc luồng cần DB thật.
5. Playwright chỉ chạy spec liên quan khi thay đổi ảnh hưởng tương tác/UI flow. Full Playwright dành cho thay đổi diện rộng, auth/navigation nền tảng hoặc trước đợt phát hành lớn; không chạy cho sửa CSS/câu chữ/icon nhỏ.
6. Dùng cache npm, Deno và Playwright; hủy job cũ trên branch/PR khi có commit mới để không tiêu phút cho commit lỗi thời. Không hủy deploy Production đang chạy.
7. Giữ nguyên secret scan, kiểm tra quyền/cách ly tenant, kiểm thử migration và các gate bảo mật tương ứng. Tối ưu thời gian bằng cách bỏ test không liên quan, không phải bằng cách tắt bảo vệ.
8. Job bắt buộc của GitHub phải luôn trả kết quả rõ ràng (pass/fail/skipped hợp lệ); không để path-filter làm mất required status check khiến PR bị treo. Khi một nhóm test được skip vì không liên quan, job tổng hợp phải xác nhận skip có chủ đích.
9. Không tự động deploy database/Edge Function khi chỉ sửa frontend. Chỉ deploy backend khi backend tương ứng thay đổi và kiểm tra chuyên biệt đạt. Frontend deploy độc lập sau khi build đạt.
10. Nếu test mục tiêu lỗi, sửa lỗi và chạy lại đúng test đó. Chỉ mở rộng full suite khi lỗi cho thấy ảnh hưởng lan rộng hoặc không xác định được phạm vi.

### Mục tiêu thời gian

- Sửa nhỏ frontend: kiểm tra và đưa bản xem được lên nhanh nhất, mục tiêu vài phút tùy runner/deploy; không chờ full E2E.
- Sửa backend/DB: chấp nhận kiểm tra lâu hơn vì liên quan dữ liệu/quyền, nhưng chỉ chạy đúng bộ kiểm tra chuyên biệt cần thiết.
- Full suite là ngoại lệ có lý do, không phải mặc định của mỗi commit.

Quy tắc này bổ sung và cụ thể hóa mục 7; nếu workflow CI hiện tại vẫn chạy full Supabase/Playwright cho mọi thay đổi, phải cập nhật workflow theo ma trận này, giữ required check ổn định và không làm suy yếu bảo mật.

## 13. Sửa đúng nguyên nhân – không tạo lỗi dây chuyền (bắt buộc)

**Mục tiêu:** mỗi lần sửa phải làm giảm lỗi và giữ nguyên các chức năng đang hoạt động. Không đánh đổi tính ổn định của phần khác để xử lý một lỗi đơn lẻ.

1. **Tái hiện trước khi sửa:** ghi nhận chính xác màn hình/chức năng, thao tác, dữ liệu đầu vào, kết quả thực tế và kết quả mong muốn. Nếu có thể, tái hiện trên đúng phiên bản/commit đang chạy. Không sửa theo suy đoán hoặc chỉ dựa vào thông báo bề mặt.
2. **Tìm nguyên nhân gốc:** lần theo luồng từ UI → state/hook → service/API → RPC/database hoặc Worker tương ứng. Kiểm tra log, request/response và dữ liệu liên quan khi cần. Phân biệt lỗi gốc với lỗi kéo theo; không che lỗi bằng cách ẩn thông báo, thêm điều kiện né lỗi hoặc ép trạng thái hiển thị.
3. **Khoanh vùng thay đổi:** sửa tại lớp chịu trách nhiệm trực tiếp. Ưu tiên diff nhỏ, ít file, ít phụ thuộc; không viết lại module dùng chung, đổi kiến trúc, đổi hợp đồng API hoặc refactor tiện tay khi yêu cầu chỉ là một lỗi cụ thể. Không thay đổi dữ liệu nghiệp vụ để làm cho giao diện hết lỗi.
4. **Đánh giá ảnh hưởng trước khi sửa:** tìm tất cả nơi đang dùng hàm, component, hook, RPC, schema hoặc kiểu dữ liệu sắp thay đổi. Xác định ít nhất các luồng có nguy cơ bị ảnh hưởng trực tiếp. Nếu sửa thành phần dùng chung, phải kiểm tra các caller quan trọng; không được coi một màn hình hết lỗi là đủ chứng minh không có hồi quy.
5. **Giữ hành vi cũ:** không tự ý đổi giao diện, quy trình nghiệp vụ, quyền, dữ liệu, mặc định, responsive desktop/tablet/mobile hoặc tích hợp đang ổn định ngoài phạm vi yêu cầu. Nếu cần thay đổi hành vi tương thích, nêu rõ tác động và chỉ thực hiện phần cần thiết.
6. **Một nhóm lỗi – một thay đổi có thể kiểm chứng:** không trộn nhiều lỗi không liên quan vào cùng một lượt sửa. Không để nhiều agent cùng sửa một file/module hoặc cùng xử lý một nguyên nhân. Nếu chia việc, giao phạm vi/file độc lập; một đầu mối tích hợp và kiểm tra xung đột trước khi commit.
7. **Kiểm tra theo rủi ro và vùng ảnh hưởng:** áp dụng ma trận tại mục 12, bổ sung test hồi quy nhỏ cho lỗi vừa sửa và kiểm tra các luồng trực tiếp dùng chung phần đã thay đổi. Sửa CSS/câu chữ không cần khởi chạy toàn bộ backend; sửa hàm dùng chung không được chỉ kiểm tra riêng màn hình vừa sửa. Không chạy lại test không liên quan hoặc đã PASS trên cùng commit.
8. **Khi phát hiện hồi quy:** dừng mở rộng thay đổi; xác định commit/diff gây lỗi; khôi phục hành vi ổn định trước nếu chưa thể sửa an toàn; sau đó sửa nguyên nhân trong phạm vi hẹp. Không chồng thêm workaround lên workaround, không tiếp tục phát triển tính năng mới khi lỗi hồi quy trực tiếp vẫn chưa được xử lý.
9. **Kiểm tra ứng dụng thật:** với lỗi chỉ xuất hiện khi chạy thật, kiểm tra đúng build/deployment, tài khoản, tenant, dữ liệu và thao tác. CI xanh không thay thế kiểm tra runtime; ngược lại, lỗi CI không liên quan cũng không được dùng làm lý do trì hoãn một sửa đổi rủi ro thấp nếu kiểm tra mục tiêu đã đạt và quy trình triển khai cho phép.
10. **Kết thúc một lượt sửa:** xác nhận (a) lỗi gốc đã được xử lý, (b) luồng vừa sửa hoạt động, (c) các luồng dùng chung quan trọng không bị ảnh hưởng, (d) không phát sinh thay đổi ngoài phạm vi. Ghi rõ phần nào đã kiểm tra và phần nào chưa kiểm tra; không tuyên bố “hết lỗi” nếu chưa có bằng chứng.
11. **Không lấy số lượng code làm tiến độ:** ưu tiên sửa ít nhưng đúng, giữ nguyên phần đang chạy ổn định. Không tạo thêm PR/branch hoặc thay đổi diện rộng chỉ để trình bày tiến độ; tuân thủ quy tắc branch/PR và triển khai tại mục 1, 10.
12. **Ưu tiên xử lý lỗi đang tồn tại:** trước khi bắt đầu hạng mục mới, xử lý các lỗi hồi quy được xác nhận có liên quan trực tiếp đến thay đổi gần nhất. Chỉ chuyển sang việc khác khi lỗi đã được khắc phục hoặc đã báo rõ blocker và được chủ đầu tư quyết định.

