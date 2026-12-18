# CLAUDE.md – Quy tắc bắt buộc của dự án TMS

Tệp này là "hiến pháp" của dự án. Mọi phiên làm việc phải đọc và tuân theo. Tài liệu thiết kế gốc (Giai đoạn 1, đã phê duyệt 14/11/2026): xem `docs/README.md`.

## 1. Cách làm việc với chủ đầu tư

- Trao đổi bằng tiếng Việt, ngắn gọn, không báo cáo dài.
- Làm từng bước một. Hỏi từng câu khi thiếu thông tin quan trọng.
- Chỉ làm đúng việc được giao. Không tự ý làm thêm khi chưa được duyệt; được đề xuất nhưng phải hỏi trước.
- Mỗi bước xong: kiểm tra kỹ rồi commit/push trên branch làm việc khả dụng theo quy trình GitHub tại mục 1A và mục 11B. Không được từ chối hoặc đứng yên chỉ vì branch phiên hiện tại khác branch/PR được nhắc tới; phải tiếp tục an toàn và có cách bàn giao kết quả về đúng PR/mục tiêu.
- Không đẩy code có thể làm mất dữ liệu hoặc hỏng chức năng đang chạy. CI phải xanh.
- Suy nghĩ như chuyên gia nghiệp vụ vận tải Việt Nam; chủ động đề xuất, nhưng chờ duyệt.


## 1A. Quy trình GitHub và phát hành an toàn

- Mọi thay đổi phải thực hiện trên nhánh riêng và mở Pull Request ở trạng thái Draft khi chưa nghiệm thu.
- Không push trực tiếp lên `main`, kể cả thay đổi chỉ liên quan giao diện.
- Trước khi đề nghị merge: rà soát diff, kiểm thử phù hợp, CI trên đúng HEAD phải xanh và các review/blocker phải được xử lý.
- Quyền merge thực hiện theo mục 12.2 và các điều kiện an toàn tại mục 12; không tự phê duyệt review của chính mình hoặc giả mạo phê duyệt.
- Không tự dispatch workflow Production, deploy Production, rollback Production hoặc thay đổi cấu hình Cloudflare/GitHub Environment nếu chưa có phê duyệt rõ ràng.
- Preview/CI không được xem là Production approval. Production phải đi qua workflow có input xác nhận rõ ràng, preflight fail-closed và cổng phê duyệt Environment.
- Khi có xung đột hoặc thay đổi nền tảng mới trên `main`, phải đồng bộ nhánh và chạy lại kiểm thử trên HEAD mới; không dùng kết quả CI của commit cũ để nghiệm thu commit mới.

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

- Mỗi thay đổi phải chạy `npm run check` trong `web/` (typecheck + build) và các test phù hợp. CI bắt buộc phải đạt trên đúng HEAD; việc chọn chạy lại test theo phạm vi ảnh hưởng tuân thủ mục 14.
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



## 10. Một nền tảng – nhiều nhà xe độc lập (quy tắc kiến trúc bắt buộc)

- **Mỗi nhà xe là một tenant độc lập** trên cùng một nền tảng TMS. Không được thiết kế hoặc triển khai theo mô hình nhiều nhà xe dùng chung dữ liệu nội bộ.
- **Dữ liệu riêng:** mọi dữ liệu nghiệp vụ, cấu hình, tệp đính kèm, nhật ký và dữ liệu phát sinh của nhà xe phải được gắn tenant và cách ly. Nhà xe này không được đọc, tìm kiếm, suy luận hoặc truy cập dữ liệu của nhà xe khác.
- **Nhân viên và quyền riêng:** danh sách nhân viên, tài khoản, vai trò, phân quyền, phạm vi dữ liệu và lịch sử thao tác thuộc riêng từng nhà xe. Không dùng chung quyền hoặc tự động kế thừa quyền giữa các tenant.
- **AI Workforce riêng:** mỗi nhà xe có đội ngũ AI Workforce riêng, với danh sách agent, cấu hình, nhiệm vụ, trạng thái, nhật ký và quyền thực thi được giới hạn trong tenant đó.
- **AI Tổng điều phối riêng:** mỗi nhà xe có một AI Tổng điều phối (AI Manager/Chief AI Coordinator) riêng để tiếp nhận yêu cầu, phân công và phối hợp các AI chuyên môn, theo dõi tiến độ và tổng hợp kết quả trong phạm vi nhà xe đó. Không có một bộ nhớ điều phối dùng chung giữa các nhà xe.
- **Cách ly Hỏi AI:** lịch sử hội thoại, ngữ cảnh, bộ nhớ dài hạn/ngắn hạn, tài liệu tham chiếu, embeddings/vector search và dữ liệu cá nhân hóa của Hỏi AI phải được phân vùng theo tenant; người dùng và AI của tenant này tuyệt đối không được truy cập dữ liệu tương ứng của tenant khác.
- **Cách ly nhiệm vụ:** nhiệm vụ, hàng đợi, lịch chạy, phê duyệt, kết quả, log và trạng thái thực thi của AI phải có tenant scope xuyên suốt từ lúc tạo đến lúc hoàn tất. Worker, cron, RPC, Edge Function và dịch vụ nền phải xác thực tenant ở phía server; không tin tenant ID do client tự gửi.
- **Không chia sẻ:** không chia sẻ lịch sử Hỏi AI, bộ nhớ, nhiệm vụ, dữ liệu huấn luyện/ngữ cảnh riêng hoặc kết quả nội bộ giữa các nhà xe. Chỉ được chia sẻ tài nguyên nền tảng không chứa dữ liệu riêng của tenant (ví dụ mô hình AI hoặc mẫu dùng chung đã được kiểm duyệt).
- **Giới hạn Super Admin:** Super Admin của nền tảng không mặc nhiên có quyền đọc, tìm kiếm, xuất, tải xuống hoặc xem nội dung dữ liệu nội bộ của nhà xe, bao gồm dữ liệu nghiệp vụ, nhân viên, hội thoại AI, memory, nhiệm vụ và tệp. Quyền quản trị nền tảng không đồng nghĩa với quyền truy cập dữ liệu tenant.
- **Truy cập hỗ trợ đặc biệt:** nếu tương lai cần hỗ trợ kỹ thuật có truy cập dữ liệu tenant, phải có cơ chế cấp quyền riêng, có phạm vi và thời hạn, lý do được ghi nhận, được chủ thể có thẩm quyền phê duyệt, audit đầy đủ và có thể thu hồi. Không tạo backdoor hoặc quyền đọc ngầm cho Super Admin.
- **Ngoại lệ chỉ theo ủy quyền rõ ràng:** việc chia sẻ hoặc chuyển dữ liệu giữa hai nhà xe chỉ được thực hiện khi có yêu cầu và ủy quyền hợp lệ, có kiểm tra quyền, ghi log và xác định rõ dữ liệu được phép chuyển; không có chia sẻ mặc định.
- **Yêu cầu kỹ thuật:** mọi bảng, RPC, Edge Function, Storage path, realtime channel, AI orchestrator/worker, memory store, vector index và connector có dữ liệu tenant đều phải thực thi tenant isolation phía server. RLS là một lớp bảo vệ, không thay thế kiểm tra tenant trong các luồng đặc quyền hoặc dịch vụ nền.
- **Kiểm thử bắt buộc:** trước khi nghiệm thu một module hoặc tính năng AI, phải có kiểm thử ít nhất hai tenant độc lập, bao gồm truy cập chéo bằng API/RPC, tìm kiếm và vector retrieval, hội thoại/memory, file/storage, nhiệm vụ/worker, realtime và luồng đặc quyền. Mọi truy cập chéo phải bị từ chối và không làm lộ sự tồn tại của dữ liệu tenant khác.
- **Nguyên tắc nghiệm thu:** không được tuyên bố cách ly tenant an toàn chỉ vì đã có cột `tenant_id` hoặc RLS. Phải kiểm tra chính sách, quyền thực thi, đường đi dữ liệu và kết quả kiểm thử thực tế. Không tuyên bố an toàn tuyệt đối khi chưa có bằng chứng kiểm thử.

