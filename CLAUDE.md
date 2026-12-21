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
