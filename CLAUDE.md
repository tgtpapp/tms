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

## 19. DESIGN SYSTEM UI/UX THỐNG NHẤT – DESKTOP, TABLET, MOBILE (BẮT BUỘC)

Mục tiêu: mọi AI, lập trình viên và module trong TMS phải dùng chung một hệ quy chuẩn giao diện. Không tự thiết kế mỗi trang/mỗi module một kiểu. Quy định này áp dụng cho toàn bộ TMS, bao gồm cổng Super Admin độc lập và ứng dụng nhà xe; không làm thay đổi ranh giới quyền Super Admin tại Mục 18.

### 19.1. Nguyên tắc nền tảng
- Duy trì một Design System thống nhất: design tokens, typography, màu sắc, khoảng cách, kích thước, trạng thái và các component dùng chung.
- Một hệ thiết kế, ba cách bố trí thích ứng. Desktop, Tablet và Mobile không phải ba sản phẩm khác nhau; cũng không được lấy Desktop thu nhỏ cơ học thành Mobile.
- Trước khi tạo component hoặc màn hình mới, bắt buộc kiểm tra component, token và pattern đang có; ưu tiên tái sử dụng/mở rộng. Không tạo biến thể trùng lặp nếu chưa có lý do nghiệp vụ rõ ràng.
- Không tự ý đổi phong cách, font, màu thương hiệu, kích thước, vị trí thao tác hoặc hành vi component trên từng trang. Mọi thay đổi Design System phải áp dụng nhất quán và có kiểm tra ảnh hưởng.
- Không dùng inline style hoặc giá trị rời rạc tùy tiện cho những thuộc tính đã có design token/component dùng chung. Nếu cần giá trị mới, bổ sung token có tên và lý do rõ ràng.
- Ưu tiên khả năng đọc, thao tác nhanh, tính nhất quán, khả năng tiếp cận và độ ổn định hơn hiệu ứng trang trí.

### 19.2. Breakpoint và bố cục thiết bị
Dùng các ngưỡng mặc định sau làm chuẩn chung; có thể điều chỉnh theo hệ thống breakpoint hiện hữu nếu toàn ứng dụng đã có chuẩn khác, nhưng phải thống nhất và ghi nhận một nơi duy nhất:
- Mobile: chiều rộng viewport dưới 768 CSS px.
- Tablet: từ 768 đến dưới 1200 CSS px.
- Desktop: từ 1200 CSS px trở lên.
- Kiểm tra thêm màn hình Desktop rộng từ 1440 px, Mobile hẹp 320–375 px và các chiều rộng nằm sát breakpoint để phát hiện lỗi chuyển bố cục.
- Responsive dựa trên chiều rộng nội dung thực tế và khả năng component, không chỉ dựa vào tên thiết bị/user-agent.
- Tablet phải hỗ trợ cả chiều dọc và chiều ngang. Khi đổi hướng, không mất dữ liệu đang nhập, trạng thái biểu mẫu hoặc thao tác đang thực hiện.
- Không được xuất hiện cuộn ngang toàn trang, nội dung bị cắt, nút chồng nhau hoặc chữ tràn. Cuộn ngang chỉ được phép trong vùng dữ liệu chuyên biệt có chủ đích (ví dụ bảng nhiều cột) và phải dễ nhận biết, sử dụng được.

### 19.3. Typography – hệ chữ
Các cỡ dưới đây là giá trị mặc định khuyến nghị; phải định nghĩa thành token và dùng thống nhất, không tự đặt riêng theo từng màn hình:
- Desktop: tiêu đề trang 26–30 px; tiêu đề khu vực 18–20 px; nội dung 14–16 px; chữ bảng 13–14 px; chú thích tối thiểu 12 px.
- Tablet: tiêu đề trang 22–26 px; tiêu đề khu vực 17–19 px; nội dung 14–15 px; chữ bảng 13–14 px.
- Mobile: tiêu đề trang 20–24 px; tiêu đề khu vực 16–18 px; nội dung 14–16 px; chữ bảng 13–14 px.
- Dùng một font family chính hỗ trợ tiếng Việt đầy đủ và hiển thị nhất quán; ưu tiên font hiện có của dự án. Không tự thêm font ngoài/CDN hoặc thay font toàn hệ thống nếu chưa được phê duyệt.
- Chuẩn hóa font-weight (thường 400 nội dung, 500 nhãn/nút, 600 tiêu đề/nhấn mạnh); line-height và letter-spacing phải dễ đọc, nhất quán.
- Không giảm chữ xuống mức khó đọc chỉ để nhét thêm nội dung. Nội dung dài phải xuống dòng, co giãn, phân cấp hoặc đổi bố cục.

### 19.4. Button và vùng tương tác
- Chuẩn hóa các biến thể Primary, Secondary, Tertiary/Ghost, Danger và Icon-only; mỗi chức năng phải dùng đúng biến thể, màu và hành vi trên toàn hệ thống.
- Chiều cao mặc định: Small 32–36 px; Medium 40–44 px; Large 48 px. Mobile ưu tiên vùng chạm tối thiểu 44 × 44 CSS px; icon-only cũng phải có vùng chạm đủ lớn.
- Cỡ chữ nút thường 13–16 px, font-weight 500–600; khoảng cách icon/chữ và padding phải theo token.
- Quy định rõ các trạng thái default, hover (thiết bị có hover), focus-visible, active, disabled, loading và success/error khi phù hợp. Loading phải ngăn gửi lặp; không làm nút nhảy kích thước.
- Nút cùng hành động phải có nhãn, thứ tự ưu tiên, màu và vị trí nhất quán. Không dùng nút giả, nút không có hành động hoặc chỉ có icon khó hiểu mà thiếu accessible name/tooltip phù hợp.
- Trên Mobile, ưu tiên thao tác chính dễ tiếp cận; tránh đặt nút nguy hiểm sát nút xác nhận.

### 19.5. Form, bảng, thẻ, modal và điều hướng
- Form control mặc định cao 40–44 px trên Desktop/Tablet và 44–48 px trên Mobile; label, helper text, lỗi validation, required và disabled phải hiển thị nhất quán.
- Khoảng cách form mặc định 16–20 px trên Desktop/Tablet và 12–16 px trên Mobile; không để nhãn hoặc thông báo lỗi bị cắt.
- Bảng dùng chung quy chuẩn header, row height, alignment, trạng thái, phân trang và empty/loading/error state. Hàng dữ liệu thường 44–52 px tùy mật độ.
- Desktop ưu tiên bảng đầy đủ khi đủ chỗ; Tablet có thể ẩn cột phụ có chủ đích hoặc cuộn ngang trong vùng bảng; Mobile ưu tiên card/list hoặc bảng cuộn ngang có nhãn và thao tác rõ ràng. Không âm thầm bỏ mất dữ liệu hoặc chức năng chỉ vì màn hình nhỏ.
- Card, badge, tooltip, dropdown, tabs, pagination và trạng thái rỗng phải dùng component/token chung.
- Modal có kích thước theo nội dung và viewport; trên Mobile có thể chuyển thành gần toàn màn hình/bottom sheet nếu phù hợp. Phải có cách đóng rõ ràng, quản lý focus và không mất dữ liệu biểu mẫu khi đổi kích thước.
- Sidebar/navigation Desktop có thể cố định; Tablet/Mobile chuyển sang dạng thu gọn/drawer phù hợp. Điều hướng phải nhất quán, không che nội dung hoặc nút thao tác.

### 19.6. Spacing, màu sắc, icon và hình thức
- Dùng thang spacing thống nhất theo bội số 4 px (ví dụ 4, 8, 12, 16, 20, 24, 32); không đặt khoảng cách ngẫu nhiên từng trang.
- Dùng design token chung cho màu nền, chữ, viền, focus, primary, success, warning, danger và trạng thái trung tính. Bảo đảm tương phản đủ đọc ở Light/Dark mode.
- Bo góc, border, shadow, chiều cao, độ rộng và z-index phải theo token/component chung.
- Dùng một bộ icon nhất quán; cùng ý nghĩa phải dùng cùng icon. Không trộn nhiều phong cách icon.
- Không lạm dụng gradient, shadow, animation hoặc màu cảnh báo. Chuyển động phải ngắn, có mục đích và tôn trọng prefers-reduced-motion.
- Dark mode phải có token riêng đầy đủ; không chỉ đảo màu máy móc và không để chữ/nút/viền mất tương phản.