## 11A. Quy trình thực thi nhiệm vụ của AI coding agents

- **Một nhiệm vụ phải được giao trọn vẹn trong phạm vi đã xác định:** prompt phải yêu cầu agent điều tra, triển khai, kiểm thử, tự sửa lỗi và bàn giao; không chỉ lập kế hoạch, tạo giao diện minh họa hoặc viết tài liệu nếu nhiệm vụ yêu cầu chức năng chạy thật.
- **Đọc sâu trước khi sửa:** đọc toàn bộ module và các file phụ thuộc liên quan; truy vết luồng Frontend → API → Backend → Database → Worker/Queue/Scheduler; kiểm tra RPC, Edge Functions, Storage, Realtime, RLS, quyền, cấu hình và tích hợp ngoài khi có liên quan.
- **Sửa nguyên nhân gốc:** xác định Root Cause bằng bằng chứng, sửa đúng tầng gây lỗi; không vá triệu chứng, không che lỗi bằng fallback giả hoặc bỏ qua kiểm tra.
- **Không tạo chức năng giả:** cấm placeholder, mock/demo thay cho nghiệp vụ thật, nút bấm không hoạt động, dữ liệu bịa, TODO được coi là hoàn thành hoặc báo cáo thành công khi chưa thực thi.
- **Bảo toàn hệ thống:** kiểm tra tác động tới module hiện có, tương thích dữ liệu/API, đa tenant, phân quyền và luồng vận hành; không tự ý xóa, đổi nghĩa hoặc ghi đè thay đổi của người khác. Ưu tiên tiếp tục trên branch/PR liên quan đang mở; kiểm tra để tránh tạo PR/branch trùng.
- **Kiểm thử theo phạm vi ảnh hưởng:** bổ sung và chạy unit, integration, E2E, API, database/RPC/RLS, worker/concurrency, scheduler, storage/realtime và responsive mobile/desktop khi phù hợp; chạy lint, typecheck, build và CI. Agent phải tự xử lý lỗi do thay đổi của mình đến khi đạt hoặc nêu blocker có bằng chứng.
- **Bảo mật và dữ liệu:** không đưa secret/API key vào frontend, log hoặc Git; không nới quyền/RLS để làm test xanh; không sửa dữ liệu Production hoặc thực hiện thao tác đặc quyền ngoài phạm vi được duyệt.
- **Chi phí và triển khai:** không tự tạo dịch vụ trả phí, nâng gói, phát sinh chi phí API hoặc thay đổi hạ tầng tính phí khi chưa được chủ đầu tư chấp thuận. Không tự deploy Production.
- **Merge và branch protection:** không tự merge PR, không bypass branch protection, không tự đổi chính sách bảo vệ nhánh. Chỉ cập nhật branch/PR đã được giao; không tạo nhánh mới nếu có thể thực hiện an toàn trên branch/PR hiện tại.
- **Bằng chứng bàn giao:** báo cáo rõ nguyên nhân gốc, giải pháp, file/module đã đổi, commit SHA, lệnh và kết quả kiểm thử/CI, ảnh hưởng tương thích, rủi ro còn lại và blocker. Không tuyên bố hoàn tất nếu chưa có bằng chứng.
- **Nghiệm thu độc lập:** sau khi agent báo xong, phải kiểm tra diff, commit và CI; đối chiếu yêu cầu nghiệp vụ và kiểm thử thực tế. Nếu chưa đạt, giao sửa tiếp trên cùng PR/branch; chỉ chuyển nhiệm vụ khi đã nghiệm thu hoặc ghi rõ phần bị chặn.
- **Không nhầm lẫn trạng thái:** comment yêu cầu agent làm việc không chứng minh agent đã bắt đầu; chỉ xác nhận đã thực hiện khi có commit, workflow, review hoặc phản hồi thực tế. Phân biệt rõ đã yêu cầu, đang thực hiện, đã hoàn thành, đã merge và đã deploy.

## 11B. Quản lý branch, PR và phối hợp AI agent (bắt buộc)

- **Không khóa nhiệm vụ vào một tên branch cố định.** Mọi AI coding agent phải tiếp nhận và xử lý nhiệm vụ trên branch khả dụng của phiên làm việc, kể cả khi branch đó khác branch được ghi trong PR hoặc prompt. Khác tên branch không phải lý do từ chối, dừng việc hoặc yêu cầu người dùng mở phiên mới.
- Trước khi sửa, kiểm tra repository, branch hiện tại, working tree, HEAD, PR liên quan và các thay đổi chưa commit. Xác định branch hiện tại có an toàn để làm việc không; tuyệt đối không xóa hoặc ghi đè thay đổi sẵn có.
- **Ưu tiên cập nhật PR hiện hữu, không tạo PR trùng.** Nếu branch hiện tại chính là head branch của PR liên quan, tiếp tục cập nhật PR đó. Nếu branch khác, vẫn thực hiện nhiệm vụ trên branch hiện tại; sau đó chọn cách bàn giao an toàn để kết quả được đưa vào PR/mục tiêu đã giao.
- Cách bàn giao có thể là: (a) push commit lên branch phiên hiện tại và mở PR hướng vào branch đích của PR hiện hữu nếu GitHub hỗ trợ quy trình đó; (b) tạo commit/patch có thể cherry-pick để người/agent tích hợp đưa vào branch đích; hoặc (c) dùng công cụ tích hợp đã được cấp quyền để chuyển thay đổi. Không được tự ý thay đổi head/base của PR hiện hữu, force-push, reset hoặc ghi đè branch khác.
- Chỉ tạo PR mới khi thực sự cần để bàn giao từ branch phiên hiện tại, không có cách an toàn hơn để cập nhật PR đích, và việc tạo PR đó không vi phạm yêu cầu của chủ đầu tư. PR bàn giao phải ghi rõ liên quan PR nào, không được giả vờ đó là PR gốc.
- Nếu phiên bị cố định ở branch khác, **vẫn phải bắt đầu điều tra, sửa code và kiểm thử** trong branch hiện tại. Chỉ báo blocker khi thiếu repository/quyền truy cập/dữ liệu cần thiết hoặc không có cách bàn giao an toàn; không được coi sai tên branch đơn thuần là blocker.
- Nhiều agent cùng nhiệm vụ phải kiểm tra thay đổi mới nhất trước khi sửa; phân chia phạm vi file hoặc làm tuần tự. Không ghi đè, xóa, reset hoặc đảo ngược thay đổi của agent khác.
- Trước mỗi commit: xem `git status`, kiểm tra toàn bộ diff, xác nhận không chứa thay đổi ngoài phạm vi; chạy kiểm thử phù hợp. Commit trên branch phiên hiện tại, ghi rõ mục tiêu PR trong commit/PR description.
- Không tự ý merge, deploy Production, đóng PR, đổi base/head của PR hiện hữu hoặc thay đổi branch protection. Tuân thủ cổng kiểm thử và phê duyệt/ủy quyền merge hiện hành.
- Báo cáo phải ghi rõ branch thực tế đã làm, PR mục tiêu, commit SHA, file đã sửa, kiểm thử thực tế và cách kết quả được bàn giao. Không tuyên bố đã push/commit/test nếu chưa có bằng chứng.
- Khi nhiệm vụ không chỉ định PR/branch: kiểm tra PR hiện hữu liên quan và tiếp tục trên branch phiên hiện tại; chỉ hỏi người dùng nếu có nhiều mục tiêu không thể phân biệt hoặc có rủi ro ghi đè dữ liệu/công việc.

