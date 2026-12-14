# CLAUDE.md – Quy tắc bắt buộc của dự án TMS

Tệp này là "hiến pháp" của dự án. Mọi phiên làm việc phải đọc và tuân theo. Tài liệu thiết kế gốc (Giai đoạn 1, đã phê duyệt 14/11/2026) nằm ở `docs/thiet-ke.md`.

## 1. Cách làm việc với chủ đầu tư
* Trao đổi bằng tiếng Việt ngắn gọn, không bám câu hỏi.
* Làm từng bước một, tới tầng nào khi thiếu thông tin quan trọng.
* Chỉ làm đúng việc được giao. Không tự ý làm thêm tính năng chưa được duyệt; được đề xuất nhưng phải hỏi trước.
* **Thực thi thẳng, không lòng vòng:** Khi sửa giao diện hoặc đẩy dữ liệu, sửa đúng chỗ được yêu cầu rồi đẩy ngay lên GitHub (nhánh `main`) / database, không bắt chủ đầu tư tải tệp thủ công, không rà soát lan man hay chạy kiểm tra dài dòng.
* Không đẩy code có thể làm mất dữ liệu hoặc hỏng chức năng đang chạy. CI phải xanh khi thay đổi cấu trúc/logic lõi.
* Suy nghĩ như chuyên gia nghiệp vụ vận tải Việt Nam: chủ động đề xuất, nhưng chờ duyệt.

## 2. Công nghệ đã chốt
* TypeScript cho mọi phần.
* Giao diện: React + Vite trong `web/`, đăng lên Cloudflare Pages.
* Dữ liệu: Supabase (PostgreSQL, Auth, Storage, Realtime). **Không có máy chủ NodeJS.**
* Logic giữ chỗ + phân quyền nằm PostgreSQL (RPC) trong `supabase/migrations/`.
* Webhook và tích hợp ngoài: Supabase Edge Functions trong `supabase/functions/`.
* Viền định kỳ (nếu giữ hết hạn): `pg_cron`.
* Đền chạy thật: Supabase Free (Singapore). Đền thử + sao lưu đêm: Neon Free (Singapore).

## 3. Hạ tầng chỉ đổi bằng cấu hình
* Không viết cứng địa chỉ máy chủ, khóa, tên miền, tên nhà xe, tên tuyến, giá... trong code.
* Giao diện đọc cấu hình từ biến môi trường `VITE_*` (xem `web/.env.example`), qua một chỗ duy nhất (`web/src/config.ts`).
* Chỉ dùng tính năng có ở cả Supabase Cloud lẫn Supabase tự cài, để có thể chuyển sang VPS mà không sửa code.
* Cấu trúc database chỉ thay đổi bằng migration trong `supabase/migrations/`, chạy lại được trên máy mới.
* Khóa bí mật (`service_role`, mật khẩu DB, chuỗi kết nối Neon) **không bao giờ** nằm trong kho code hay trình duyệt. Chỉ đặt trong secret của GitHub / Supabase / Cloudflare.

## 4. Đa nhà xe (multi-tenant) – không được vi phạm
* Mọi bảng nghiệp vụ có `tenant_id uuid not null`, mọi tìm kiếm bắt đầu bằng `tenant_id`.
* Khóa ngoại giữa bảng nghiệp vụ là khóa kép `(tenant_id, id)`.
* Bật `ENABLE ROW LEVEL SECURITY` trên mọi bảng tenant (không dùng `FORCE` trên hàm `SECURITY DEFINER` của chủ bảng cần đọc/ghi để kiểm tra quyền; app không bao giờ kết nối bằng tài khoản chủ bảng). Policy xác định nhà xe từ phiên đăng nhập (`auth.uid() -> app.current_tenant_id()`). Không bao giờ tin từ tham số client.
* Đóng mọi khoảng mở cho API: cấp quyền tường minh cho `authenticated` và `service_role` (project mới tạo tự cấp quyền không tạo ra quyền mặc định ở Supabase local).
* Trình duyệt **không được** INSERT/UPDATE/DELETE trực tiếp bảng ghế và bảng tiền; chỉ qua hàm RPC có kiểm tra quyền.
* Hàm mới trong schema public: `REVOKE EXECUTE ... FROM public`, `anon`, `authenticated` rồi `GRANT` tường minh. Hàm nội bộ đặt ở `pg_temp` chỉ `GRANT` cho `service_role`.
* Truy cập sai tenant phải trả "không tìm thấy". Mỗi migration mới phải có kiểm thử truy cập chéo tenant.
* SuperAdmin chỉ tạo nhà xe mới (và Chủ nhà xe khi nhà xe chưa có Chủ); không can thiệp, không xem dữ liệu bên trong nhà xe (Luật BVLDLCN 2025: nền tảng là bên xử lý dữ liệu).
* Người dùng luôn xem được dữ liệu của chính mình, không xem được của người khác.

