# CLAUDE.md – Quy tắc bắt buộc của dự án TMS

Tệp này là "hiến pháp" của dự án. Mọi phiên làm việc phải đọc và tuân theo. Tài liệu thiết kế gốc (Giai đoạn 1, đã phê duyệt 14/11/2026): xem `docs/README.md`.

## 1. Cách làm việc với chủ đầu tư

- Trao đổi bằng tiếng Việt, ngắn gọn, không báo cáo dài.
- Làm từng bước một. Hỏi từng câu khi thiếu thông tin quan trọng.
- Chỉ làm đúng việc được giao. Không tự ý làm thêm khi chưa được duyệt; được đề xuất nhưng phải hỏi trước.
- Mỗi bước xong: kiểm tra kỹ rồi **tự đẩy lên GitHub** (nhánh `main`), không bắt chủ đầu tư tải tệp thủ công.
- Không đẩy code có thể làm mất dữ liệu hoặc hỏng chức năng đang chạy. CI phải xanh.
- Suy nghĩ như chuyên gia nghiệp vụ vận tải Việt Nam; chủ động đề xuất, nhưng chờ duyệt.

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

## 18. NGUYÊN TẮC BẤT BIẾN – RANH GIỚI QUYỀN SUPER ADMIN

**Super Admin có quyền quản trị tối cao đối với nền tảng TMS AI, nhưng tuyệt đối không có quyền can thiệp vào dữ liệu nghiệp vụ riêng của bất kỳ nhà xe (Tenant) nào.** Quyền tối cao chỉ có hiệu lực trong phạm vi quản trị nền tảng, không phải quyền sở hữu hoặc quyền truy cập dữ liệu của nhà xe.

### Được phép quản trị trong phạm vi nền tảng
- Tài khoản quản trị nền tảng, cấu hình và trạng thái dịch vụ cấp nền tảng.
- Hạ tầng, máy chủ, tên miền, tài nguyên hệ thống, giám sát và bảo trì.
- Cấu hình nhà cung cấp AI, điều phối AI và các dịch vụ dùng chung được phép.
- Quản lý vòng đời Tenant ở cấp nền tảng theo đúng quy trình; việc tạo Tenant mới không đồng nghĩa với quyền truy cập dữ liệu bên trong Tenant.

### Nghiêm cấm tuyệt đối đối với dữ liệu nhà xe
- Không đọc, xem, truy vấn, tìm kiếm, thêm, sửa, xóa, ghi đè, xuất, tải xuống hoặc sao chép dữ liệu nghiệp vụ của bất kỳ Tenant nào.
- Không đăng nhập thay nhà xe, giả danh người dùng, chiếm phiên, vượt quyền hoặc sử dụng quyền nền tảng để thao tác thay nhân viên/Chủ nhà xe.
- Không can thiệp dữ liệu chuyến xe, lịch chạy, vé, ghế, tài xế, phương tiện, nhân sự, khách hàng, hợp đồng, tài chính, kế toán, chứng từ, báo cáo hoặc bất kỳ dữ liệu vận hành nào khác.
- Không tạo đường truy cập gián tiếp qua Edge Function, RPC, service role, công cụ hỗ trợ, tác vụ nền, API quản trị hoặc giao diện ẩn để vượt qua ranh giới này.
- Không dùng dữ liệu nhà xe cho mục đích kiểm thử, huấn luyện AI, phân tích hoặc hỗ trợ vận hành nền tảng nếu chưa có cơ chế được nhà xe cho phép riêng và phù hợp pháp luật. Không mặc định quyền truy cập chỉ vì dữ liệu nằm trên hạ tầng nền tảng.

### Sao lưu, bảo trì và chuyển đổi máy chủ
- Chỉ được vận hành hạ tầng theo cơ chế kỹ thuật bảo toàn dữ liệu nguyên trạng; không được tận dụng quy trình sao lưu/di chuyển để đọc hoặc chỉnh sửa nội dung nghiệp vụ.
- Các tác vụ di chuyển phải bảo toàn tính toàn vẹn, phân tách Tenant, quyền truy cập và khả năng đối soát. Không tự ý biến đổi, loại bỏ hoặc hợp nhất dữ liệu.
- Nếu một thao tác kỹ thuật không thể thực hiện mà không mở quyền truy cập nội dung dữ liệu nhà xe, phải dừng và báo cáo; không tự tạo ngoại lệ.

### Kiểm soát kỹ thuật bắt buộc
1. Ranh giới này phải được thực thi ở Backend, Database, RLS, RPC và Edge Functions; không chỉ ẩn nút hoặc giới hạn giao diện.
2. Không cấp cho danh tính Super Admin quyền đọc/ghi bảng dữ liệu nghiệp vụ Tenant, quyền giả lập người dùng Tenant hoặc quyền dùng service role để vượt ranh giới.
3. Tách riêng quyền quản trị nền tảng khỏi quyền truy cập dữ liệu Tenant. Mọi API/RPC phải kiểm tra quyền phía server và tuân thủ nguyên tắc đặc quyền tối thiểu.
4. Có kiểm thử tự động chứng minh Super Admin không thể đọc hoặc ghi dữ liệu nghiệp vụ của bất kỳ Tenant nào, kể cả qua API/RPC/Edge Function và các đường truy cập gián tiếp.
5. Mọi thao tác quản trị nền tảng phải có nhật ký kiểm toán; nhật ký không được chứa bản sao nội dung dữ liệu nghiệp vụ nhạy cảm.
6. Khi thiết kế tính năng mới, nếu có xung đột giữa tiện ích quản trị và nguyên tắc bảo vệ dữ liệu Tenant, phải giữ nguyên ranh giới bảo vệ dữ liệu và từ chối triển khai cách làm vượt quyền.

### Hiệu lực
- Đây là nguyên tắc bất biến áp dụng cho toàn bộ TMS AI, mọi Tenant, mọi môi trường, mọi nhánh, PR, migration và dịch vụ.
- Mọi AI, lập trình viên và quản trị viên phải tuân thủ. Không được tự ý sửa, xóa, nới lỏng hoặc tạo ngoại lệ cho nguyên tắc này.
- Mọi thay đổi kiến trúc hoặc quyền quản trị có nguy cơ ảnh hưởng ranh giới này phải dừng để chủ đầu tư xem xét; không được tự động triển khai.