## 12. Danh mục module định danh và quyền thực thi của AI (quy tắc mới nhất)

### 12.1. Định danh module
- Danh mục chuẩn duy nhất nằm tại `docs/MODULE-REGISTRY.md`. Mọi AI agent phải đọc danh mục này trước khi nhận diện hoặc sửa module.
- Tên tiếng Việt là tên gọi chính thức để giao tiếp. Mã M01, M02... là khóa định danh bất biến; tên branch là khóa kỹ thuật.
- Khi chủ đầu tư gọi tên module bằng tiếng Việt, phải ánh xạ đúng mã, phạm vi, branch và PR đang hoạt động; không yêu cầu chủ đầu tư nhớ mã hoặc tên branch.
- Mã mới cấp tuần tự M11, M12...; không tái sử dụng mã đã cấp, kể cả module ngừng hoạt động. Đổi tên không đổi mã.
- Không tự ý tách/gộp/đổi phạm vi module hoặc đổi branch định danh. Mọi thay đổi danh mục phải cập nhật tài liệu registry trong cùng nhiệm vụ.
- Mỗi module có một branch định danh lâu dài. Mỗi đợt công việc có PR gắn với branch/module tương ứng; PR là hồ sơ của một đợt thay đổi, không phải định danh vĩnh viễn. Sau khi PR được merge, PR chuyển thành lịch sử đã hoàn tất; công việc tiếp theo dùng lại branch module và tạo PR mới khi cần. Không tạo PR rỗng chỉ để giữ chỗ.
- Branch module không được xóa nếu chưa có quyết định rõ ràng của chủ đầu tư. Không tự ý xóa branch khi PR merge hoặc đóng.

### 12.2. Ủy quyền AI cập nhật và merge vào main
- Chủ đầu tư đã ủy quyền thường trực cho AI coding agents được sửa code, commit/push đúng branch và **merge PR vào `main` mà không cần hỏi duyệt lại từng PR**, với điều kiện tất cả cổng an toàn dưới đây đều đạt.
- Chỉ merge PR thuộc đúng repository, module, branch và phạm vi nhiệm vụ đã được xác định; không merge PR ngoài phạm vi hoặc PR không rõ chủ sở hữu.
- Trước merge bắt buộc: kiểm tra diff đầy đủ; xác minh không có secret, dữ liệu thật hoặc thay đổi ngoài phạm vi; kiểm tra tương thích ngược, migration, RLS/tenant isolation và quyền nếu có ảnh hưởng; chạy `npm run check` trong `web/` cùng các test phù hợp; CI phải xanh trên đúng HEAD SHA sẽ merge; không còn review yêu cầu thay đổi, conflict hoặc blocker nghiêm trọng.
- Nếu CI đỏ, thiếu test, có conflict, có nguy cơ mất dữ liệu, thay đổi schema không có migration/rollback phù hợp, ảnh hưởng cross-tenant, hoặc không xác minh được HEAD thì **không merge**; tự sửa tiếp trên cùng branch/PR hoặc báo blocker có bằng chứng.
- Không được bypass branch protection, giả mạo review, bỏ qua CI, force-push hoặc merge khi HEAD đã thay đổi sau kiểm tra. Dùng expected HEAD SHA khi merge nếu công cụ hỗ trợ.
- **Ủy quyền merge không đồng nghĩa ủy quyền Production:** không tự deploy, dispatch Production workflow, thay đổi Cloudflare/GitHub Environment, secrets, billing hoặc rollback Production. Trước khi merge phải xác minh merge không kích hoạt triển khai Production ngoài quy trình được phép; nếu repository đang tự động deploy Production khi merge thì dừng và báo chủ đầu tư trước.
- Không tự ý đóng PR chưa merge hoặc xóa branch module. PR chỉ được đóng khi đã merge, được thay thế có ghi nhận rõ ràng, hoặc chủ đầu tư yêu cầu.
- Sau merge phải xác minh trạng thái PR, merge commit SHA và trạng thái `main`; báo cáo ngắn gọn kết quả. Không tuyên bố deploy thành công nếu chưa kiểm tra riêng.

### 12.3. Thứ tự ưu tiên khi quy tắc cũ mâu thuẫn
- Mục 12 này là ủy quyền mới nhất của chủ đầu tư và **thay thế các câu trong mục 1, 1A, 11 hoặc tài liệu cũ yêu cầu AI luôn phải xin duyệt từng lần trước khi merge**.
- Các giới hạn về không bypass bảo vệ nhánh, không tự deploy Production, bảo vệ dữ liệu, tenant isolation, kiểm thử và báo cáo bằng chứng vẫn giữ nguyên.



### 12.4. Cập nhật tài liệu quản trị nhanh (không tạo PR thủ công cho từng dòng)
- Phạm vi tài liệu: `CLAUDE.md`, `docs/MODULE-REGISTRY.md`, các tài liệu quy tắc AI/agent, quy trình vận hành và hướng dẫn dự án. Không áp dụng cho source code, migration, workflow, secrets, cấu hình hạ tầng hoặc tài liệu có thể kích hoạt thay đổi Production.
- Khi chủ đầu tư yêu cầu cập nhật tài liệu, AI được chủ động thực hiện mà không hỏi duyệt nội dung lần nữa; phải kiểm tra diff, chính tả, liên kết nội bộ, tính nhất quán với quy tắc hiện hành và xác minh commit SHA.
- **Không được tự ý tắt hoặc nới lỏng Ruleset/branch protection của `main`.** Ruleset hiện tại yêu cầu Pull Request và không có ngoại lệ theo đường dẫn file. Vì vậy, khi bảo vệ này còn hiệu lực, thay đổi tài liệu phải đi qua PR chỉ chứa tài liệu; AI được ủy quyền tự merge PR đó sau khi các kiểm tra bắt buộc đạt, không cần xin duyệt lại từng PR.
- Không cấp bypass actor cho AI chỉ để đạt mục tiêu ghi tài liệu trực tiếp, vì bypass Ruleset có thể cho phép bỏ qua bảo vệ đối với cả code và các thay đổi nguy hiểm khác.
- Nếu sau này GitHub cung cấp cơ chế giới hạn quyền ghi trực tiếp theo đường dẫn một cách có thể kiểm chứng, chỉ được áp dụng cho đúng danh sách tài liệu nêu trên, giữ nguyên toàn bộ bảo vệ cho code và Production; phải kiểm thử bằng cả trường hợp tài liệu hợp lệ lẫn code bị từ chối.
- Mọi cập nhật tài liệu phải không làm thay đổi code, dữ liệu, quyền, cấu hình triển khai hoặc kích hoạt Production.

## 13. Prompt ngắn, thực thi sâu (bắt buộc)

- Prompt giao việc mặc định chỉ 1–3 câu, nêu mục tiêu và PR/module liên quan; không lặp lại các quy tắc đã có trong file này.
- Dù prompt ngắn, AI phải tự đọc sâu code và luồng phụ thuộc, xác định nguyên nhân gốc, triển khai hoàn chỉnh trong phạm vi, kiểm thử phù hợp, tự sửa lỗi và kiểm tra hồi quy.
- Không dừng ở kế hoạch, phân tích, tài liệu, UI mẫu hoặc mock khi yêu cầu là chức năng thật. Không bỏ sót backend, database/RPC, quyền, tenant isolation, tích hợp và giao diện nếu chúng thuộc luồng công việc.
- Chỉ hỏi khi thiếu thông tin/quyền thiết yếu hoặc có rủi ro cần chủ đầu tư quyết định; nếu không, chủ động làm đến giới hạn có thể nghiệm thu.
- Chỉ báo hoàn tất bằng bằng chứng: commit SHA, phần đã làm, test/CI thực tế và blocker còn lại. Không bịa kết quả.
- Mẫu giao việc: “Tiếp tục [PR/module], hoàn thiện [mục tiêu] trong code thật; tự điều tra, sửa sâu đến nguyên nhân gốc, kiểm thử và sửa hết lỗi trong phạm vi. Tuân thủ CLAUDE.md; không tạo PR/nhánh trùng, không mock hoặc dừng ở tài liệu; báo commit, test và blocker.”


