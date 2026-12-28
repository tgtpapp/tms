# Issue #311 — phục hồi kiểm toán Classic ↔ Premium

Ngày tạo: 2026-12-28  
Nhánh: `audit/premium-classic-311-recovery-20261228`  
Base: `main` tại `20a07a7fd2ff0009ddf5ae95e73d7a037fadb7d6`

## Mục tiêu
Khôi phục công việc trên nhánh mới từ main hiện tại, không nhập lịch sử nhánh cũ đã phân kỳ sâu. Phạm vi là kiểm toán giao diện Classic/Premium; không thay đổi nghiệp vụ, API, schema, migration, RLS, Auth, dữ liệu hoặc hạ tầng.

## Tài liệu / công cụ được chuyển
- `docs/kiem-toan-311-inventory.py`: công cụ kiểm kê control.
- `web/e2e/crud-that-311.spec.ts`: kịch bản API/UI lịch sử được chuyển; credential và publishable key hardcode đã được loại bỏ, cấu hình qua biến môi trường TMS_311_*.
- `web/e2e/crud-ui-that-311.spec.ts`: CRUD UI thật cho Classic/Premium (đăng nhập, tạo, sửa, hủy xóa, xác nhận xóa) cần owner fixture LOCAL/CI qua `TMS_311_OWNER_EMAIL` và `TMS_311_OWNER_PASSWORD`. Responsive 390/820/1366 và Light/Dark được tách thành test độc lập trên trang đăng nhập, không cần fixture; thiếu credential chỉ SKIP CRUD.
- Báo cáo cũ tại commit `ba39b96fe565fcfbe9848bf2402eeec89e98c5c8` không được sao chép nguyên trạng vì chứa kết luận nghiệm thu quá mức so với test thực tế. Giữ làm nguồn tham khảo lịch sử, không coi là bằng chứng PASS.

## Kết quả rà soát mã nguồn bổ sung

- Các màn nghiệp vụ đã kiểm tra tĩnh: `Routes.tsx`, `Sell.tsx`, `Trips.tsx`, `Vehicles.tsx`, `Driver.tsx`, `Fuel.tsx`, `Repairs.tsx`, `Parcels.tsx`, `Charters.tsx`. Có các nút tác vụ/CRUD trong JSX; đây chỉ là xác nhận mã có khai báo nút, không xác nhận click/runtime thành công.
- Tìm kiếm `data-experience`, `data-ui`, `getExperienceMode` và `experience-mode` trong `web/src/screens` không thấy nhánh UI riêng theo Classic/Premium. Các màn nghiệp vụ dùng chung JSX; Premium chủ yếu áp phong cách qua `styles.premium.css`.
- Rà soát `styles.premium.css`: không thấy selector tổng quát ẩn/vô hiệu hóa `.btn` hoặc các nút CRUD. Quy tắc bảng mobile dùng cuộn ngang; cần kiểm tra hit-target/overlay trực tiếp khi có runtime.
- `DeleteButton.tsx` xác nhận UI xóa có nút “Xóa”, “Xóa hẳn” và “Thôi”; test #311 đã khớp đúng nhãn và nội dung xác nhận của tuyến.
- Chưa phát hiện lỗi giao diện sản phẩm đủ bằng chứng để sửa an toàn trong lượt rà soát tĩnh này. Không chỉnh CSS hoặc component chỉ dựa trên phỏng đoán.

## Các thiếu sót đã xác định cần xử lý
1. CRUD API không thay thế cho thao tác thực qua UI. Phải mở form, thực hiện thêm/sửa/xóa, xác nhận và hủy trên giao diện.
2. Kịch bản hủy xóa cũ chỉ bỏ qua lời gọi API, chưa thao tác nút Hủy trong hộp thoại xác nhận. Kịch bản UI mới đã thao tác nút “Thôi” và xác minh bản ghi còn.
3. Chưa có ma trận đầy đủ cùng tài khoản/dữ liệu/quyền giữa Classic và Premium cho các luồng CRUD.
4. Responsive/theme cơ bản chạy độc lập không cần tài khoản; hit-target, overlay, menu và thao tác thực tế cần được kiểm tra thêm khi có môi trường chạy phù hợp.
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
`IN PROGRESS — NOT ACCEPTED`. Đã tách test CRUD UI (cần owner fixture) khỏi test responsive/theme (không cần đăng nhập); thiếu credential chỉ SKIP CRUD. Test chưa được chạy vì phiên này không có checkout/local Supabase/owner fixture; GitHub không trả workflow run cho HEAD hiện tại. Chưa có bằng chứng PASS cho runtime CRUD, responsive thực tế, Classic/Premium parity hoặc toàn bộ issue.
