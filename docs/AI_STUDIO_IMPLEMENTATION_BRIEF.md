# TMS AI Studio – Implementation Brief

## Mục tiêu
Xây dựng tab **AI Studio – Sáng tạo hình ảnh** bên trong module **Giới thiệu** của TMS.

## Phạm vi
- Kiểm tra và tái sử dụng bốn thành phần hiện có:
  - `Infographic3DGenerator.tsx`
  - `BannerDesigner.tsx`
  - `BannerCanvasStudio.tsx`
  - `CompanyPhotoLibrary.tsx`
- Nâng cấp các thành phần này và tích hợp chúng vào một tab AI Studio duy nhất; không tạo module mới ngoài Giới thiệu.
- Khảo sát Cloudflare Worker/API hình ảnh hiện tại và tích hợp Google Nano Banana qua backend an toàn nếu khả thi.
- Bảo vệ API key ở server; không đưa secrets vào frontend.
- Dùng ảnh tham chiếu thật của xe/logo/doanh nghiệp. Chữ, số điện thoại, tuyến và dữ liệu nghiệp vụ chính xác phải được dựng bằng Canvas/UI, không phụ thuộc vào chữ do mô hình ảnh tự vẽ.
- Hỗ trợ tạo ảnh, chỉnh sửa nhiều lượt, ảnh tham chiếu, các tỷ lệ phổ biến, xem trước, lưu thư viện và xuất PNG.
- Giữ tương thích và không phá vỡ chức năng Giới thiệu/Banner hiện có.

## Quy tắc branch/PR bắt buộc
- Toàn bộ công việc chỉ được thực hiện trên branch `feat/tms-ai-studio-nano-banana` và PR duy nhất của nhiệm vụ này.
- Mọi commit cập nhật phải push vào đúng branch này; cập nhật PR hiện tại.
- Không tạo branch khác, PR khác hoặc chia nhỏ thành PR phụ.
- Ghi chú lịch sử: giới hạn chỉ làm trên branch/PR và không deploy Production áp dụng cho đợt triển khai ban đầu của AI Studio. Sau khi PR #384 đã merge, chỉ thị này hết hiệu lực đối với sửa lỗi/phát triển tiếp theo; tuân theo `CLAUDE.md` mục 10 và triển khai trực tiếp `main` khi chủ đầu tư giao việc.

## Kiểm tra và nghiệm thu
- Kiểm tra hiện trạng code, API, Worker, quyền truy cập và chi phí/giới hạn model trước khi triển khai.
- Không giả định Worker hiện tại đã dùng Nano Banana; xác minh bằng code và cấu hình.
- Bổ sung unit/integration/E2E cho các luồng tạo ảnh, chỉnh sửa, ảnh tham chiếu, lỗi API, quyền truy cập và lưu/xuất ảnh.
- Không mock thay cho tích hợp thật khi cần xác minh kết nối model.
- Chạy test/lint/build liên quan; xử lý lỗi và cập nhật kết quả thực tế.
- Báo cáo file thay đổi, kiến trúc, model/API thực tế, cấu hình cần thiết, chi phí/giới hạn đã xác minh, test và các giới hạn còn lại.

## Điều kiện hoàn thành
Chỉ báo hoàn tất khi chức năng hoạt động thực tế, kiểm thử có bằng chứng và bản sửa đã được triển khai Production để chủ đầu tư kiểm tra theo `CLAUDE.md` mục 10. Không giữ công việc ở Draft/PR chỉ để chờ một quy trình Preview cũ.