## 5. Ghế và tiền
* Một kho ghế duy nhất (`seat_inventory`) cho mọi kênh; giữ ghế bằng UPDATE có điều kiện trong transaction; ràng buộc `EXCLUDE` chống chồng chéo.
* Đặt vé theo chặng, bãi. Giữ ghế: quầy 5 phút, online/QR 15 phút (cấu hình được).
* Chế dành cho Viewer tại nhà cho quầy hoặc giữ chặng (mặc định 2 tiếng, cấu hình được).
* Mọi API ghi có `idempotency_key`; webhook thanh toán chống lặp bằng `webhook_events`.
* Tiền ghi bằng số cái kép, chỉ INSERT; sai thì bút toán đảo. Không sửa / xóa giao dịch tài chính.
* Không gộp tiền xe (doanh thu nhà xe) với hoa hồng / phí nền tảng.

## 6. Nghiệp vụ vận tải
* Chuyến hợp lệ chỉ khi đủ: giờ chạy + xe + tài xế.
* Vận tải hợp đồng là phân hệ riêng: không bán vé lẻ, không thu tiền theo từng khách.
* Không tự động xóa dữ liệu điều hành (giờ trống...) của người khác.
* Tính năng giấy tờ số phải có nút ẩn/hiện giấy tờ số.
* Thông báo trong app tự tắt sau vài chục giây.
* Biện pháp lý chưa chắc chắn ghi rõ "cần xác minh", không khẳng định tuyệt đối khi chưa có căn cứ.

## 7. Chất lượng & Tốc độ triển khai
* **Sửa giao diện / điều chỉnh nhỏ:** Sửa trực tiếp đúng component/file trong `web/` và đẩy thẳng lên GitHub ngay, không cần chạy `typecheck`/`build` toàn cục hay chờ CI dài dòng (dùng `[skip ci]` trong commit message nếu chỉ sửa giao diện/style/text).
* **Thay đổi logic lõi, database, RPC, tiền hoặc phân quyền:** Phải kiểm tra `typecheck` + `build` trong `web/` và chạy kiểm thử trước khi đẩy.
* Không có nút bấm giả, không dùng dữ liệu demo thay nghiệp vụ thật.
* Giao diện ưu tiên dễ dùng cho nhân viên, chạy tốt trên điện thoại.

## 8. Cấp số văn bản (không trùng số, dùng lại số trống)
Áp dụng cho mọi loại văn bản trong mod văn bản, mẫu có sẵn, mục `TỰ SOẠN TỪ FILE WORD / AI`, và mọi loại thêm sau này.
* **Số văn bản** có dạng: `số/ký hiệu` (VD: `24/BC-CV-TB`, `02/TV-HĐHĐ`, `01/CV-BB`...). Bộ đếm theo nhà xe + mã + năm.
* **Lấy số nhỏ nhất còn trống** trong dãy, không tăng dồn từ số lớn nhất. Ví dụ đang có 001, 003: văn bản mới lấy 002; nếu không có số trống thì mới tăng lên 004.
* **Số của văn bản đã xóa được cấp lại.** Văn bản hủy (không bao giờ trong số công hoặc duyệt rồi) chỉ lập dạng cho trạng thái `huy_bo`.
* **Chỉ hàm `public.next_official_no` cấp số**, qua bảng `official_no_registry` (khóa advisory theo nhà xe + mã + năm; trong cùng giao dịch, nên hai người cấp cùng lúc không bị trùng).
  * Không tính số ở trình duyệt, không dùng `max() + 1` ở giao diện.
  * Không dùng `app_sequences` cho văn bản (cái này chỉ dành cho hợp đồng).
