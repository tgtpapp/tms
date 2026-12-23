# Danh mục module TMS

> Tài liệu định danh và điều phối. Tên tiếng Việt dùng khi giao việc; mã Mxx là định danh ổn định. Trạng thái PR/branch chỉ là ảnh chụp tham khảo: luôn kiểm tra GitHub trước khi giao hoặc tiếp tục việc.

## Quy tắc

1. Mỗi module có một mã duy nhất; mã mới tăng tuần tự, không tái sử dụng. Đổi tên không đổi mã.
2. Chủ đầu tư quyết định việc tách/gộp hoặc thay đổi phạm vi module.
3. Không coi branch module là lý do tạo PR mới. Tuân theo quy trình làm việc hiện hành trong `CLAUDE.md`; ưu tiên trực tiếp `main` khi được chủ đầu tư giao sửa.
4. PR tích hợp nhiều module hoặc hạ tầng được ghi riêng ở phần “Công việc xuyên module”.
5. Trước khi tiếp tục một PR, đối chiếu code với `main` và kiểm tra trạng thái GitHub hiện tại; không dựa vào ảnh chụp trạng thái cũ trong tài liệu.

## Danh mục module

| Mã | Tên chính thức | Phạm vi |
|---|---|---|
| M01 | Nhân sự | Nhân viên, tài xế, chấm công, hồ sơ nhân sự |
| M02 | Phương tiện | Hồ sơ xe, đội xe, số km, tình trạng phương tiện |
| M03 | Điều hành vận tải | Tuyến, lịch chuyến, phân công xe/lái, điều hành |
| M04 | Kinh doanh | Bán vé, hàng hóa, hợp đồng, giá và doanh thu kinh doanh |
| M05 | Bảo dưỡng – nhiên liệu | Bảo trì, sửa chữa, nhiên liệu, định mức |
| M06 | Văn bản – hồ sơ | Văn bản, biểu mẫu, hồ sơ và lưu trữ |
| M07 | Quản trị hệ thống | Người dùng, vai trò, quyền, cấu hình và chi nhánh |
| M08 | Giới thiệu nhà xe | Hồ sơ doanh nghiệp, banner, thư viện ảnh, infographic |
| M09 | Trung tâm AI | AI Command Center, AI Workforce, nhiệm vụ, tri thức, giám sát |
| M10 | Tích hợp | Vé Xe Rẻ, tiện ích trình duyệt và dịch vụ bên ngoài |
| M11 | AI Code Agent | Hàng đợi yêu cầu sửa code, phê duyệt nền tảng, truy vết lỗi và điều phối coding runtime |

## Công việc xuyên module (trạng thái kiểm tra ngày 2026-12-19)

| Phạm vi | PR | Trạng thái ghi nhận | Ghi chú |
|---|---:|---|---|
| TMS Browser / Local Agent đọc lịch VeXeRe (giai đoạn 1, chỉ đọc) | #418 Draft | Đang kiểm thử | Khôi phục mã nguồn từ #418 lên main mới nhất (2026-12-23); CI Windows + unit test Local Agent/web cần chạy lại trên commit khôi phục. Chưa nghiệm thu Windows/VeXeRe thật, chưa merge/deploy. Tiện ích Chrome và luồng `doc_lich_tab` giữ nguyên. |
| Hạ tầng CI, bảo vệ Production, OpenHands/OpenRouter | #320 | Draft cũ | PR chưa merge; phần Production deploy guard không phải điều kiện triển khai ứng dụng và không được dùng để chặn quy trình trực tiếp `main` tại `CLAUDE.md` mục 10. Chỉ xem xét các phần OpenHands/OpenRouter còn giá trị riêng biệt. |
| Hiệu suất điều hành và modal xếp xe | #403 | Đang mở | Nhánh cũ; chỉ lấy thay đổi còn thiếu sau khi so với main. |
| Tách cổng đăng nhập Super Admin | #414 | Đã merge; nghiệm thu follow-up | PR đã merge vào main; tiếp tục xác minh CI, đăng nhập độc lập, RPC Super Admin, RLS và triển khai Production theo bằng chứng mới nhất. |
| Chuẩn hóa nút/giao diện | #348 | Đã merge | Chỉ tham khảo lịch sử. |
| AI Center, tổng hợp các giai đoạn | #385 | Đang mở | Phải đối chiếu từng file với main; không merge mù toàn bộ. |
| AI Studio Nano Banana | #384 | Đã merge | Chỉ tham khảo lịch sử. |
| Đồng bộ lịch Vé Xe Rẻ | #387 | Đã merge | Giữ nguyên các quy tắc bảo toàn luồng ổn định trong CLAUDE.md. |
| Trợ lý giọng nói (Gemini Live) + chẩn đoán deploy | #429 | Đang mở (kiểm tra 2026-12-20) | Bản sửa oneof `voice_config` của Trợ lý đa phương thức (M09) + in lỗi bước `supabase db push` ra chú thích CI. Deploy Supabase trên `main` đỏ ở bước migration từ 2026-12-20 nên Edge Function đã sửa chưa lên Production (EM-005). |

## Cách sử dụng

- “Sửa Nhân sự” → M01; “Sửa Điều hành vận tải” → M03; “Sửa Trung tâm AI” → M09.
- “Gọi tất cả module” → rà soát M01–M10, xác định phạm vi và trạng thái từ GitHub trước khi giao việc.
- Danh mục này không khẳng định code đã được tách vật lý thành các ứng dụng riêng. TMS vẫn là một nền tảng thống nhất với ranh giới module logic.