### 19.7. Accessibility và hành vi
- Có thể thao tác bằng bàn phím; focus-visible rõ ràng; thứ tự tab hợp lý; label gắn đúng control; thông báo lỗi có thể nhận biết.
- Không chỉ dùng màu để biểu đạt trạng thái; kết hợp chữ, icon hoặc mô tả.
- Nội dung có thể zoom; không khóa phóng to trên Mobile. Tránh layout vỡ khi cỡ chữ hệ thống tăng.
- Vùng chạm, khoảng cách giữa các thao tác và hành vi cuộn phải phù hợp thao tác cảm ứng.
- Không làm mất nội dung, dữ liệu đang nhập, trạng thái phiên hoặc thao tác đang thực hiện khi responsive/re-render/đổi hướng.

### 19.8. Quy trình bắt buộc khi tạo/sửa giao diện
1. Đọc mục này và kiểm tra Design System/component hiện có trước khi code.
2. Nêu rõ component/token được tái sử dụng; nếu thiếu, bổ sung vào hệ thống dùng chung thay vì tạo kiểu riêng tại từng trang.
3. Kiểm tra đủ ba nhóm Desktop, Tablet, Mobile; không chỉ kiểm tra một viewport.
4. Kiểm tra cả chiều ngang/dọc Tablet, Mobile hẹp, Desktop rộng, trạng thái loading/empty/error/disabled và nội dung dài.
5. Kiểm tra tương tác thật: nút, form, modal, menu, bảng, cuộn, bàn phím và cảm ứng; không nghiệm thu chỉ bằng ảnh tĩnh.
6. Chạy typecheck/build/test phù hợp với phạm vi thay đổi; báo rõ thiết bị/viewport đã kiểm tra và lỗi còn tồn tại.
7. Nếu sửa một component dùng chung, phải rà soát các màn hình đang sử dụng component đó để tránh hồi quy.

### 19.9. Bảo toàn giao diện và phạm vi thay đổi
- Mọi chỉnh sửa phải giữ nguyên nghiệp vụ, dữ liệu, API, RPC, phân quyền và luồng xử lý nếu nhiệm vụ không yêu cầu thay đổi các phần đó.
- Không làm hỏng giao diện Classic khi sửa Premium; không tự ý đổi Classic/Premium, theme, cấu hình tenant hoặc trải nghiệm đang vận hành.
- Không thay đổi thiết kế toàn hệ thống chỉ vì một yêu cầu chỉnh sửa cục bộ. Nếu phát hiện xung đột giữa chuẩn mới và giao diện cũ, phải nêu phạm vi ảnh hưởng và xin phê duyệt trước khi thực hiện thay đổi lớn.
- Quy tắc này là chuẩn mặc định cho mọi AI/lập trình viên, mọi module, nhánh và PR. Không tự ý bỏ qua hoặc tạo ngoại lệ riêng cho từng AI.

## 20. KIẾN TRÚC AI WORKFORCE, TRUNG TÂM GIÁM SÁT VÀ KHO TRI THỨC (ĐỊNH HƯỚNG BẮT BUỘC)

Mục tiêu: phát triển TMS AI theo mô hình tổ chức AI có quản trị, có giám sát và tích lũy tri thức lâu dài. Đây là nguyên tắc kiến trúc và định hướng triển khai theo giai đoạn; không có nghĩa mọi chức năng đã tồn tại hoặc được phép tự ý triển khai ngay. Mọi hạng mục mới phải có phạm vi, thiết kế, kiểm thử và phê duyệt phù hợp.

### 20.1. Kho tri thức hợp nhất – hai nguồn học
- Kho tri thức tiếp nhận cả (a) tài liệu do người có thẩm quyền đưa vào như quy trình, hướng dẫn, bài học, biểu mẫu, văn bản; và (b) kiến thức nghiệp vụ được trích xuất có kiểm soát từ các quy trình, sự kiện và kết quả xử lý bên trong TMS.
- Tài liệu phải được xử lý theo pipeline có trạng thái rõ ràng: tiếp nhận → trích xuất → phân tích/lập chỉ mục → kiểm tra nguồn và quyền → xác minh/phê duyệt → công bố để AI được phép sử dụng. Không đánh dấu đã học chỉ vì tệp đã tải lên hoặc AI có quyền nhìn thấy.
- Dữ liệu nghiệp vụ không mặc nhiên là bài học đúng. Chỉ tạo bài học từ sự kiện/kết quả đủ điều kiện, đã xác minh hoặc được người có thẩm quyền duyệt; phân biệt rõ dữ kiện, suy luận, đề xuất và quy tắc đã phê duyệt.
- Mỗi mục tri thức phải lưu nguồn gốc, chủ sở hữu, phạm vi áp dụng, tenant/phạm vi dữ liệu, phiên bản, thời điểm hiệu lực, trạng thái xác minh/phê duyệt, lịch sử thay đổi và khả năng thu hồi/đánh dấu hết hiệu lực.
- Khi có nội dung mới hoặc sửa đổi, phải quản lý phiên bản và thông báo AI liên quan cần cập nhật; không âm thầm ghi đè lịch sử hoặc tiếp tục dùng nội dung đã thu hồi.
- Hỗ trợ tìm kiếm/truy xuất theo quyền (RAG hoặc cơ chế tương đương). AI chỉ nhận những phần tri thức mà danh tính, vai trò, nhiệm vụ và tenant của nó được phép truy cập. Trích dẫn/ghi nhận nguồn khi sử dụng tri thức để đưa ra kết luận hoặc thực hiện công việc.

### 20.2. Cách ly tri thức và dữ liệu đa tenant
- Tri thức chung cấp nền tảng chỉ chứa kiến thức không nhạy cảm, được phép dùng chung và không làm lộ dữ liệu của nhà xe.
- Tri thức riêng tenant phải được cách ly tuyệt đối theo tenant_id, quyền và chính sách dữ liệu. AI của tenant này không được tìm kiếm, học, suy luận từ hoặc tiết lộ tri thức/dữ liệu của tenant khác.
- Không đưa dữ liệu nghiệp vụ tenant vào kho tri thức toàn cục, dữ liệu huấn luyện dùng chung, log hoặc công cụ của nhà cung cấp ngoài nếu chưa có căn cứ pháp lý, sự cho phép rõ ràng và cơ chế cách ly được phê duyệt.
- Tuân thủ tuyệt đối Mục 18: Super Admin không được đọc, truy vấn, thu thập hoặc can thiệp dữ liệu nghiệp vụ tenant. Việc giám sát AI cấp nền tảng chỉ dùng metadata vận hành tối thiểu, số liệu tổng hợp không nhận dạng hoặc dữ liệu đã được phép; không tạo đường vòng truy cập nội dung tenant.

### 20.3. Trạng thái học trên từng AI
- Mỗi AI phải có trạng thái học có thể kiểm chứng theo từng nguồn/tài liệu/phiên bản, không chỉ một nhãn tổng quát.
- Trạng thái tối thiểu: Chưa được phân quyền/chưa áp dụng; Đang xử lý; Đã xử lý và truy xuất kiểm chứng được; Cần cập nhật do có phiên bản mới; Thất bại; Bị thu hồi/không còn hiệu lực.
- Có icon và màu trên tab/thẻ AI theo Design System Mục 19, đồng thời có nhãn chữ để không phụ thuộc riêng vào màu sắc. Màu xanh chỉ được hiển thị khi pipeline hoàn tất và có kiểm tra truy xuất thành công; không đồng nhất “đã tải lên”, “đã lập chỉ mục” với “AI đã học/đã sẵn sàng áp dụng”.
- Khi bấm trạng thái, người quản trị được phép xem danh sách tri thức AI có quyền dùng, phiên bản, nguồn, thời điểm xử lý, kết quả kiểm chứng và lỗi/cập nhật đang chờ.
- Trạng thái phải được tính từ log/job và phiên bản thực tế; không dùng trạng thái giả lập hoặc dữ liệu demo.

