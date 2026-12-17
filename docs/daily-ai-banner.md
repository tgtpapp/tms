# Banner AI hằng ngày (Daily AI Inspiration Banner)

Ảnh chủ đề công nghệ ở đầu **AI Command Center**, đổi lúc **12:00 trưa giờ Việt Nam**
(mỗi chu kỳ 12:00 → 12:00), không reload ứng dụng.

## Phạm vi
- Vị trí: **chỉ trong AI Command Center** (`web/src/screens/AICommandCenter.tsx`),
  hiển thị ở cả trạng thái backend sẵn sàng và chưa sẵn sàng. Không đặt ở app shell
  (quyết định đã duyệt — khác với PR #389).
- Nguồn ảnh: **Wikimedia Commons** (miễn phí, có ghi tác giả/giấy phép, liên kết trang nguồn).
  Không gọi API tạo ảnh, không phát sinh chi phí, không có fallback dịch vụ trả phí.

## Cách hoạt động
1. Giao diện gọi Edge Function `daily-ai-banner` (tự xác thực phiên đăng nhập).
2. Edge Function tính khóa ngày bằng logic dùng chung
   (`supabase/functions/_shared/daily_ai_banner.ts`, giống hệt byte với
   `web/src/lib/dailyAiBanner.ts` — có unit test chống lệch).
3. Một bản ghi metadata/URL ảnh cho mỗi chu kỳ được lưu trong `ai_daily_banner_cache`
   (toàn nền tảng, tối đa 1 bản ghi/ngày; cũ bị dọn). Mọi người dùng cùng ngày thấy cùng ảnh.
4. Trình duyệt cache theo khóa ngày trong localStorage; bộ hẹn giờ đổi ảnh đúng 12:00 trưa.
5. Lỗi nguồn ảnh → giữ ảnh cũ hoặc nền gradient; banner không bao giờ chặn thao tác nghiệp vụ.

## An toàn
- Bảng cache bật RLS, `revoke all` khỏi trình duyệt; chỉ `service_role` đọc/ghi/dọn
  (không có quyền UPDATE — bản ghi trong ngày bất biến).
- Ràng buộc CHECK: `image_url` phải là HTTPS trên miền `*.wikimedia.org`;
  `page_url` phải thuộc `commons.wikimedia.org`. pgTAP:
  `supabase/tests/database/106_ai_daily_banner_cache.test.sql`.
- CSP chỉ mở thêm `img-src` cho `upload.wikimedia.org` / `thumb.wikimedia.org`.

## Kiểm tra trên Preview
1. Đăng nhập → vào **AI Command Center**: banner hiện ở đầu trang (cả khi backend chưa sẵn sàng).
2. Kiểm tra dòng nguồn ảnh góc dưới banner (tác giả · giấy phép) dẫn về trang Wikimedia Commons.
3. Vào các màn nghiệp vụ (Bán vé, Lịch xe…): **không** có banner.
4. Chờ qua 12:00 trưa (hoặc sửa giờ máy): banner tự đổi chu kỳ mới mà không reload.

## Quan hệ với các PR
- Thay thế PR #389 (branch chứa toàn bộ PR #380 đã bị PR #390 thay thế; banner đặt sai vị trí app shell).
