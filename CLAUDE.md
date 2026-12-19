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

- Mỗi thay đổi: `npm run check` trong `web/` phải đạt (typecheck + build). CI trên GitHub chạy lại toàn bộ.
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


## 10. Sửa lỗi và nghiệm thu bằng Preview trước khi Production (bắt buộc khi cần kiểm tra thực tế)

- Với thay đổi có giao diện, đăng nhập, phân quyền, tích hợp hoặc hành vi chỉ xác minh chắc chắn được trên môi trường chạy thật, ưu tiên triển khai **Cloudflare Pages Preview** để chủ đầu tư trực tiếp kiểm tra trước khi đưa lên Production.
- Quy trình: sửa trên đúng nhánh đã được chỉ định (mặc định là `main`; nếu chủ đầu tư giao tiếp tục một PR/nhánh hiện có thì giữ nguyên PR/nhánh đó, không tạo PR/nhánh mới) → chạy kiểm tra mục tiêu → push → chờ Preview deploy → xác minh URL Preview và commit SHA → gửi chủ đầu tư link để kiểm tra trên desktop/tablet/mobile → tiếp nhận lỗi và sửa tiếp trên cùng nhánh → chỉ đưa Production sau khi chủ đầu tư chấp thuận.
- Không coi CI PASS là bằng chứng thay thế cho kiểm tra runtime; cũng không tuyên bố Preview đã deploy nếu chưa xác minh deployment thành công, URL và commit SHA thực tế. Phân biệt rõ trạng thái đã push, CI, Preview deploy, chủ đầu tư đã kiểm tra và Production deploy.
- Preview phải được cô lập an toàn: không tự ý dùng hoặc ghi vào dữ liệu Production; không chạy migration trên Supabase Production; không thay đổi secrets, biến môi trường, cấu hình Cloudflare hoặc dịch vụ Production để phục vụ thử nghiệm nếu chưa được chủ đầu tư cho phép. Ưu tiên Supabase/local hoặc project thử nghiệm riêng và dữ liệu giả lập không nhạy cảm.
- Nếu Preview đang dùng nhầm Supabase Production hoặc có nguy cơ ghi/xóa dữ liệu thật, **dừng triển khai/kiểm thử**, báo rõ rủi ro và đề xuất cách cô lập trước. Không vô hiệu hóa RLS, không nới quyền, không bỏ qua kiểm tra bảo mật để Preview chạy được.
- Không bypass CI gate hoặc tự sửa workflow nhằm ép Preview deploy khi chưa hiểu rõ tác động. Trước tiên sửa blocker thực tế; nếu cần cơ chế Preview độc lập, chỉ thay đổi tối thiểu và bảo đảm không ảnh hưởng Production.
- Sau khi chủ đầu tư xác nhận Preview đạt yêu cầu, mới thực hiện bước merge/deploy Production theo đúng quy trình và quyền đã được giao. Nếu chủ đầu tư chưa chấp thuận, giữ nguyên ở Preview/nhánh hiện tại; tuyệt đối không tự merge hoặc phát hành Production.
- **Ngoại lệ PR #414 – Super Admin portal:** tiếp tục trên PR/branch hiện có `feat/super-admin-standalone-portal`; không tạo PR/branch khác. Chỉ triển khai Preview cô lập để chủ đầu tư kiểm tra; không merge, không deploy Production, không sửa migration ledger/schema/data/secrets hoặc cấu hình Production khi chưa có chấp thuận rõ ràng.


## 11. Vòng sửa lỗi – đưa bản chạy được cho chủ đầu tư kiểm tra ngay (bắt buộc)

- Khi chủ đầu tư yêu cầu sửa, ưu tiên sửa ngay trên nhánh được chỉ định (mặc định `main`), commit/push và triển khai Preview sớm nhất có thể để chủ đầu tư trực tiếp kiểm tra. Không kéo dài công việc bằng các vòng giả lập/review lặp lại hoặc chờ những kiểm tra không liên quan.
- Quy trình làm việc mặc định: **Sửa → Push → Deploy Preview → Gửi link → Chủ đầu tư kiểm tra → Nhận lỗi → Sửa tiếp → Deploy Preview lại**. Lặp lại đến khi chủ đầu tư xác nhận chức năng hoạt động đúng.
- Kiểm tra code, typecheck/build và CI là các lớp hỗ trợ phát hiện lỗi; kết quả PASS không đồng nghĩa tính năng đã đúng trên ứng dụng thực tế. Không dùng kết quả giả lập để bác bỏ lỗi chủ đầu tư quan sát được trên Preview/ứng dụng.
- Khi chủ đầu tư báo lỗi, ưu tiên tái hiện đúng thao tác, tài khoản, ngày/chuyến và dữ liệu liên quan; kiểm tra log, request/response, RPC, RLS, dữ liệu và trạng thái deploy để tìm nguyên nhân. Sửa đúng nguyên nhân, không chỉ che thông báo lỗi hoặc thêm điều kiện né lỗi.
- Nếu pipeline hiện tại chặn Preview, phải xác định và báo rõ job/step lỗi cùng nguyên nhân; xử lý blocker tối thiểu nếu nằm trong phạm vi. Không tuyên bố đã đưa lên khi chưa có deployment thành công và URL/commit SHA xác minh được. Không tự ý bypass kiểm tra bảo mật hoặc thay đổi Production để ép deploy.
- Mỗi lần gửi chủ đầu tư chỉ cần nêu ngắn gọn: đã sửa gì, commit nào, Preview URL và trạng thái deploy; nếu chưa lên được thì nêu chính xác blocker. Không báo cáo dài, không yêu cầu chủ đầu tư xác nhận những việc chưa cần thiết.
- Chỉ đánh dấu hoàn thành khi chủ đầu tư kiểm tra và xác nhận đạt; nếu chủ đầu tư chưa kiểm tra hoặc còn lỗi thì ghi đúng trạng thái là đang chờ kiểm tra/đang sửa, không kết luận hoàn tất.