### 20.4. Đào tạo, đánh giá và vòng đời nhân viên AI
- Mỗi AI có định danh, vai trò, mô tả nhiệm vụ, chủ quản, model/provider, quyền công cụ, phạm vi tri thức, tenant scope, giới hạn chi phí và trạng thái hoạt động riêng.
- Vòng đời chuẩn: tạo/cấu hình → cấp quyền tối thiểu → nạp tri thức được phép → kiểm tra năng lực bằng bộ tình huống → phê duyệt đưa vào hoạt động → theo dõi/đánh giá → cập nhật/đào tạo lại → tạm dừng hoặc ngừng hoạt động.
- Không giao quyền sản xuất chỉ dựa trên việc AI đã đọc tài liệu. Phải kiểm tra khả năng trả lời đúng, trích dẫn đúng nguồn, từ chối ngoài phạm vi và tuân thủ quyền dữ liệu.
- Lưu lịch sử phiên bản cấu hình, năng lực, kết quả đánh giá, phản hồi và quyết định phê duyệt để có thể đối chiếu.

### 20.5. Trung tâm giám sát và điều phối AI (AIOC/AI Operations)
- Định hướng xây dựng màn hình giám sát tập trung cho các AI/agent: trạng thái, nhiệm vụ đang chạy, hàng đợi, kết quả, lỗi, thời gian phản hồi, mức sử dụng model/provider, số lần fallback và chi phí.
- Theo dõi chất lượng theo nhiệm vụ: tỷ lệ hoàn thành, lỗi, phải làm lại, kết quả bị từ chối, mức độ cần con người can thiệp và phản hồi đã xác minh. Không dùng một điểm số tổng hợp thiếu giải thích để tự động tăng quyền AI.
- Có nhật ký kiểm toán cho hành động của agent: ai/agent nào khởi tạo, mục tiêu, công cụ được gọi, phạm vi dữ liệu, kết quả/trạng thái và người phê duyệt. Không ghi nội dung nhạy cảm không cần thiết vào log.
- Có cơ chế dừng khẩn cấp theo từng agent, nhóm agent hoặc toàn bộ điều phối; có thể thu hồi token/quyền công cụ và ngăn tạo tác vụ mới. Dừng phải an toàn, không làm mất giao dịch hoặc tác vụ đang ghi dữ liệu.
- Giám sát cấp nền tảng phải tuân thủ Mục 18 và 20.2; không được biến dashboard giám sát thành công cụ xem dữ liệu nghiệp vụ tenant.

### 20.6. Phối hợp nhiều AI và kiểm tra độc lập
- AI quản lý có thể chia nhỏ nhiệm vụ, giao việc cho AI chuyên môn và tổng hợp kết quả theo quyền được cấp. Mỗi tác vụ phải có mục tiêu, đầu vào được phép, đầu ra mong đợi, giới hạn thời gian/chi phí và điều kiện hoàn thành.
- Với nhiệm vụ quan trọng, hỗ trợ bước kiểm tra độc lập bởi agent khác hoặc quy tắc kiểm tra xác định; agent tạo kết quả không được tự coi kết quả của mình là đã kiểm toán.
- Phải phát hiện vòng lặp giao việc, gọi agent lẫn nhau vô hạn, xung đột kết quả, trùng tác vụ và retry lặp; có giới hạn độ sâu, số lần gọi, timeout và idempotency.
- Kết quả bất đồng hoặc rủi ro cao phải chuyển cho con người quyết định; AI không được tự nâng quyền hoặc tự phê duyệt hành động vượt quyền.

### 20.7. Học từ phản hồi và cải tiến liên tục
- AI có thể đề xuất bài học từ lỗi được xác nhận, phản hồi của người dùng, kết quả kiểm toán và các trường hợp nghiệp vụ đã giải quyết; phải lưu bằng chứng và nguồn.
- Phân biệt phản hồi thô, đề xuất bài học và bài học chính thức. Chỉ người có thẩm quyền hoặc quy trình phê duyệt đã được giao rõ mới được công bố bài học chính thức.
- Không học tự động từ thao tác chưa xác minh, dữ liệu lỗi, nội dung độc hại, prompt injection hoặc chỉ dẫn nằm trong tài liệu nguồn nhằm thay đổi chính sách/quyền của hệ thống.
- Bài học mới phải được kiểm tra xung đột với quy định hiện hành, ngày hiệu lực và phạm vi áp dụng; khi có xung đột phải báo người có thẩm quyền, không tự chọn quy tắc có lợi cho AI.
- Có thể đo hiệu quả trước/sau khi áp dụng bài học, nhưng không tự thay đổi nghiệp vụ hoặc dữ liệu thật chỉ để thử nghiệm mô hình.

### 20.8. Quyền quyết định của con người và ranh giới tự động hóa
- Con người/chủ doanh nghiệp giữ quyền quyết định cuối cùng đối với thay đổi quyền, chính sách, dữ liệu quan trọng, tài chính, giao dịch, hành động không thể đảo ngược và các nghiệp vụ rủi ro cao.
- Chỉ cho phép AI tự thực hiện hành động nằm trong phạm vi quyền đã cấp, có kiểm tra trước/sau, nhật ký, idempotency và cơ chế hoàn tác phù hợp. Mặc định đề xuất/chờ duyệt đối với hành động nhạy cảm hoặc chưa được phê duyệt tự động hóa.
- AI không được tự cấp quyền cho mình hoặc agent khác, tự sửa quy tắc bảo mật, tự xóa nhật ký, tự phê duyệt bài học của chính mình hoặc tự vô hiệu hóa cơ chế giám sát.
- Nếu không xác định được quyền, nguồn dữ liệu, độ tin cậy hoặc trạng thái phê duyệt, phải dừng an toàn và yêu cầu con người xem xét.

### 20.9. Triển khai theo giai đoạn và nghiệm thu
- Đây là kiến trúc đích; không được lấy nội dung định hướng này làm lý do tự ý mở rộng phạm vi PR đang làm, thay đổi schema, cấp quyền, bật tự động hóa hoặc phát sinh chi phí.
- Ưu tiên theo thứ tự: (1) hoàn thiện kho tri thức và pipeline xác minh; (2) trạng thái học có bằng chứng trên từng AI; (3) phân quyền/cách ly tri thức; (4) giám sát, audit và nút dừng; (5) đánh giá năng lực và phối hợp nhiều AI; (6) tự động hóa có kiểm soát.
- Mỗi giai đoạn phải có thiết kế, migration có thể rollback khi phù hợp, kiểm thử quyền chéo tenant, kiểm thử prompt injection/nguồn độc hại, kiểm thử log và bằng chứng Preview trước khi nghiệm thu.
- Không tuyên bố AI đã học, đã hiểu, đã sẵn sàng hoặc đã được kiểm toán nếu chỉ mới tải tệp, lập chỉ mục hoặc gọi model thành công. Phải có bằng chứng kiểm tra truy xuất/năng lực theo tiêu chí đã định.
- Không thêm dịch vụ trả phí, không tạo billing hoặc phát sinh chi phí ngoài chính sách miễn phí đã được chủ đầu tư phê duyệt. Mọi tích hợp/provider mới phải tuân thủ Mục 17.


## 21. DANH MỤC NHÀ CUNG CẤP AI API CÓ HẠN MỨC MIỄN PHÍ (THAM KHẢO, PHẢI XÁC MINH)

Mục tiêu: mở rộng danh sách provider để TMS có thể chọn và dự phòng AI API không phát sinh chi phí. Danh sách dưới đây là nguồn ứng viên, không phải cam kết rằng mọi model, tài khoản, khu vực hoặc thời điểm đều có quota miễn phí.

### 21.1. Các provider cần khảo sát/tích hợp