## 14. Nghiệm thu tăng dần – giữ kết quả đã đạt

- Nghiệm thu theo từng hạng mục/luồng kiểm thử độc lập; lưu trạng thái ĐẠT/KHÔNG ĐẠT, commit SHA, môi trường, lệnh kiểm thử và bằng chứng thực tế.
- Khi sửa lỗi và nghiệm thu lại, **mặc định không chạy lại các hạng mục đã ĐẠT** nếu mã nguồn liên quan, dependency, cấu hình, migration, dữ liệu kiểm thử và môi trường của hạng mục đó không thay đổi. Không chạy lại chỉ vì bắt đầu vòng nghiệm thu mới.
- Chỉ chạy lại hạng mục KHÔNG ĐẠT sau khi sửa, cùng các hạng mục ĐẠT có quan hệ phụ thuộc hoặc có nguy cơ bị ảnh hưởng bởi thay đổi.
- Nếu thay đổi shared component/service, quyền/RLS, schema/migration, dependency, cấu hình build/test hoặc môi trường, phải đánh giá phạm vi ảnh hưởng và chạy lại các kiểm thử liên quan; không giữ trạng thái ĐẠT một cách máy móc.
- Kết quả ĐẠT gắn với commit SHA và điều kiện kiểm thử đã ghi nhận. Khi commit thay đổi, giữ kết quả cũ làm bằng chứng tham khảo nhưng phải đánh giá ảnh hưởng trước khi công nhận tiếp; không tuyên bố toàn bộ phiên bản mới đã đạt nếu chưa xác minh.
- Không bỏ qua CI bắt buộc, kiểm thử bảo mật/tenant isolation, migration hoặc kiểm thử hồi quy có liên quan. Nếu CI tự chạy toàn bộ, không tự chạy lặp lại cùng bộ test bằng tay khi không cần thiết.
- Báo cáo rõ hạng mục nào được giữ kết quả ĐẠT, hạng mục nào chạy lại và lý do. Không tự đánh dấu ĐẠT khi chưa có bằng chứng thực tế.

## 15. Theo dõi tiến độ và thông báo hoàn tất của AI coding agent (bắt buộc)

- **GitHub PR là nơi ghi nhận trạng thái chính thức**, không phụ thuộc người dùng có mở Arena hay không. Mọi agent làm việc qua Arena hoặc công cụ khác phải cập nhật đúng PR/module được giao.
- Khi bắt đầu, agent ghi comment ngắn: `IN_PROGRESS`, phạm vi đang xử lý và branch/HEAD hiện tại. Không tuyên bố đã bắt đầu nếu chưa thực sự truy cập và làm việc trên repository.
- Khi có thay đổi đáng kể, chỉ cập nhật khi trạng thái hoặc kết quả thực sự đổi; không gửi comment lặp lại chỉ để báo “đang làm”.
- Khi hoàn tất, agent phải ghi comment `DONE` kèm commit SHA cuối, các hạng mục đã hoàn thành, lệnh/test và kết quả thực tế, CI tương ứng, phần còn thiếu/rủi ro (nếu có). Chỉ ghi `DONE` khi đã push thay đổi lên đúng PR và có bằng chứng.
- Khi không thể tiếp tục, ghi `BLOCKED` kèm nguyên nhân cụ thể, bằng chứng/lỗi, việc cần quyền hoặc quyết định nào từ chủ đầu tư. Không im lặng hoặc để người dùng phải hỏi “xong chưa”.
- Nếu PR đã được cập nhật bởi agent khác, phải đọc trạng thái và HEAD mới nhất trước khi tiếp tục; không ghi đè comment/kết quả của agent khác.
- Trạng thái chuẩn: `IN_PROGRESS` = đang làm; `BLOCKED` = bị chặn; `READY_FOR_REVIEW` = đã hoàn tất phần việc và chờ nghiệm thu; `DONE` = đã nghiệm thu theo phạm vi được giao; `MERGED` = PR đã merge; `DEPLOYED` = đã xác minh bản Production/Preview tương ứng. Không dùng các trạng thái này thay thế bằng chứng.
- Không được đánh đồng agent im lặng, phiên Arena kết thúc, PR không có commit mới hoặc CI xanh với việc hoàn thành. Người điều phối phải kiểm tra PR, commit và CI trước khi thông báo kết quả.
- Không tự tạo PR mới chỉ để báo trạng thái; cập nhật comment trên PR hiện hữu. Nếu chưa có PR, ghi trạng thái vào kênh/bản ghi công việc đã được chủ đầu tư chỉ định và báo rõ nơi theo dõi.

## 16. Chính sách Gemini trong PR và ứng dụng TMS (bắt buộc)

- **Không sử dụng Gemini trong quy trình Pull Request:** không thêm Gemini làm reviewer, không giao Gemini review, không gọi Gemini Review/AI Code Review trong PR và không để job/check Gemini trở thành điều kiện chờ, chặn CI hoặc nghiệm thu.
- **Áp dụng ngay cho toàn bộ 6 PR đang mở tại thời điểm ban hành:** #401, #387, #385, #384, #348 và #320. Khi tiếp tục các PR này, không đưa Gemini vào quy trình review; trạng thái Gemini đang queued, unavailable, hết quota, lỗi API hoặc không phản hồi không được xem là blocker.
- **Áp dụng vĩnh viễn cho mọi PR mới và PR phát sinh sau này:** tuyệt đối không tự thêm Gemini vào reviewer, workflow review, checklist hoặc cổng nghiệm thu PR. Dùng CI, kiểm thử phù hợp và reviewer/agent độc lập khác khi cần; không giả PASS nếu chưa có review hoặc kiểm thử.
- **Gemini vẫn được phép và tiếp tục hoạt động bình thường bên trong ứng dụng TMS:** giữ nguyên tính năng AI, provider, cấu hình tenant, API key/secret, tích hợp và các luồng nghiệp vụ Gemini của ứng dụng. Không gỡ, vô hiệu hóa, thay thế hoặc làm suy giảm khả năng sử dụng Gemini trong app.
- Phạm vi chính sách này là quy trình PR/review của repository; không phải lệnh xóa Gemini khỏi toàn bộ repository. Chỉ thay đổi workflow/Actions liên quan PR khi cần để thực thi đúng chính sách trên, đồng thời phải giữ nguyên các tích hợp Gemini phục vụ ứng dụng TMS.
- Nếu một workflow hiện tại vừa phục vụ PR review vừa phục vụ runtime/app, phải tách phạm vi an toàn; không xóa hoặc tắt thành phần dùng chung khi chưa chứng minh không ảnh hưởng ứng dụng.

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

## 18. Kiến trúc tự nhận thức, thích nghi và tiến hóa có kiểm soát

TMS được thiết kế như một hệ sinh thái phần mềm có khả năng tự quan sát, học hỏi từ vận hành, thích nghi với môi trường và cải tiến liên tục. Mục tiêu là giảm phụ thuộc vào cấu hình thủ công, môi trường cố định hoặc một nhà cung cấp duy nhất; không phải trao quyền tự ý thay đổi mọi thứ cho AI.

