# Danh mục module định danh TMS

> Đây là danh mục định danh chuẩn. Tên tiếng Việt là tên gọi chính thức; mã Mxx là định danh bất biến; branch là định danh kỹ thuật. Khi người dùng gọi tên tiếng Việt, AI phải tra đúng mã và branch tại đây.

## Quy tắc sử dụng

1. Mỗi module có đúng một mã duy nhất: M01, M02... Mã mới tăng tuần tự; mã đã cấp không tái sử dụng.
2. Đổi tên module không đổi mã. Chỉ chủ đầu tư mới quyết định tách, gộp hoặc đổi phạm vi module.
3. Branch `module/mXX-...` là branch định danh dài hạn, không tự ý xóa. Các branch ban đầu được tạo từ `main`; trước khi phát triển phải đồng bộ với `main` và kiểm tra thay đổi đang có.
4. Mỗi đợt công việc có một PR gắn với đúng module và branch. PR là hồ sơ của một đợt thay đổi, không thể là PR vĩnh viễn: sau khi merge, PR chuyển thành lịch sử; đợt tiếp theo dùng lại branch module và mở PR mới khi cần. Không tạo PR rỗng để giữ chỗ.
5. Trong thời gian các PR công việc hiện tại chưa hoàn tất, dùng branch/PR đang làm được ghi ở cột “PR đang hoạt động”. Không tự chuyển commit hoặc mở PR thay thế. Sau khi PR hiện tại được merge, các đợt tiếp theo sử dụng branch định danh dài hạn.
6. PR dùng chung nhiều module (hạ tầng CI, design system...) được ghi trong mục “Công việc xuyên module”, không gán nhầm thành module nghiệp vụ.
7. Khi anh gọi tên tiếng Việt, AI tự tra mã, branch và PR; không yêu cầu anh nhớ mã hoặc tên branch.

## Danh mục 10 module

| Mã | Tên chính thức tiếng Việt | Phạm vi | Branch định danh dài hạn | PR đang hoạt động |
|---|---|---|---|---|
| M01 | Nhân sự | Nhân viên, tài xế, chấm công, hồ sơ nhân sự | `module/m01-nhan-su` | Chưa có |
| M02 | Phương tiện | Hồ sơ xe, đội xe, số km, tình trạng phương tiện | `module/m02-phuong-tien` | Chưa có |
| M03 | Điều hành vận tải | Tuyến, lịch chuyến, phân công xe/lái, điều hành | `module/m03-dieu-hanh-van-tai` | Chưa có PR riêng; không tự gán PR tích hợp |
| M04 | Kinh doanh | Bán vé, hàng hóa, hợp đồng, giá và doanh thu kinh doanh | `module/m04-kinh-doanh` | Chưa có |
| M05 | Bảo dưỡng – nhiên liệu | Bảo trì, sửa chữa, nhiên liệu, định mức | `module/m05-bao-duong-nhien-lieu` | Chưa có |
| M06 | Văn bản – hồ sơ | Văn bản, biểu mẫu, hồ sơ và lưu trữ | `module/m06-van-ban-ho-so` | Chưa có |
| M07 | Quản trị hệ thống | Người dùng, vai trò, quyền, cấu hình và chi nhánh | `module/m07-quan-tri-he-thong` | Chưa có |
| M08 | Giới thiệu nhà xe | Hồ sơ doanh nghiệp, banner, thư viện ảnh, infographic, AI Studio | `module/m08-gioi-thieu-nha-xe` | PR #384 — branch hiện tại: `feat/tms-ai-studio-nano-banana` |
| M09 | Trung tâm AI | AI Command Center, AI Workforce, nhiệm vụ, tri thức, giám sát | `module/m09-trung-tam-ai` | PR #385 — branch hiện tại: `arena/e8d1cb8a-tms` |
| M10 | Tích hợp | Vé Xe Rẻ, tiện ích trình duyệt và dịch vụ bên ngoài | `module/m10-tich-hop` | PR #387 — branch hiện tại: `fix/vexere-full-reconciliation` |

## Công việc xuyên module

| Phạm vi | PR | Branch | Ghi chú |
|---|---:|---|---|
| Hạ tầng CI, bảo vệ Production, OpenHands/OpenRouter | #320 | `fix/ci-explicit-production-deploy` | Hạ tầng dùng chung, không phải module nghiệp vụ |
| Chuẩn hóa hệ thống nút/giao diện | #348 | `arena/37e98dbd-tms` | Design system dùng chung nhiều module |

## Trạng thái khởi tạo

- 10 branch định danh dài hạn đã được tạo từ `main`.
- Các PR #384, #385, #387 vẫn tiếp tục trên branch hiện tại; không di chuyển hoặc tạo PR thay thế.
- Chưa tạo PR rỗng cho M01–M07.
- Việc tạo branch không đồng nghĩa với việc code module đã được tách vật lý khỏi ứng dụng. Đây là cơ chế định danh và điều phối công việc; các module vẫn là một ứng dụng TMS thống nhất, dùng chung các nền tảng cần thiết.
- Mọi branch module cần được đồng bộ với `main` trước khi phát triển tiếp và sau mỗi lần main thay đổi đáng kể. Không force-push.
- Trạng thái PR/branch phải được kiểm tra trực tiếp trên GitHub trước khi giao việc; không dựa vào bảng này nếu dữ liệu GitHub đã thay đổi. Cập nhật bảng sau mỗi lần PR/branch được thay đổi hoặc merge.

## Cách gọi

- “Sửa Nhân sự” → M01 → `module/m01-nhan-su`.
- “Tiếp tục Điều hành vận tải” → M03 → `module/m03-dieu-hanh-van-tai`.
- “Gọi Trung tâm AI” → M09 → kiểm tra PR #385 đang hoạt động trước; sau khi hoàn tất, dùng branch định danh M09 cho đợt kế tiếp.
- “Kiểm tra Tích hợp Vé Xe Rẻ” → M10 → kiểm tra PR #387 đang hoạt động trước.
- “Gọi tất cả module” → kiểm tra M01–M10 theo danh mục này.

## Mở rộng về sau

Module tiếp theo là M11, rồi M12... Không thay đổi hoặc tái sử dụng mã cũ. Trước khi tạo branch module mới, kiểm tra tên branch chưa tồn tại, đăng ký vào tài liệu này và cập nhật quy tắc nếu cần.