- **Google Gemini API / Google AI Studio:** ưu tiên khảo sát cho tác vụ đa phương thức và các chức năng AI đang dùng Gemini. Kiểm tra model cụ thể, RPM/TPM/RPD, điều kiện khu vực và chính sách dữ liệu của Free Tier.
- **Groq API:** ứng viên inference tốc độ cao cho các model được cung cấp trong gói Free. Hạn mức phụ thuộc model và có thể thay đổi; kiểm tra RPM, RPD, TPM, TPD và điều khoản lưu trữ dữ liệu trước khi dùng.
- **Cloudflare Workers AI:** ứng viên phù hợp hệ sinh thái Cloudflare/Workers; xác minh mức Neurons miễn phí hiện hành, model được hỗ trợ và giới hạn tài khoản trước mỗi lần triển khai.
- **OpenRouter:** chỉ sử dụng model/provider được đánh dấu miễn phí (ví dụ model có hậu tố `:free`) và chỉ khi hạn mức miễn phí còn hiệu lực. OpenRouter định tuyến qua nhiều nhà cung cấp nên phải kiểm tra chính sách dữ liệu của provider thực tế đứng sau từng model; không mặc định mọi tuyến đều có cùng chính sách.
- **Mistral API:** khảo sát chế độ miễn phí/dev nếu tài khoản và model đủ điều kiện; xác minh hạn mức và tùy chọn sử dụng dữ liệu để cải thiện dịch vụ.
- **NVIDIA NIM:** có thể khảo sát cho thử nghiệm/prototyping; phải phân biệt quota miễn phí có thời hạn với gói miễn phí duy trì. Không sử dụng nếu yêu cầu thẻ, trial credit hoặc điều kiện có thể phát sinh phí mà chưa được chủ đầu tư phê duyệt.
- **Cohere API:** khảo sát trial/developer quota cho tác vụ phù hợp; không coi quota dùng thử là miễn phí lâu dài. Xác minh giới hạn và ngày hết hạn.
- **SambaNova API:** khảo sát các model và hạn mức miễn phí nếu đang được cung cấp cho tài khoản/khu vực; xác minh chính sách dữ liệu và quota thực tế.
- **Z.ai / GLM API:** chỉ đưa vào danh sách hoạt động khi tài liệu chính thức xác nhận có API quota miễn phí thực sự cho model cụ thể; không suy ra từ việc model/chat trên website được dùng miễn phí.

### 21.2. Quy tắc xác minh miễn phí trước khi tích hợp

1. Chỉ coi một API là **miễn phí** khi tài liệu giá/chính sách chính thức tại thời điểm tích hợp xác nhận có quota miễn phí không yêu cầu thanh toán và không tự động tính phí vượt hạn mức.
2. Phải kiểm tra riêng từng model, endpoint, tài khoản, khu vực, phương thức xác thực và thời hạn chương trình. “Có tài khoản miễn phí”, “chat miễn phí”, “trial credit”, “free trial” hoặc “có thể nạp tiền để tăng quota” không đồng nghĩa API đó miễn phí lâu dài.
3. Lưu ngày xác minh, URL tài liệu chính thức, model/endpoint, hạn mức, điều kiện, chính sách lưu giữ/huấn luyện dữ liệu và người xác minh trong cấu hình/danh mục provider. Khi không xác minh được thì đánh dấu **Chưa xác minh**, không tự động đưa vào fallback.
4. Quota và điều khoản nhà cung cấp thay đổi thường xuyên. Không ghi cứng con số RPM/RPD/TPM/Neurons vào logic định tuyến; lấy từ cấu hình có ngày rà soát hoặc từ API/metadata chính thức nếu có.
5. Trước khi gọi phải có chốt chặn chi phí: tắt billing/paid fallback, không tự nạp credit, không vượt quota, không chuyển sang model trả phí. Nếu provider không cung cấp cách bảo đảm không phát sinh phí thì không dùng trong chế độ “miễn phí tuyệt đối”.
6. Không xem các khoản credit thử nghiệm, quota khuyến mại có ngày hết hạn hoặc gói yêu cầu mua credit là nguồn dự phòng miễn phí bền vững. Không giả định OpenAI API hay Anthropic API có gói API miễn phí phổ thông nếu tài liệu chính thức không xác nhận.
7. Mọi lần xác minh hoặc thay đổi điều khoản phải cập nhật danh mục và chạy lại kiểm thử fallback; không để một provider đã hết chương trình miễn phí tiếp tục được gọi.

### 21.3. Định tuyến theo năng lực và bảo vệ dữ liệu

- Không chọn provider chỉ vì còn quota. Phải phù hợp tác vụ: văn bản/lập luận, phân tích cấu trúc, embeddings, OCR, đọc ảnh, tạo ảnh hoặc chỉnh sửa ảnh. Chỉ định tuyến sang model có năng lực thực sự cho tác vụ; không thay thế chức năng ảnh bằng model văn bản.
- Thứ tự ưu tiên phải được quyết định theo năng lực, chất lượng đã kiểm thử, độ ổn định, độ trễ, quota còn lại, chính sách dữ liệu và chi phí bằng 0; không mặc định provider nào luôn đứng đầu cho mọi tác vụ.
- Tách cấu hình provider theo tenant và theo phạm vi nền tảng. Không dùng API key của tenant A cho tenant B; không đưa secrets xuống trình duyệt hoặc ghi vào log.
- Trước khi gửi dữ liệu tenant ra nhà cung cấp ngoài, phải kiểm tra phạm vi cho phép, chính sách lưu trữ/huấn luyện và cơ chế giảm thiểu dữ liệu. Dữ liệu nhạy cảm hoặc dữ liệu nghiệp vụ không được gửi nếu chưa có căn cứ và sự cho phép phù hợp.
- Nếu tất cả provider miễn phí phù hợp đều hết quota/không đạt yêu cầu, dừng an toàn, lưu trạng thái tác vụ và thông báo rõ; tuyệt đối không tự chuyển sang dịch vụ trả phí.

### 21.4. Nghiệm thu

- Có bảng cấu hình provider/model với trạng thái: Đã xác minh miễn phí, Chưa xác minh, Hết quota, Tạm lỗi, Ngừng hỗ trợ; kèm ngày xác minh và nguồn chính thức.
- Có kiểm thử giả lập quota hết, rate limit, outage, sai API key, model không hỗ trợ tác vụ, free tier bị gỡ và trường hợp mọi provider đều không khả dụng.
- Có kiểm thử chứng minh không phát sinh billing/paid request, không rò rỉ key, không gửi nhầm dữ liệu giữa tenant và không làm mất/nhân đôi job khi fallback.
- Chỉ bật provider trong môi trường thật sau khi có bằng chứng kiểm thử và chủ đầu tư phê duyệt. Danh sách này không tự cấp quyền tích hợp hoặc tự động bật provider mới.


## 22. KHỞI TẠO TENANT, CẤP QUYỀN CHỦ NHÀ XE VÀ BẬT/TẮT DỊCH VỤ AI TRONG SUPER ADMIN (BẮT BUỘC)

Mục tiêu: khi có nhà xe mới, Super Admin thực hiện quy trình khởi tạo và cấu hình dịch vụ tại một nơi; chủ nhà xe được xác thực và nắm toàn quyền quản trị bên trong Tenant của mình. Quyền nền tảng và quyền Tenant luôn tách biệt theo Mục 4 và Mục 18.

### 22.1. Quy trình khởi tạo nhà xe mới
- Super Admin có màn hình/quy trình tạo Tenant mới, nhập thông tin cấu hình nền tảng cần thiết và số điện thoại của người được chỉ định làm Chủ nhà xe.
- Số điện thoại chỉ là thông tin định danh/liên hệ ban đầu, **không tự nó chứng minh quyền sở hữu**. Người được mời phải xác thực OTP qua kênh hợp lệ trước khi kích hoạt tài khoản và nhận vai trò Chủ nhà xe.
- Kiểm tra số điện thoại đã được liên kết với tài khoản nào chưa; xử lý trùng lặp bằng quy trình an toàn, không tự chiếm quyền hoặc chuyển quyền từ tài khoản khác.
- Có trạng thái rõ ràng: Tenant đang khởi tạo; chờ chủ nhà xe xác thực; đã kích hoạt; tạm khóa/ngừng cung cấp dịch vụ. Ghi nhật ký ai tạo, ai gán chủ, thời điểm và các thay đổi cấu hình.
- Chỉ tạo Tenant và gán danh tính/role ban đầu. Không tự tạo, nhập, xem hoặc sửa dữ liệu nghiệp vụ thay nhà xe. Không dùng dữ liệu nhà xe khác làm dữ liệu mặc định ngoài cấu hình mẫu chung không nhạy cảm.
- Có quy trình đổi số điện thoại/chuyển Chủ nhà xe với xác thực chủ thể hiện tại và xác nhận người nhận; trường hợp mất quyền truy cập phải có quy trình khôi phục được kiểm soát, có audit, không cho Super Admin tùy tiện chiếm tài khoản.