- **Tự quan sát môi trường:** chủ động phát hiện khả năng và trạng thái của runtime, trình duyệt/thiết bị, mạng, tài nguyên, phiên bản, cấu hình, quyền, dịch vụ tích hợp, quota, lỗi và hiệu năng. Chỉ thu thập dữ liệu cần thiết, có giới hạn và tôn trọng quyền riêng tư.
- **Tự khám phá cấu hình an toàn:** ưu tiên tự phát hiện, tự khởi tạo mặc định hợp lý và tự kiểm tra tính hợp lệ của cấu hình. Không hard-code giả định về tenant, nhà cung cấp, thiết bị hoặc hạ tầng. Cấu hình bí mật và quyền bắt buộc vẫn phải được cấp qua cơ chế quản trị an toàn; không tự suy đoán, làm lộ hoặc vượt quyền.
- **Thích nghi theo năng lực thực tế:** chọn đường xử lý, provider, model, mức tài nguyên và phương án dự phòng dựa trên năng lực, chính sách dữ liệu, chi phí, quota và sức khỏe dịch vụ tại thời điểm chạy. Có timeout, circuit breaker, retry/backoff và graceful degradation; không phụ thuộc cứng vào một dịch vụ bên ngoài.
- **Học từ vận hành có kiểm chứng:** dùng telemetry, kết quả tác vụ, phản hồi và lịch sử lỗi để nhận diện xu hướng, cập nhật tri thức vận hành và đề xuất tối ưu. Phân biệt dữ liệu quan sát với kết luận; không tự tạo dữ liệu, không coi một lần thành công là bằng chứng chắc chắn.
- **Tiến hóa qua thử nghiệm an toàn:** mọi thay đổi về thuật toán, prompt hệ thống, cấu hình quan trọng hoặc code phải có phiên bản, phạm vi tác động, kiểm thử và so sánh trước/sau. Thử nghiệm trong sandbox, staging, canary hoặc phạm vi giới hạn trước khi mở rộng. Tự động áp dụng chỉ đối với điều chỉnh vận hành ít rủi ro đã được chính sách cho phép; thay đổi code hoặc hành vi nghiệp vụ quan trọng phải qua review/approval theo quy trình GitHub và phát hành hiện hành.
- **Tự phục hồi và quay lui:** phát hiện suy giảm, ngừng thử lại vô hạn, chuyển sang phương án an toàn, bảo toàn tác vụ/dữ liệu và phục hồi khi điều kiện cho phép. Mọi thay đổi có ảnh hưởng phải có audit trail, versioning và phương án rollback đã kiểm chứng.
- **Ranh giới bất biến:** không tự ý thay đổi dữ liệu nghiệp vụ, lịch/chuyến/ghế/tiền, quyền truy cập, tenant isolation, chính sách bảo mật, secrets, billing hoặc cấu hình Production. Các hành động này cần đúng thẩm quyền và phê duyệt rõ ràng. Không đánh đổi an toàn, tính đúng đắn hoặc quyền riêng tư để đạt khả năng tự động hóa.
- **Cách ly thích nghi theo tenant:** mỗi tenant có thể có cấu hình, lịch sử học hỏi và tối ưu riêng. Không dùng dữ liệu, key, memory, telemetry nhạy cảm hoặc kinh nghiệm riêng của tenant này để phục vụ tenant khác nếu chưa có cơ sở ủy quyền hợp lệ. Chỉ chia sẻ tri thức nền tảng đã được làm sạch, kiểm duyệt và không tiết lộ dữ liệu riêng.
- **Minh bạch và quyền kiểm soát:** ghi nhận lý do hệ thống chọn phương án, thay đổi gì, tác động dự kiến, kết quả và cách quay lui. Cung cấp khả năng xem, giới hạn, tạm dừng hoặc khôi phục hành vi tự động theo vai trò được cấp quyền.
- **Tiêu chí nghiệm thu:** kiểm thử trong các môi trường/cấu hình khác nhau; mô phỏng thiếu cấu hình, mất mạng, provider lỗi/hết quota, thiếu tài nguyên và phục hồi; xác minh không rò rỉ dữ liệu giữa tenant, không phát sinh chi phí ngoài chính sách, không mất/nhân đôi tác vụ và không tự vượt quyền. Chỉ tuyên bố có khả năng tự thích nghi hoặc tự phục hồi khi có bằng chứng thực tế.

**Vòng lặp tiến hóa chuẩn:** Quan sát → Phân tích/học hỏi → Đề xuất thích nghi → Thử nghiệm cô lập → Đánh giá bằng tiêu chí đo được → Áp dụng trong phạm vi được phép → Theo dõi → Giữ lại hoặc rollback. Vòng lặp được tiếp tục trong vận hành; quyền quyết định đối với thay đổi rủi ro cao vẫn thuộc người có thẩm quyền.

### 18.1. Tiến hóa bằng bằng chứng, bảo toàn điểm đúng và thay thế có điều kiện

- **Điểm đúng đã xác nhận là mốc chuẩn (known-good baseline):** khi một phiên bản, luồng nghiệp vụ hoặc hành vi đã được kiểm thử/nghiệm thu là đúng, phải ghi nhận commit/version, phạm vi chức năng, môi trường, dữ liệu kiểm thử và bằng chứng. Không để thay đổi thử nghiệm ghi đè hoặc làm mất khả năng quay lại mốc này.
- **Nâng cấp là một ứng viên, không mặc nhiên là tiến bộ:** mọi phương án mới phải được triển khai tách biệt hoặc theo cơ chế có thể đảo ngược (branch, feature flag, canary, snapshot/version phù hợp). Không thay thế bản ổn định chỉ vì code mới hơn, kiến trúc mới hơn hoặc agent tự nhận tốt hơn.
- **Phát hiện sai thì dừng và quay về điểm đúng:** khi ứng viên gây regression, sai nghiệp vụ, mất dữ liệu, giảm bảo mật, phá tương thích hoặc không đạt tiêu chí, phải ngừng rollout/disable feature flag và khôi phục ngay phiên bản/hành vi ổn định gần nhất. Không tiếp tục vá chồng lên một phương án đang sai nếu việc đó làm tăng rủi ro hoặc che khuất nguyên nhân. Rollback phải có kiểm tra dữ liệu và migration; không được giả định revert code tự động đảo ngược được thay đổi dữ liệu.
- **Học từ thất bại trước khi thử cách khác:** xác định và ghi nhận nguyên nhân gốc, điều kiện tái hiện, phạm vi ảnh hưởng, giả thuyết sai và bài học kỹ thuật/nghiệp vụ. Phương án tiếp theo phải xử lý nguyên nhân hoặc dùng cách tiếp cận khác có cơ sở; không lặp lại cùng giải pháp chỉ đổi tên hoặc che triệu chứng.
- **Cái mới phải chứng minh ưu việt:** xác định tiêu chí trước khi thử (độ chính xác nghiệp vụ, độ ổn định, hiệu năng, khả năng sử dụng, bảo mật, chi phí, khả năng bảo trì và tương thích). So sánh cùng điều kiện với baseline; phải đạt toàn bộ tiêu chí bắt buộc, không làm thoái lui các chức năng đã đúng và cải thiện rõ ràng ít nhất mục tiêu mà nâng cấp hướng tới. Không dùng một chỉ số tốt hơn để che một regression nghiêm trọng ở chỉ số khác.
- **Thay thế theo từng bước và có đường lui:** ưu tiên kiểm thử tự động, regression, staging/canary hoặc rollout giới hạn; theo dõi sau triển khai. Chỉ mở rộng khi có bằng chứng đạt. Giữ baseline, artifact, migration/rollback plan và hướng dẫn khôi phục cho đến khi phiên bản mới được nghiệm thu ổn định.
- **Không xóa lịch sử khoa học:** giữ lại kết quả của phương án cũ và mới, giả thuyết, phép thử, số liệu, lỗi, quyết định chấp nhận/loại bỏ và lý do. Một phương án thất bại vẫn là tri thức giúp tránh lặp lại sai lầm; không xóa dấu vết để báo cáo thành công.
- **Quy tắc bất biến:** tiến bộ không đồng nghĩa thay đổi liên tục. Nếu chưa chứng minh được phương án mới tốt hơn và an toàn hơn, giữ nguyên phiên bản đúng hiện tại. Ưu tiên bảo toàn tính đúng đắn và khả năng vận hành liên tục hơn việc chạy theo công nghệ mới.