* **Sửa văn bản không đổi số và mã.** Kể cả khi đổi năm: ngày ký theo năm phát sinh của số ban đầu.
* **Xóa bản** (`delete_official_doc`) là cách duy nhất thu hồi số: bản đang ký hủy xóa, số trống ngay và được cấp lại. Không có trạng thái "đã hủy" (số đã ra chưa xóa hẳn), được tái lập.
* **Hợp đồng lao động (HĐLĐ, HĐTV)** dùng bộ đếm riêng lấy trên `app_sequences`, không tái sử dụng số: đây là ngoại lệ đã ghi trong migration `20260417000001`, đổi cách này cần chủ đầu tư duyệt.
* **Quy định khi thêm loại văn bản hoặc mẫu mới vào mod văn bản:**
  1. Thêm vào `code` của `docs_official_no` vào đúng tuần `official_docs_type_check`; thêm mẫu vào `official_docs_template_check`. Làm bằng migration mới trong `supabase/migrations/`.
  2. Mọi đường tạo đi qua `next_official_no`. Không `insert` trực tiếp vào `official_docs`.
  3. Không tự chế cách đánh số riêng.
  4. Có kiểm thử pgTAP cho cấp số: xóa ở giữa thì cấp lại, xóa ở giữa rồi cấp lại (mẫu `supabase/tests/official_no_test.sql`).
* **AI Cứu hộ / tạo:** Không tự cấp số và không tự báo. Người soạn xem lại rồi mới lưu.
* **Migration không đổ số đã cấp** của văn bản hiện có.

## 9. Số liệu (áp dụng toàn app)
1. Cấm tự nhân, ước lượng hay tạo số. Mọi tổng, đếm, thống kê, phần trăm, chênh lệch phải tính từ dữ liệu nguồn đúng. Nắm chắc hệ thống (`wallet_figures`, `trip_occupancy`, `vehicle_fuel`, `invoices`, `finance`).
2. Tách hai lớp tính toán: trả con số và chi tiết; giao diện và câu chữ chỉ đọc giá trị đã tính, không viết thêm công thức hay tự tính lại.
3. Mọi tổng lực, gộp thêm, sửa, xóa, tổng hợp phải đếm chiều đo: đầu vào -> đã xử lý + bỏ qua; đầu ra -> đã xử lý. Những khập khiễng hoặc thiếu trường bắt buộc thì báo rõ, không tự chế số méo mó.
4. Chuẩn hóa về mức độ cộng tối, so sánh: điều kiện lọc (ngày, tháng, tuyến, vai trò, mức viết) phải lần và bằng chung giữa các màn hình.
5. Kiểm thử đơn vị cho hàm tính toán chạy bằng `npm run test:unit`. Thay đổi cách tính phải có ca kiểm thử đi kèm.

## 10. Chế độ thực thi nhanh (Fast-Track UI & DB)
Khi chủ đầu tư ra lệnh sửa giao diện hoặc đẩy dữ liệu nhanh:
1. **Bỏ qua kiểm tra dài dòng:** Không chạy `typecheck`/`build` toàn cục, không rà soát các file không liên quan, không hỏi lại các chi tiết nhỏ có thể suy ra từ code hiện có.
2. **Đúng phạm vi:** Chỉ sửa đúng component/file được chỉ định trong `web/` hoặc gọi đúng RPC/migration được yêu cầu. Giữ nguyên cấu trúc multi-tenant (`tenant_id`) và quy tắc nghiệp vụ cũ.
3. **Đẩy ngay lập tức:** Sửa xong commit và đẩy thẳng lên nhánh `main` (`git add [file] && git commit -m "ui: fast update [skip ci]" && git push`) để Cloudflare Pages tự cập nhật, không chờ CI kiểm tra nhiều vòng.
4. **Trả lời dứt khoát:** Chỉ báo ngắn gọn 1–2 dòng những gì đã sửa + trạng thái đã đẩy xong.