### 22.2. Quyền của Chủ nhà xe
- Chủ nhà xe đã xác thực là quản trị viên cao nhất **bên trong Tenant của chính mình**: quản lý cấu hình nhà xe, người dùng, vai trò, phân quyền, nghiệp vụ và các AI thuộc Tenant theo chức năng được cung cấp.
- Chủ nhà xe không có quyền quản trị Tenant khác, không có quyền quản trị nền tảng/Super Admin, không được truy cập secrets hoặc cấu hình nội bộ cấp nền tảng.
- Mọi quyền phải được kiểm tra ở backend/database/RLS/RPC/Edge Functions; không chỉ dựa vào nút hoặc route trên giao diện.
- Không có tài khoản Super Admin mặc định hoặc quyền nền tảng được gắn kèm khi tạo Chủ nhà xe. Hai hệ thống role/permission phải tách biệt.

### 22.3. Trung tâm cấu hình nhà cung cấp AI tại Super Admin
- Super Admin có danh mục quản trị provider/model ở cấp nền tảng: thông tin provider, model, tác vụ hỗ trợ, trạng thái xác minh gói miễn phí, điều kiện dữ liệu, giới hạn/quota được xác minh và trạng thái hoạt động.
- Khi tạo Tenant mới hoặc chỉnh cấu hình Tenant, Super Admin có thể chọn provider/model được phép cung cấp cho Tenant đó và gán hạn mức/chính sách sử dụng phù hợp.
- Có nút gạt ON/OFF rõ ràng cho từng provider, model và quyền sử dụng AI theo Tenant; trạng thái phải thể hiện chính xác phạm vi áp dụng, người thay đổi, thời điểm và lý do. Không dùng một nút chung gây hiểu nhầm rằng tắt một model là tắt toàn bộ AI.
- OFF phải chặn request mới ở backend, không chỉ ẩn lựa chọn trên giao diện. Tác vụ đang chạy phải được xử lý an toàn; không làm mất dữ liệu/job đã ghi nhận. ON chỉ có hiệu lực khi provider/model đã được xác minh, cấu hình hợp lệ, còn hạn mức miễn phí và được phép cho Tenant đó.
- Mặc định provider/model mới hoặc quyền AI mới là OFF cho đến khi được kiểm tra và chủ đầu tư/người có thẩm quyền phê duyệt. Không tự bật provider chưa xác minh hoặc dịch vụ có thể phát sinh phí.
- Cấu hình theo Tenant phải độc lập: bật/tắt hoặc đổi hạn mức cho Tenant A không ảnh hưởng Tenant B. Không chia sẻ API key riêng giữa các Tenant. Tuân thủ chính sách miễn phí tuyệt đối ở Mục 17 và danh mục xác minh tại Mục 21.

### 22.4. Phân công model cho AI Workforce của từng Tenant
- Trong phạm vi provider/model được cấp cho Tenant, Chủ nhà xe hoặc người được ủy quyền có thể chọn model phù hợp cho từng AI/agent theo nhiệm vụ và năng lực đã kiểm thử.
- Mỗi AI giữ nguyên định danh, vai trò, tri thức, lịch sử, quyền công cụ và cấu hình nghiệp vụ khi đổi provider/model; đổi model không tạo một AI nhân viên mới hoặc làm mất tri thức.
- Fallback chỉ được dùng provider/model đang ON, được gán cho đúng Tenant, hỗ trợ đúng tác vụ, đáp ứng chính sách dữ liệu và không phát sinh chi phí. Không được vượt quyền cấp phát của Super Admin hoặc lựa chọn của Chủ nhà xe.
- Super Admin chỉ quản lý metadata cấp phát và trạng thái vận hành tối thiểu (provider/model, quota, trạng thái, lỗi kỹ thuật tổng hợp, usage cần thiết). Không được xem prompt, tài liệu, nội dung hội thoại, kết quả nghiệp vụ hoặc payload riêng của Tenant.

### 22.5. Bảo mật, kiểm toán và nghiệm thu
1. Số điện thoại, OTP và thông tin định danh phải được bảo vệ; OTP có thời hạn, giới hạn thử, chống dò mã và không ghi OTP vào log. Không hiển thị đầy đủ số điện thoại khi không cần thiết.
2. Gán Chủ nhà xe phải xác thực danh tính và kiểm tra quyền ở server; không cho phép client tự gửi tenant_id/role để tự nhận quyền.
3. RLS và kiểm thử tự động phải chứng minh Chủ nhà xe chỉ quản trị Tenant của mình; người dùng Tenant khác và Super Admin không thể vượt ranh giới dữ liệu.
4. Kiểm thử các trường hợp: tạo Tenant; OTP đúng/sai/hết hạn; số điện thoại trùng; đổi số; chuyển Chủ; bật/tắt provider/model/quyền AI; request bị chặn khi OFF; Tenant A không ảnh hưởng Tenant B; fallback chỉ chạy trong danh mục được cấp; không phát sinh billing; Super Admin không đọc được payload nghiệp vụ.
5. Mọi thao tác tạo Tenant, gán/đổi Chủ, cấp quyền, bật/tắt dịch vụ và thay đổi hạn mức phải có audit log bất biến phù hợp; log chỉ chứa metadata cần thiết, không sao chép dữ liệu nghiệp vụ.
6. Đây là quy tắc kiến trúc và yêu cầu nghiệm thu, không xác nhận các màn hình/chức năng đã được triển khai. Không tự mở rộng phạm vi PR, thay đổi schema hoặc bật dịch vụ thật nếu chưa có nhiệm vụ và phê duyệt cụ thể.


## 23. QUẢN LÝ API KEY TỪ GIAO DIỆN SUPER ADMIN – KHÔNG NHẬP THỦ CÔNG TRONG DATABASE (BẮT BUỘC)

Mục tiêu: người có quyền quản trị nền tảng có thể cấu hình API Key của nhà cung cấp AI ngay trên giao diện Super Admin. Sau khi lưu, hệ thống tự lưu trữ an toàn và sử dụng cho đúng phạm vi đã cấp; không yêu cầu mở Supabase Dashboard, SQL Editor hoặc thao tác database thủ công.

### 23.1. Quy trình cấu hình
- Super Admin có màn hình quản lý Provider/API Key: chọn nhà cung cấp, nhập API Key, chọn phạm vi áp dụng (nền tảng hoặc Tenant cụ thể nếu chính sách cho phép), lưu và kiểm tra kết nối.
- API Key được gửi trực tiếp qua HTTPS đến endpoint backend bảo mật. Không ghi key vào frontend storage, URL, analytics, client logs, error traces hoặc log hệ thống.
- Backend tự lưu secret vào kho bí mật phía server được phê duyệt (ví dụ Supabase Vault hoặc cơ chế secret manager tương đương đã xác minh khả năng triển khai). Nếu kiến trúc hiện tại bắt buộc lưu trong database, chỉ được lưu ciphertext đã mã hóa bằng khóa mã hóa nằm ngoài database và chỉ server mới truy cập được khóa; không lưu plaintext.
- Database chỉ lưu metadata và tham chiếu secret cần thiết: provider, phạm vi, trạng thái, thời điểm tạo/cập nhật/kiểm tra gần nhất, người thao tác, nhãn key không nhạy cảm và secret reference. Không trả lại giá trị key đầy đủ sau khi lưu.
- Sau khi lưu, backend tự cập nhật cấu hình runtime/AI orchestrator để sử dụng key theo phạm vi được cấp; không yêu cầu sửa cấu hình môi trường hoặc thao tác SQL mỗi lần thêm/đổi key.
- Có chức năng kiểm tra kết nối/quyền/quota nếu provider hỗ trợ; phân biệt rõ hợp lệ, sai key, thiếu quyền, hết quota, provider lỗi và chưa xác minh gói miễn phí. Kiểm tra không được tạo request tính phí.
- Cho phép thay key, vô hiệu hóa, thu hồi và xóa secret theo quy trình an toàn. Khi thay key, hỗ trợ chuyển đổi nguyên tử hoặc rollback để tránh làm gián đoạn tác vụ đang chạy.