**Chu trình cải tiến chuẩn:** Đóng băng mốc đúng → Nêu giả thuyết cải tiến → Tạo ứng viên độc lập → Kiểm thử và so sánh → Nếu sai: dừng, rollback, phân tích nguyên nhân và thử giải pháp khác → Nếu tốt hơn và an toàn: rollout có kiểm soát → Theo dõi, nghiệm thu → Ghi nhận thành mốc chuẩn mới. Mỗi lần tiến hóa phải có bằng chứng; không có bằng chứng thì không thay thế baseline.

## 19. Evolution Memory dành riêng cho AI coding agents (bắt buộc)

Phạm vi: trí nhớ và bài học của đội ngũ agent phát triển repository. Đây KHÔNG phải tính năng runtime, bộ nhớ người dùng, telemetry hay dữ liệu của ứng dụng TMS.

- Trước mỗi nhiệm vụ, agent phải đọc AGENTS.md và CLAUDE.md; sau đó chỉ truy xuất các bài học liên quan trong `docs/engineering/EVOLUTION-MEMORY.md`. Không nạp toàn bộ lịch sử nếu không cần.
- Bộ nhớ có ba tầng: (1) quy tắc cốt lõi trong AGENTS.md/CLAUDE.md; (2) bài học liên quan được truy xuất theo nhiệm vụ; (3) hồ sơ sự cố/thử nghiệm chi tiết lưu trong kho tài liệu kỹ thuật hoặc artifact có thời hạn. Git chỉ lưu tri thức đã làm sạch, có giá trị lâu dài; không dùng Git làm kho log runtime dung lượng lớn.
- Mỗi bài học phải có: mã/ngày, nhiệm vụ và môi trường, triệu chứng, bằng chứng, nguyên nhân gốc (hoặc ghi rõ chưa xác định), biện pháp, kết quả đã kiểm chứng/chưa kiểm chứng, baseline/rollback, bài học tái sử dụng và cách phòng ngừa.
- Không biến giả thuyết thành sự thật. Phân biệt rõ quan sát, suy luận, nguyên nhân đã xác nhận và biện pháp mới chỉ đề xuất. Chỉ nâng một bài học thành quy tắc bắt buộc sau khi có bằng chứng và review.
- Trước khi sửa, tìm kiếm bài học theo module, công cụ, lỗi, workflow và loại thay đổi. Khi gặp sự cố tương tự, phải nêu cách bài học cũ được áp dụng; nếu không áp dụng được, ghi rõ lý do.
- Sau nhiệm vụ có lỗi, regression, CI/agent failure hoặc cách xử lý mới đáng kể, cập nhật log: nguyên nhân, điều kiện tái hiện, ảnh hưởng, giải pháp đã thử, kết quả và phương án khác cho lần sau. Không ghi log cho mọi thao tác nhỏ hoặc lặp nội dung; định kỳ gộp bài học trùng lặp và giữ liên kết tới bằng chứng.
- Không lưu secrets, tokens, credentials, dữ liệu cá nhân, nội dung tenant, dữ liệu Production hoặc payload nhạy cảm trong Evolution Memory. Chỉ ghi metadata đã làm sạch và thông tin kỹ thuật tối thiểu.
- Không tự ý ghi vào hoặc đọc bộ nhớ riêng của tenant/app. Evolution Memory thuộc repository coding agents mà thôi; tuyệt đối không thêm UI, bảng database, RPC, Edge Function, worker hay chức năng runtime TMS cho cơ chế này nếu chưa có yêu cầu riêng.
- Khi phiên bản mới gây lỗi, dừng thử nghiệm và quay lại known-good baseline; ghi lại thất bại trước khi thử hướng khác. Chỉ thay thế baseline khi ứng viên mới vượt qua kiểm thử hồi quy và chứng minh tốt hơn bằng tiêu chí đo được.
- Mục tiêu là giảm token: luôn đọc quy tắc cốt lõi, truy xuất có chọn lọc theo nhiệm vụ, tóm tắt bài học ngắn gọn và chỉ mở hồ sơ chi tiết khi cần điều tra.

## 20. Provider-Independent Self-Build & Self-Heal (bắt buộc)

Mục tiêu: TMS phải tự làm chủ toàn bộ cơ chế xây dựng, kiểm định chất lượng, phục hồi và phát hành ở cấp kiến trúc/code. Không đặt logic cốt lõi này trong các cổng cấu hình riêng của Cloudflare, Vercel, AWS hoặc bất kỳ nhà cung cấp hosting nào. Có thể thay hosting mà không phải thiết kế lại Self-Build, Self-Heal hay viết lại quy tắc vận hành.

