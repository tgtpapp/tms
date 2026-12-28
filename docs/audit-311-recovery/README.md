# Issue #311 — phục hồi kiểm toán Classic ↔ Premium

Ngày tạo: 2026-12-28  
Nhánh: `audit/premium-classic-311-recovery-20261228`  
Base: `main` tại `20a07a7fd2ff0009ddf5ae95e73d7a037fadb7d6`

## Mục tiêu
Khôi phục công việc trên nhánh mới từ main hiện tại, không nhập lịch sử nhánh cũ đã phân kỳ sâu. Phạm vi là kiểm toán giao diện Classic/Premium; không thay đổi nghiệp vụ, API, schema, migration, RLS, Auth, dữ liệu hoặc hạ tầng.

## Tài liệu / công cụ được chuyển
- `docs/kiem-toan-311-inventory.py`: công cụ kiểm kê control.
- `web/e2e/crud-that-311.spec.ts`: kịch bản API/UI lịch sử được chuyển; credential và publishable key hardcode đã được loại bỏ, cấu hình qua biến môi trường TMS_311_*.
- `web/e2e/crud-ui-that-311.spec.ts`: bổ sung thao tác UI thật cho Classic và Premium: đăng nhập, tạo tuyến, sửa tuyến qua modal, mở xác nhận xóa, bấm Hủy và kiểm tra bản ghi còn, sau đó xác nhận xóa; kiểm tra 390/820/1366 và Light/Dark. Cần owner fixture LOCAL/CI qua `TMS_311_OWNER_EMAIL` và `TMS_311_OWNER_PASSWORD`.
- Báo cáo cũ tại commit `ba39b96fe565fcfbe9848bf2402eeec89e98c5c8` không được sao chép nguyên trạng vì chứa kết luận nghiệm thu quá mức so với test thực tế. Giữ làm nguồn tham khảo lịch sử, không coi là bằng chứng PASS.

## Các thiếu sót đã xác định cần xử lý
1. CRUD API không thay thế cho thao tác thực qua UI. Phải mở form, thực hiện thêm/sửa/xóa, xác nhận và hủy trên giao diện.
2. Kịch bản hủy xóa cũ chỉ bỏ qua lời gọi API, chưa thao tác nút Hủy trong hộp thoại xác nhận.
3. Chưa có ma trận đầy đủ cùng tài khoản/dữ liệu/quyền giữa Classic và Premium cho các luồng CRUD.
4. Responsive chỉ kiểm tra điều hướng và tràn ngang; cần kiểm tra hit-target, overlay, menu và thao tác thực tế ở 390/820/1366, Light/Dark.
5. Mọi tài khoản/key test phải lấy từ secret hoặc biến môi trường; tuyệt đối không commit thông tin xác thực.

## Tiêu chí nghiệm thu
- Test dữ liệu local/CI riêng, không dùng Production.
- Cùng fixture/tài khoản/quyền để đối chiếu Classic và Premium.
- CRUD UI thật gồm tạo, đọc, sửa, xóa, xác nhận và hủy.
- Kiểm tra quyền và trạng thái disabled/ẩn có căn cứ.
- 390/820/1366 × Light/Dark, menu, overlay và hit-testing.
- Regression chứng minh Classic không bị ảnh hưởng.
- Chạy test mục tiêu, typecheck/build và E2E trên đúng HEAD; chỉ báo PASS khi có log thực tế.
- Không sửa backend/schema/RLS/permission/business logic để làm test đạt.
- Không merge/deploy trong bước phục hồi này.

## Trạng thái hiện tại (2026-12-28)
`IN PROGRESS — NOT ACCEPTED`. Đã bổ sung test CRUD UI thực qua form/modal/confirm/cancel và ma trận viewport/theme. Test chưa được chạy vì phiên này không có checkout/local Supabase/owner fixture; GitHub không trả workflow run hoặc commit status cho HEAD hiện tại. Test sẽ SKIP rõ ràng nếu thiếu credential fixture. Chưa có bằng chứng PASS cho runtime CRUD, Classic/Premium parity hoặc toàn bộ issue.