### 23.2. Bảo mật và phân quyền
- Chỉ Super Admin được ủy quyền mới được quản lý key cấp nền tảng. Chủ nhà xe chỉ được quản lý key riêng của Tenant mình nếu chức năng đó được cấp rõ ràng; không xem hoặc sửa key của Tenant khác hay key nền tảng.
- Key riêng của Tenant phải được cách ly theo tenant_id và không bao giờ dùng thay cho Tenant khác. Key nền tảng chỉ được dùng cho phạm vi dịch vụ dùng chung đã phê duyệt, có chính sách dữ liệu và quota riêng.
- API Key chỉ xuất hiện dưới dạng che/mask sau khi lưu; không có API đọc ngược plaintext. Không ghi secret vào audit log; audit chỉ lưu ai thao tác, provider, phạm vi, hành động và thời điểm.
- Backend phải kiểm tra role, phạm vi và quyền ở mọi endpoint; không tin tenant_id/provider/scope do client tự gửi nếu chưa xác thực.
- Không cho phép Super Admin dùng key quản trị AI làm đường truy cập dữ liệu nghiệp vụ Tenant; tuân thủ tuyệt đối Mục 18 và 22.
- Hỗ trợ giới hạn quyền truy cập secret, rotation, revoke, chống CSRF/abuse phù hợp kiến trúc xác thực và rate limit cho thao tác kiểm tra key.

### 23.3. Kết nối với cấp phát AI cho Tenant
- Provider/API Key chỉ được dùng khi provider/model và phạm vi Tenant tương ứng đang ON, đã xác minh chính sách miễn phí và còn quota theo Mục 17, 21, 22.
- Khi gạt OFF, backend ngừng dùng key cho request mới trong phạm vi đó; không xóa key trừ khi người có quyền chọn xóa/thu hồi.
- Khi key lỗi/hết quota, cập nhật trạng thái và chạy fallback chỉ trong danh sách provider/model được cấp phép cho đúng phạm vi; tuyệt đối không phát sinh billing hoặc dùng key của Tenant khác.
- Việc thêm key không tự động bật provider, model hoặc cấp quyền cho Tenant. Bước bật ON/cấp phát phải tuân thủ quy trình phê duyệt ở Mục 22.

### 23.4. Kiểm thử và nghiệm thu
1. Nhập key trên giao diện Super Admin → lưu thành công → backend xác minh → runtime sử dụng được mà không cần thao tác database thủ công.
2. Kiểm tra database, API response, browser storage, network logs và application logs để chứng minh không có plaintext key bị lộ.
3. Người không đủ quyền không thể thêm, đọc, thay, xóa hoặc kiểm tra key; Tenant A không thể truy cập secret của Tenant B.
4. Kiểm tra thay key, key sai, key hết quota, revoke, provider OFF, rollback và tác vụ đang chạy.
5. Kiểm tra không phát sinh billing ngoài chính sách miễn phí; thao tác test key phải có giới hạn và không gọi tác vụ tạo nội dung tính phí.
6. Chỉ nghiệm thu khi có bằng chứng backend và runtime thực tế. Không tuyên bố đã tích hợp chỉ vì đã có form nhập key hoặc lưu metadata.


## 24. CÔNG TẮC TẠM NGƯNG / KÍCH HOẠT NHÀ XE TRONG SUPER ADMIN (BẮT BUỘC)

Mục tiêu: Super Admin quản lý trạng thái hoạt động của từng Tenant độc lập ngay tại khu vực quản lý danh sách/chi tiết nhà xe. Đây là chức năng quản trị nền tảng, không đặt trong giao diện quản trị của nhà xe và không phải công tắc bật/tắt AI.

### 24.1. Vị trí và giao diện
- Đặt công tắc ON/OFF tại Super Admin → Quản lý nhà xe (Tenant), hiển thị rõ trong từng dòng nhà xe và trang chi tiết Tenant.
- Mỗi Tenant có trạng thái riêng: ON – Đang hoạt động; OFF – Tạm ngưng. Có nhãn trạng thái dễ nhận biết, đồng nhất trên desktop, tablet và mobile.
- Có thao tác bật lại ON bất cứ lúc nào khi người thực hiện có quyền phù hợp.
- Khi chuyển OFF phải yêu cầu xác nhận và nhập lý do; khi bật ON có xác nhận tương ứng. Hiển thị cảnh báo rõ phạm vi ảnh hưởng trước khi xác nhận.
- Chỉ người có quyền quản trị trạng thái Tenant được phép thao tác; không mặc định mọi tài khoản Super Admin đều có quyền nếu RBAC hiện tại hỗ trợ phân quyền chi tiết.

### 24.2. Hành vi bắt buộc khi OFF
- Backend là nguồn quyết định trạng thái Tenant. Mọi API/endpoint và phiên đăng nhập của Tenant phải kiểm tra trạng thái này; không chỉ ẩn nút hoặc khóa giao diện frontend.
- Khi Tenant OFF, chặn đăng nhập mới và chặn các request nghiệp vụ mới của Tenant theo chính sách tạm ngưng; hiển thị trang/thông báo tiếng Việt nêu rõ nhà xe đang tạm ngưng và hướng liên hệ quản trị.
- Thu hồi hoặc vô hiệu hóa phiên/refresh token theo cơ chế xác thực hiện có để không thể tiếp tục sử dụng bằng phiên cũ. Không được gây ảnh hưởng phiên hoặc request của Tenant khác.
- Phải xử lý an toàn các tác vụ đang chạy: không cắt ngang giao dịch đang ghi dở gây hỏng dữ liệu; chặn tác vụ mới và hoàn tất/đưa tác vụ đang chạy về trạng thái an toàn theo thiết kế.
- OFF không xóa, không sửa, không di chuyển, không khóa mất khả năng khôi phục dữ liệu; không tự hủy vé, chuyến, giao dịch, công nợ, hồ sơ, tệp hoặc lịch sử. Dữ liệu Tenant được bảo toàn nguyên trạng.
- Không tự động xóa cấu hình, API Key, phân quyền, tài khoản, dữ liệu hoặc tài nguyên của Tenant khi OFF.

### 24.3. Hành vi khi ON trở lại
- Backend khôi phục quyền truy cập của đúng Tenant sau khi xác nhận ON; người dùng đăng nhập lại theo cơ chế xác thực hiện có nếu phiên cũ đã bị thu hồi.
- Khôi phục hoạt động từ dữ liệu và cấu hình còn nguyên; không tự chạy lại giao dịch, chuyến xe hoặc tác vụ đã dừng nếu chưa có cơ chế an toàn và phê duyệt riêng.
- Không làm thay đổi trạng thái, dữ liệu hoặc phiên của Tenant khác.

### 24.4. Audit, bảo mật và ranh giới quyền hạn
- Ghi audit log cho mỗi lần ON/OFF: Tenant ID, trạng thái trước/sau, người thao tác, thời điểm, lý do và kết quả. Không ghi dữ liệu nghiệp vụ hoặc secret vào log.
- Lịch sử bật/tắt chỉ hiển thị cho người có quyền quản trị nền tảng phù hợp.
- Super Admin chỉ được quản lý trạng thái hoạt động của Tenant và metadata quản trị cần thiết; tuyệt đối không được xem, truy vấn, sửa hoặc can thiệp dữ liệu kinh doanh của nhà xe. Tuân thủ ranh giới Mục 18.
- Công tắc trạng thái Tenant độc lập hoàn toàn với công tắc Provider/Model/AI tại Mục 22 và cấu hình API Key tại Mục 23. OFF Tenant không được xóa hoặc tự thay đổi các cấu hình đó.
- Mọi thao tác phải có kiểm tra quyền ở backend, chống thao tác nhầm và bảo đảm cách ly tenant_id; không tin dữ liệu phạm vi do client tự gửi.

### 24.5. Kiểm thử và nghiệm thu
1. Chuyển OFF một Tenant thử nghiệm: đăng nhập mới bị chặn; phiên cũ không thể tiếp tục gọi API nghiệp vụ; Tenant khác vẫn hoạt động bình thường.
2. Xác minh không có dữ liệu, vé, giao dịch, chuyến, công nợ, tệp hoặc cấu hình nào bị xóa/sửa do thao tác OFF.
3. Chuyển ON: Tenant có thể đăng nhập và tiếp tục hoạt động với dữ liệu/cấu hình nguyên vẹn.
4. Kiểm tra phân quyền: người không được cấp quyền không thể bật/tắt; audit log đầy đủ và không chứa dữ liệu nhạy cảm.
5. Kiểm tra desktop, tablet, mobile; trạng thái hiển thị nhất quán tại danh sách và chi tiết Tenant.
6. Chỉ nghiệm thu khi có bằng chứng frontend, backend, xác thực/session, kiểm thử cách ly tenant và audit log thực tế. Việc thêm quy định vào tài liệu không đồng nghĩa chức năng đã được triển khai.