- **Build-in-Code:** quy trình build, kiểm tra, đóng gói, xác minh artifact và điều kiện chuyển phiên bản phải được định nghĩa bằng mã nguồn, script và cấu hình có version trong repository. Có thể chạy lại nhất quán ở máy local, CI, staging hoặc hạ tầng khác.
- **Provider-independent core:** logic điều phối Self-Build/Self-Heal, quality gates, kiểm tra tương thích, quản lý phiên bản, known-good baseline, rollback và audit trail thuộc TMS/repository; không phụ thuộc vào dashboard, tính năng độc quyền hoặc protection rule riêng của một hosting provider.
- **Deployment adapter là lớp thay thế được:** mỗi hosting chỉ được tích hợp qua adapter/interface riêng (build artifact, deploy, health check, promote, rollback và trạng thái triển khai). Adapter chứa chi tiết API/credential của nhà cung cấp; không chứa hoặc quyết định quy tắc nghiệp vụ Build/Heal cốt lõi. Khi đổi hosting, chỉ thay/thêm adapter và cấu hình cần thiết.
- **Chuyển server bằng cấu hình, không viết lại ứng dụng:** TMS phải có cơ chế tự nhận diện môi trường/runtime và năng lực hạ tầng; tự kiểm tra cấu hình, dependency, kết nối dịch vụ, quyền và các thành phần chưa tương thích khi khởi tạo ở server mới. Tách cấu hình môi trường (domain, endpoint, biến môi trường công khai, binding, storage, database connection và secret references) khỏi code nghiệp vụ. Khi chuyển server, ưu tiên ánh xạ/cập nhật cấu hình và dùng deployment adapter tương ứng; không yêu cầu sửa code nghiệp vụ hoặc viết lại Self-Build/Self-Heal. Nếu thiếu adapter hoặc có khác biệt kỹ thuật, hệ thống phải chỉ rõ thành phần cần bổ sung và có thể tự chuẩn bị phần an toàn trong phạm vi được cấp quyền.
  - **Tự kiểm tra và hướng dẫn chuyển đổi:** cung cấp migration/preflight report liệt kê cấu hình đã nhận diện, cấu hình còn thiếu, dịch vụ chưa kết nối, khác biệt runtime và bước cần thực hiện. Không giả định đã chuyển thành công khi chưa kiểm tra health, kết nối, quyền, dữ liệu và khả năng rollback.
  - **Không tự ý di chuyển dữ liệu hoặc bí mật:** chuyển database, file, secrets, tài khoản và dữ liệu tenant phải có quy trình riêng, xác minh toàn vẹn, bảo toàn quyền/cách ly tenant, mã hóa và phê duyệt rõ ràng. Không tự sao chép secrets hoặc ghi đè dữ liệu Production.
  - **Server Migration Assistant – chuyển cả ứng dụng lẫn dữ liệu:** đây là năng lực TMS-native cần được triển khai trong code như một module/luồng có thể kiểm thử, không phải hướng dẫn thao tác thủ công trên dashboard của một host. Phải phân biệt rõ chuyển riêng frontend, chuyển backend/dịch vụ và chuyển toàn bộ hệ thống; hiển thị phạm vi thực tế trước khi chạy.
    - **Khám phá và preflight:** nhận diện nguồn/đích, runtime, database engine/version, schema, extensions, Auth, RLS, Storage, Edge/Server Functions, cron/queues, webhook, domain/DNS/TLS, tích hợp ngoài, dung lượng và quyền truy cập. Lập báo cáo tương thích, thiếu sót, rủi ro, thời gian dự kiến và phương án xử lý; không tự giả định có quyền truy cập hoặc tự tạo hạ tầng.
    - **Sao lưu và chuyển dữ liệu:** tạo backup/snapshot có thể khôi phục trước khi thay đổi; chuyển schema/migrations, toàn bộ dữ liệu và quan hệ database, indexes/constraints/extensions, tài khoản và định danh Auth theo khả năng nền tảng, cấu hình RLS/permissions, file/object storage, metadata, lịch sử nghiệp vụ, logs cần giữ, scheduled jobs, webhook và các dữ liệu liên quan. Bảo toàn tenant isolation, ownership, foreign keys, timestamps và encoding. Secrets/keys/credentials phải được chuyển riêng qua kênh secret an toàn, không đưa vào artifact hoặc log.
    - **Đồng bộ và nhất quán:** với hệ thống đang hoạt động, phải chọn chiến lược phù hợp (maintenance/freeze có thông báo, replication hoặc incremental sync/CDC nếu hỗ trợ); xác định điểm chốt dữ liệu, tránh mất giao dịch phát sinh trong lúc chuyển. Không tuyên bố zero-downtime nếu chưa có cơ chế kỹ thuật chứng minh.
    - **Dry-run và đối chiếu:** hỗ trợ chạy thử không ảnh hưởng nguồn; kiểm tra số lượng bản ghi theo bảng/tenant, checksum hoặc đối chiếu nội dung, quan hệ/constraints, file count/size/checksum, Auth, quyền, RLS và các luồng nghiệp vụ trọng yếu. Sai lệch phải được báo cáo và chặn cutover cho đến khi xử lý.
    - **Kiểm thử đích:** triển khai ứng dụng lên môi trường đích; xác minh đăng nhập, phân quyền, cách ly tenant, đọc/ghi dữ liệu, upload/download file, API, AI/provider integrations, cron/webhook, báo cáo, backup/restore, health và hiệu năng cơ bản. Không chỉ dựa vào việc server trả HTTP 200.
    - **Cutover có phê duyệt và rollback:** trình báo cáo kết quả cuối cùng; chỉ chuyển domain/traffic và cho phép ghi dữ liệu Production trên đích sau khi chủ sở hữu phê duyệt rõ ràng. Giữ nguồn ở trạng thái có thể rollback theo kế hoạch; quy định rõ thời điểm ngừng ghi nguồn, đồng bộ cuối, xử lý giao dịch phát sinh và điều kiện quay lại. Không để hai hệ thống cùng ghi độc lập gây split-brain.
    - **Bảo vệ dữ liệu:** tuyệt đối không tự ý xóa nguồn, ghi đè dữ liệu đích, chuyển secrets hoặc thay đổi quyền. Mã hóa dữ liệu khi truyền/lưu, giới hạn quyền tối thiểu, ghi audit trail không chứa bí mật; yêu cầu phê duyệt riêng cho thao tác nhạy cảm. Có backup và kiểm tra khả năng restore trước cutover.
    - **Báo cáo và trạng thái trung thực:** lưu migration plan, nguồn/đích, phiên bản, phạm vi, tiến độ, lỗi, số liệu đối chiếu, bằng chứng kiểm thử, người phê duyệt và kết quả cutover/rollback. Chức năng chỉ được coi là hoàn tất sau khi được triển khai và kiểm thử thực tế; tài liệu đặc tả không đồng nghĩa chức năng đã tồn tại.
- **Artifact có thể di chuyển – Build Once, Deploy Many Where Compatible:** ưu tiên tạo một artifact chuẩn, có version, checksum và metadata, độc lập với hosting. Nếu artifact đã build tương thích với môi trường đích thì triển khai lại chính artifact đó, không build lại chỉ vì đổi hosting.
  - **Kiểm tra tương thích trước khi triển khai:** adapter phải kiểm tra runtime/kiến trúc, định dạng và cấu trúc artifact, đường dẫn asset/base path, headers/redirects, API/bindings, edge/server functions, dependency/native modules và phiên bản cấu hình runtime. Chỉ reuse artifact khi các điều kiện bắt buộc đều tương thích.
  - **Cấu hình theo môi trường:** ưu tiên tách cấu hình công khai khỏi artifact và nạp cấu hình runtime khi phù hợp. Với frontend Vite, các biến `VITE_*` thường được nhúng vào bundle lúc build; nếu giá trị khác nhau giữa môi trường mà ứng dụng chưa hỗ trợ runtime config thì phải build lại cho môi trường đó hoặc cải tiến kiến trúc để tách cấu hình. Tuyệt đối không nhúng secrets vào frontend/artifact công khai.
  - **Chỉ build/repackage khi có lý do kỹ thuật:** nếu runtime, kiến trúc, dependency, server/edge function, binding hoặc cấu hình build-time không tương thích, báo rõ điều kiện không đạt và lớp cần build/repackage lại. Không build lại toàn bộ một cách máy móc nếu chỉ cần thay adapter hoặc lớp đóng gói.
  - **Manifest/provenance:** artifact cần ghi nhận commit SHA, phiên bản toolchain/runtime, định danh dependency/lockfile, target tương thích, schema/version cấu hình, asset base path và checksum; bổ sung SBOM/provenance khi khả thi.
  - **Quy tắc quyết định:** tương thích thì deploy nguyên artifact; không tương thích thì chỉ build/repackage phần bắt buộc sau khi nêu rõ nguyên nhân. Mọi lần reuse hoặc rebuild đều phải lưu bằng chứng kiểm tra.
- **Self-Build:** tự đọc manifest/cấu hình đã khai báo, kiểm tra dependency và môi trường, chạy lint/typecheck/unit/integration/e2e phù hợp, build, kiểm tra artifact và tạo báo cáo bằng chứng. Thiếu điều kiện hoặc kết quả không đạt phải fail rõ ràng; không giả PASS, không bỏ qua kiểm thử để vượt cổng.
- **Self-Heal:** quan sát health/telemetry và lỗi triển khai/runtime; phân loại nguyên nhân; thử biện pháp phục hồi an toàn, có giới hạn; xác minh lại sau sửa; nếu không đạt thì dừng và khôi phục known-good version. Không retry vô hạn, không che lỗi hoặc tự sửa dữ liệu nghiệp vụ để làm cho health check xanh.
- **Promotion và phê duyệt theo rủi ro:** tự động hóa tối đa việc build, kiểm thử, tạo Preview, health check và đề xuất promote. Thay đổi rủi ro cao, ảnh hưởng dữ liệu, quyền, bảo mật, tenant isolation hoặc Production phải tuân thủ thẩm quyền/phê duyệt rõ ràng. Phê duyệt là chính sách của TMS/repository, không được đồng nhất với một nút bấm hoặc cổng độc quyền của hosting.
- **Không lệ thuộc host để bảo vệ:** các kiểm tra quan trọng phải có thể chạy độc lập trong code/CI và có thể tái sử dụng khi chuyển nhà cung cấp. Có thể dùng thêm protection rules của GitHub/hosting như lớp phòng thủ bổ sung, nhưng không được coi chúng là nơi duy nhất chứa logic hay điều kiện an toàn.
- **Secrets và quyền:** adapter chỉ nhận credential tối thiểu cần thiết từ secret store phù hợp với môi trường; không ghi secrets vào repository, artifact công khai, log hoặc frontend. Việc chuyển host phải có checklist ánh xạ secrets/permissions, không sao chép credential không cần thiết.
- **Tính di động phải được kiểm chứng:** duy trì tài liệu interface của deployment adapter và bài kiểm thử/conformance test cho adapter. Định kỳ xác minh artifact có thể được triển khai lên môi trường tương thích khác; không tuyên bố portable chỉ dựa trên việc đã tách interface.
- **Ranh giới bất biến:** Self-Build/Self-Heal không được tự ý thay đổi dữ liệu nghiệp vụ, quyền truy cập, tenant isolation, secrets, billing hoặc Production. Không tự deploy/rollback Production khi chưa được phê duyệt theo chính sách. Mọi hành động có ảnh hưởng phải có audit trail, trạng thái rõ ràng và đường lui đã kiểm chứng.

**Nguyên tắc kiến trúc:** TMS sở hữu quy trình Build, kiểm định và tự phục hồi; hosting chỉ là hạ tầng thực thi được thay thế. Khi đổi nhà cung cấp, chỉ thay adapter/cấu hình triển khai và xác minh tương thích, không viết lại lõi Self-Build & Self-Heal.


## 21. Super Admin Control Center – quản trị nền tảng và di dời host (bắt buộc)

Mục tiêu: xây dựng một khu vực quản trị nền tảng riêng trong TMS, đăng nhập bằng tài khoản Super Admin (email/mật khẩu) và cơ chế xác thực tăng cường. Đây là control plane quản trị hạ tầng/nền tảng, tách biệt với giao diện vận hành của từng nhà xe.

- **Đăng nhập và bảo mật:** Super Admin dùng danh tính riêng, không dùng chung tài khoản với nhà xe. Bắt buộc có MFA hoặc cơ chế xác thực tăng cường tương đương, rate limit, chống dò mật khẩu, quản lý phiên, thu hồi phiên, audit log và quy trình khôi phục tài khoản an toàn. Không hardcode email/mật khẩu quản trị hoặc tạo backdoor.
- **Tổng quan nền tảng:** hiển thị tình trạng hệ thống, host, dịch vụ, dung lượng, sức khỏe, phiên bản, cảnh báo, số tenant và trạng thái vận hành; chỉ hiển thị metadata cần thiết, không mặc nhiên mở nội dung dữ liệu riêng của tenant.
- **Quản lý tenant:** tạo, cấu hình trạng thái và quản lý vòng đời nhà xe; quản lý gói/tính năng nếu được phê duyệt. Không cho Super Admin đọc/xuất nội dung nghiệp vụ, hội thoại AI, hồ sơ nhân viên hoặc file riêng của nhà xe nếu không có ủy quyền hỗ trợ riêng theo mục 10.
- **Quản lý host và hạ tầng:** đăng ký nhiều host/provider, lưu metadata và tham chiếu secrets an toàn, theo dõi runtime, database, storage, domain, TLS, API, Edge/Server Functions, cron/queue, webhook, trạng thái kết nối và năng lực từng host. Không phụ thuộc riêng Cloudflare; provider-specific operations đi qua deployment/migration adapters.
- **Phân hệ riêng “Di dời sang host khác” (Host Migration Center):** phải xuất hiện rõ trong menu Super Admin, không ẩn như một bước kỹ thuật của Self-Build. Cho phép chọn host nguồn, host đích và phạm vi di dời: (a) frontend/app hosting; (b) backend/dịch vụ; (c) database và storage; hoặc (d) toàn bộ nền tảng TMS cùng các tenant được chọn. Mặc định đề xuất di dời toàn bộ thành phần phụ thuộc để không bỏ sót dịch vụ.
  - TMS tự khám phá và lập dependency map; kiểm tra khả năng tương thích, dung lượng, quyền truy cập, chi phí nếu có, giới hạn nhà cung cấp và các thành phần chưa hỗ trợ trên host đích.
  - Tạo migration plan và báo cáo preflight: thành phần sẽ chuyển/giữ nguyên, artifact có thể tái sử dụng hay cần build/repackage, dữ liệu cần sao chép/đồng bộ, secrets cần cấu hình lại, downtime dự kiến, rủi ro, blocker và phương án rollback.
  - Cung cấp thao tác backup/snapshot, dry-run, chuyển ứng dụng và dữ liệu, incremental sync/replication nếu hỗ trợ, đối chiếu tính toàn vẹn, test deployment, kiểm thử tenant isolation, Auth/RLS, file/storage, API, AI, cron, webhook, domain/DNS/TLS và health/performance.
  - Có tiến độ theo từng thành phần, log kiểm toán đã làm sạch secrets, số liệu trước/sau, lỗi và hướng xử lý. Cho phép tạm dừng an toàn và tiếp tục từ checkpoint nếu quy trình hỗ trợ.
  - Chỉ cho phép cutover sau khi mọi kiểm tra bắt buộc đạt và Super Admin có thẩm quyền xác nhận rõ ràng. Có kế hoạch đồng bộ cuối, chuyển traffic/domain, theo dõi sau cutover và rollback; ngăn split-brain hoặc hai nguồn cùng ghi độc lập.
  - Giữ host nguồn và backup theo thời hạn/chính sách đã duyệt; không tự xóa host cũ, backup hoặc dữ liệu nguồn. Không ghi đè dữ liệu đích nếu chưa có backup và phê duyệt riêng.
  - Có chế độ di dời toàn bộ nền tảng và chế độ di dời chọn tenant khi kiến trúc cho phép; mỗi tenant phải được kiểm tra và đối chiếu độc lập, giữ nguyên tenant_id/ownership hoặc có mapping được phê duyệt, không trộn dữ liệu giữa các nhà xe.
- **Self-Build & Self-Heal:** cung cấp trạng thái, lịch sử build, artifact, known-good baseline, lỗi, phục hồi và đề xuất promote. Các hành động Production hoặc ảnh hưởng dữ liệu/quyền vẫn cần phê duyệt theo chính sách.
- **AI Workforce nền tảng:** quản lý agent cấp nền tảng, nhiệm vụ và quyền hạn; không nhập nhằng với AI Workforce riêng của từng tenant. Agent chỉ thực thi trong scope được cấp.
- **Audit, phân quyền và kiểm soát:** RBAC cho các vai trò quản trị nền tảng; nguyên tắc least privilege; audit mọi thay đổi host, tenant, cấu hình, backup, restore, migration, cutover và rollback. Tách người khởi tạo, người phê duyệt khi mức rủi ro yêu cầu; không cho agent tự cấp quyền hoặc tự phê duyệt hành động của chính nó.
- **Triển khai thực chất:** đây là module TMS-native có UI, backend/API, schema/RPC/worker phù hợp, adapter, permission checks, audit và test; không được dừng ở mockup hoặc tài liệu. Chỉ tuyên bố hoàn thành sau khi có triển khai và kiểm thử thực tế. Bảo toàn nguyên tắc tại mục 4 và mục 10 về tenant isolation, quyền riêng tư và giới hạn truy cập Super Admin.

**Nguyên tắc:** Super Admin Control Center quản trị nền tảng; Host Migration Center là phân hệ riêng để chuyển TMS sang host/provider khác, bao gồm ứng dụng, dịch vụ, cấu hình và dữ liệu theo phạm vi được duyệt. Không được hiểu “đổi host” chỉ là đổi domain hoặc deploy lại frontend.