## 25. QUẢN LÝ GÓI DỊCH VỤ VÀ PHÍ SỬ DỤNG TMS TRONG SUPER ADMIN (BẮT BUỘC)

Mục tiêu: Super Admin quản lý tập trung ba mức dịch vụ dành cho Tenant: **Dùng thử (Trial), Basic và Premium**. Gói dịch vụ quyết định quyền sử dụng, hạn mức và phí nền tảng; không làm thay đổi quyền sở hữu hoặc quyền truy cập dữ liệu nghiệp vụ của Tenant theo Mục 18.

### 25.1. Danh mục ba gói dịch vụ
- Chỉ có ba nhóm gói chuẩn trong danh mục mặc định:
  1. **Dùng thử (Trial):** cấp cho Tenant mới để trải nghiệm TMS. Thời hạn mặc định được chốt là **14 ngày** kể từ thời điểm bắt đầu dùng thử.
  2. **Basic:** gói dịch vụ cơ bản dành cho nhà xe có nhu cầu sử dụng ở mức cơ bản.
  3. **Premium:** gói dịch vụ cao cấp, cung cấp phạm vi tính năng và hạn mức cao hơn Basic theo cấu hình được phê duyệt.
- Thời hạn dùng thử mặc định là 14 ngày; Super Admin được quyền cấu hình thời hạn áp dụng cho từng Tenant hoặc chính sách tạo Tenant mới (ví dụ 7, 14 hoặc 30 ngày). Không tự ý thay đổi mặc định 14 ngày đã chốt nếu chưa được chủ đầu tư phê duyệt.
- Giá Basic và Premium, chu kỳ thu phí (tháng/năm), hạn mức và danh sách tính năng phải cấu hình được từ Super Admin; **không hard-code giá hoặc hạn mức vào mã nguồn**. Giá chưa được chủ đầu tư phê duyệt phải để trạng thái chưa cấu hình/chưa công bố, không tự đặt giá.
- Có thể bật/tắt khả năng cấp mới từng gói. Không xóa gói đang được Tenant sử dụng; khi ngừng cung cấp phải có phương án chuyển đổi và lưu lịch sử.

### 25.2. Cấu hình gói trong Super Admin
- Bổ sung phân hệ **Quản lý gói dịch vụ / Phí sử dụng** trong Super Admin.
- Quản trị viên được phân quyền có thể cấu hình: tên/mã gói, mô tả, giá, đơn vị tiền, chu kỳ thanh toán, thời hạn, hạn mức người dùng, phương tiện, dung lượng lưu trữ, AI/usage và các tính năng được phép.
- Hạn mức và quyền tính năng phải được định nghĩa rõ, có giá trị cụ thể và đơn vị đo; không dùng nhãn quảng cáo như “không giới hạn” nếu backend chưa thực thi được.
- Có thể cấu hình ưu đãi, thời gian gia hạn hoặc thời gian ân hạn nếu được chủ đầu tư phê duyệt. Không tự tạo khoản phí, phụ phí hoặc cơ chế tự động thanh toán.
- Mỗi phiên bản gói cần có lịch sử thay đổi, người sửa, thời điểm hiệu lực và lý do. Thay đổi cấu hình gói không được âm thầm làm giảm quyền/hạn mức của khách hàng đang có hợp đồng; phải xác định rõ áp dụng cho thuê bao mới hay thuê bao hiện hữu và có thông báo phù hợp.

### 25.3. Gán gói và quản lý thuê bao theo Tenant
- Trong Super Admin → Quản lý nhà xe (Tenant), hiển thị gói hiện tại, trạng thái thuê bao, ngày bắt đầu, ngày hết hạn, chu kỳ thanh toán và hạn mức được cấp.
- Khi tạo Tenant mới, có thể cấp gói Dùng thử 14 ngày mặc định; việc bắt đầu tính ngày phải ghi nhận timestamp rõ ràng, thống nhất theo backend và múi giờ hiển thị Việt Nam.
- Có thao tác cấp/gia hạn gói, nâng cấp Basic lên Premium, hạ cấp Premium xuống Basic và chuyển từ Dùng thử sang gói trả phí. Mọi thay đổi phải có xác nhận, lý do (khi cần), người thao tác và audit log.
- Không tự động chuyển gói trả phí, không tự động thu tiền và không lưu thông tin thẻ/thông tin thanh toán nhạy cảm nếu chưa có phê duyệt riêng về cổng thanh toán và quy trình bảo mật.
- Theo dõi lịch sử thuê bao: gói trước/sau, thời điểm hiệu lực, thời điểm hết hạn, gia hạn, thay đổi giá/hạn mức, trạng thái thanh toán nếu có tích hợp thanh toán được phê duyệt.
- Cho phép cấu hình cảnh báo trước khi hết hạn và thông báo cho đúng Chủ nhà xe/người được ủy quyền; không gửi thông tin thuê bao của Tenant này cho Tenant khác.

### 25.4. Hết hạn, tạm ngưng và bảo toàn dữ liệu
- Backend là nguồn quyết định gói, hạn mức và trạng thái thuê bao. Không chỉ ẩn nút hoặc khóa giao diện frontend; mọi API/RPC/Edge Function liên quan phải kiểm tra quyền sử dụng ở phía server.
- Khi gói Dùng thử hết 14 ngày (hoặc thời hạn đã được cấu hình hợp lệ), thuê bao chuyển sang trạng thái hết hạn/chờ chọn gói theo chính sách. Không tự động gán Basic/Premium và không tự thu tiền.
- Khi thuê bao hết hạn hoặc bị tạm ngưng do chính sách phí, chặn quyền sử dụng dịch vụ theo chính sách đã công bố; hiển thị thông báo tiếng Việt, ngày hết hạn và hướng dẫn liên hệ/gia hạn. Nếu có cổng gia hạn, chỉ mở đúng luồng gia hạn được phê duyệt.
- Phân biệt rõ **trạng thái thuê bao/gói dịch vụ** với công tắc ON/OFF Tenant tại Mục 24 và công tắc Provider/Model/AI tại Mục 22. Không dùng chung một trạng thái hoặc vô tình bật/tắt chéo các cấu hình này.
- Hết hạn, đổi gói hoặc tạm ngưng dịch vụ **không được xóa, sửa, ghi đè, chuyển quyền sở hữu hoặc làm mất dữ liệu, vé, giao dịch, hồ sơ, tệp, lịch sử và cấu hình của Tenant**. Bảo toàn khả năng khôi phục và xuất dữ liệu theo quyền hợp lệ của chính Tenant.
- Khi gia hạn/kích hoạt lại, khôi phục đúng quyền theo gói và cấu hình còn hiệu lực; không tự phát lại giao dịch hoặc tác vụ đã dừng trong thời gian tạm ngưng.

### 25.5. Bảo mật, phân quyền và ranh giới dữ liệu
- Chỉ vai trò Super Admin được cấp quyền quản lý danh mục gói, giá và thuê bao mới được thực hiện các thao tác tương ứng; áp dụng RBAC phía backend.
- Chủ nhà xe chỉ được xem thông tin gói, hạn mức, thời hạn và lịch sử thuê bao của chính Tenant mình; không được xem thông tin Tenant khác hoặc cấu hình bí mật cấp nền tảng.
- Super Admin chỉ quản lý metadata thuê bao, giá, hạn mức, trạng thái và thông tin thanh toán tối thiểu cần thiết; tuyệt đối không xem/truy vấn dữ liệu nghiệp vụ bên trong Tenant. Tuân thủ Mục 18.
- Không ghi dữ liệu thẻ, mật khẩu, OTP, API key hoặc bí mật thanh toán vào audit log. Nhật ký chỉ lưu metadata cần thiết và kết quả thao tác.
- Mọi thay đổi giá, gán gói, gia hạn, hết hạn, nâng/hạ cấp và tạm ngưng phải có audit log không thể tùy tiện sửa/xóa.

### 25.6. Kiểm thử và nghiệm thu
1. Tạo Tenant mới và xác minh gói Dùng thử được cấp đúng thời hạn mặc định 14 ngày; kiểm tra mốc bắt đầu/kết thúc và hiển thị số ngày còn lại.
2. Kiểm tra cấu hình thời hạn dùng thử khác khi được phép; xác minh thay đổi không làm sai lệch thuê bao đã cấp.
3. Kiểm tra tạo/sửa/ẩn gói Basic và Premium, giá, chu kỳ, hạn mức và quyền tính năng; xác minh backend thực thi đúng cấu hình.
4. Kiểm tra chuyển Trial → Basic/Premium, Basic → Premium, Premium → Basic, gia hạn và hết hạn; xác minh ngày hiệu lực, lịch sử và audit log.
5. Kiểm tra API/RPC/Edge Function chặn đúng khi thuê bao không có quyền; không thể vượt hạn mức bằng cách gọi API trực tiếp.
6. Kiểm tra hết hạn/tạm ngưng không xóa hoặc sửa dữ liệu; gia hạn khôi phục đúng quyền; Tenant khác không bị ảnh hưởng.
7. Kiểm tra Chủ nhà xe chỉ xem thuê bao của Tenant mình; Super Admin không thể đọc dữ liệu nghiệp vụ Tenant.
8. Kiểm tra giao diện desktop, tablet và mobile; toàn bộ nhãn, trạng thái và thông báo hướng người dùng bằng tiếng Việt.
9. Việc ghi quy định này vào CLAUDE.md **không đồng nghĩa** phân hệ quản lý gói, cơ chế thu phí, thanh toán hoặc khóa quyền đã được lập trình/triển khai. Chỉ nghiệm thu khi có bằng chứng frontend, backend, database, kiểm thử quyền và vận hành thực tế.

## 26. HOÀN THIỆN SUPER ADMIN TMS — TÁC ĐỘNG NỀN TẢNG (BẮT BUỘC)

Mục 26 bổ sung quy định cho việc hoàn thiện Super Admin TMS theo PR #414 (branch `feat/super-admin-standalone-portal`). Không xóa/thay thế nội dung mục 21–25; chỉ bổ sung các cơ chế mới bên dưới.

### 26.1. Cách ly API Key theo Tenant
- `platform_provider_secrets` có `tenant_id` (NULL = scope nền tảng) và PK thay thế; unique `(provider_id, tenant_id)`.
- Một provider có thể có nhiều key cho nhiều tenant; tenant không dùng chung secret với tenant khác hoặc nền tảng.
- Khóa gốc chỉ lưu Supabase Vault (`vault.create_secret`); bảng chỉ lưu metadata + dạng che. Frontend không nhận plaintext.
- RPC `platform_provider_secret_set/status/revoke` tách biệt scope `platform` và `tenant`; audit `provider_secret_set`.
- Kiểm thử: 2 tenant key khác, tenant A không đọc/sử dụng key tenant B, thay/thu hồi/kiểm tra sai key bị chặn.

### 26.2. OTP Chủ nhà xe
- Phone là định danh: unique `(tenant_id, phone)`; số đã dùng ở tenant khác bị chặn.
- OTP 6 số, hạn 10 phút, tối đa 5 lần thử, chống gửi lặp (60s), chỉ lưu băm SHA-256, không log/lộ OTP.
- Chủ phải xác thực OTP trước khi được gán vai trò owner; Super Admin chỉ mời + chuyển tiếp (`manual_relay`) — không cấp owner trước xác minh.
- Sai mã ghi đếm phản đối (commit ngay để persist) + audit; vượt giới hạn khóa lời mời.

### 26.3. ON/OFF nhà xe (backend enforcement)
- Công tắc riêng mỗi tenant: `set_tenant_status` (active/suspended/pending), OFF bắt buộc lý do + audit.
- `app.tenant_is_active`: hoạt động = status active VÀ gói trong hạn. Ba trạng thái độc lập: hoạt động / gói / provider AI.
- OFF chặn đăng nhập mới (`tenant_login_allowed` + audit `tenant_login_blocked`) và chặn request backend (RLS `app_users_select` thêm điều kiện tenant active).
- Không xóa/cắt ngang dữ liệu hoặc giao dịch; phiên đang tồn tại bị chặn ở tầng request.

### 26.4. Provider AI và OpenRouter
- OpenRouter là provider bổ sung (OFF mặc định); Gemini/Groq/Cloudflare AI/Mistral tiếp tục hoạt động; tất cả vào AI Orchestrator chung.
- Key riêng từng tenant (scope `tenant`), bật/tắt provider, model được phép, trạng thái kết nối, kiểm tra/thay/thu hồi, fallback.
- OpenRouter sync model qua API chính thức; **chỉ dùng model có giá input/output = 0**; ưu tiên `openrouter/free`/`:free`; không xác minh được giá thì không dùng; không nạp tiền, không chuyển trả phí.

### 26.5. Gemini trong Super Admin và Xoay vòng model
- Gemini key riêng từng tenant, model được phép, ON/OFF, hạn mức, fallback, kiểm tra; không dùng chung key giữa tenant.
- `app.gemini_rotation_config` lưu model miễn phí theo thứ tự ưu tiên (loại trừ Neon/Carbon trả phí); model ID phải xác minh trước khi đưa vào.
- Quota/rate-limit → tự thử model miễn phí tiếp theo; không chuyển trả phí, không retry vô hạn; circuit breaker + backoff; mọi provider mất trả trạng thái rõ (`all_unavailable`).

### 26.6. AI Orchestrator, AI Command Center, AI Workforce
- **AI Orchestrator** (`_shared/ai_orchestrator.ts`): trung tâm dispatch đa provider theo năng lực/cấu hình tenant/trạng thái/hạn mức/giá/fallback; không dùng provider tenant chưa cho phép; timeout/retry giới hạn/circuit breaker.
- **AI Command Center** (`SuperAdminAiCenter`): hiển thị chính xác model thực tế đang chạy + trạng thái fallback; kỹ thuật chi tiết riêng có phân quyền. `app.ai_model_logs` ghi metadata mỗi lần gọi (không lưu prompt/response).
- **AI Workforce**: danh sách AI, vai trò/nhiệm vụ, quyền, provider/model, trạng thái hoạt động/học tài liệu/học quy trình; pipeline trạng thái rõ (Chưa học/Đang xử lý/Đã học/Lỗi); không tuyên bố đã học nếu chưa thành công.

### 26.7. Bảo mật, ranh giới và kiểm thử
- RBAC backend + RLS; audit không sửa/xóa; Super Admin tuyệt đối không xem dữ liệu nghiệp vụ (hành khách/vé/lịch chạy/doanh thu/tài xế/lương/công nợ/nhập data/giả danh).
- Việt hóa toàn bộ Super Admin; không Việt hóa sai tên model/provider/giao thức; responsive desktop/tablet/mobile.
- Kiểm thử 29 tình huống (pgTAP 107–108 + e2e): tạo tenant, OTP hợp lệ/sai/hết hạn, không nhận owner trước xác minh, ON/OFF, đăng nhập/API khi OFF, 2 tenant key khác, tenant A không access key tenant B, thay/thu hồi/kiểm tra sai key, provider OFF/lỗi, Gemini quota, chuyển model miễn phí tiếp theo, tất cả quota hết, OpenRouter chỉ giá 0, không fallback trả phí, provider khác vẫn hoạt động khi OpenRouter lỗi, model hiển thị đúng, không có quyền không gọi RPC Super Admin, audit đúng, gói hết hạn, giới hạn tính năng backend, responsive.
- Không deploy Production, không xóa/hỏng chức năng đang hoạt động, không fake data/mock, không dùng Gemini viết/sửa/review code, không phát sinh chi phí.

### 26.8. Nghiệm thu
- Việc ghi quy định này vào CLAUDE.md **không đồng nghĩa** các cơ chế đã được lập trình/triển khai. Chỉ nghiệm thu khi có bằng chứng frontend, backend, database/RPC, phân quyền, kiểm thử chạy được và báo cáo theo bảng 14 hàng mục (Tenant isolation, API Key Vault, Owner OTP, Tenant ON/OFF, Subscription, OpenRouter, Gemini rotation, AI Orchestrator, AI Command Center, RLS/RBAC, Audit, Vietnamese UI, Responsive, CI & database tests, Cloudflare Preview). **Không dùng từ "hoàn thành" nếu chưa có code chạy được.**
