# Tài liệu dự án TMS

- **Thiết kế Giai đoạn 1** (đã phê duyệt 14/11/2026): tài liệu "TMS – Hệ sinh thái vận tải: Giai đoạn 1 – Phân tích & Thiết kế" trên claude.ai. Gồm 20 mục: mô hình kinh doanh, kiến trúc, multi-tenant, database, phân quyền, bán vé đa kênh, sổ cái, pháp lý, lộ trình, các quyết định đã chốt.
- Quy tắc bắt buộc khi phát triển: `../CLAUDE.md`.\n- Quy tắc văn bản/chứng từ TMS (Nghị định 30/2020/NĐ-CP, nạp có điều kiện cho tác vụ liên quan): [`rules/TMS-DOC-BASELINE-01.md`](rules/TMS-DOC-BASELINE-01.md).
- Thiết kế và lộ trình tích hợp Arena Native Coding Agent: `AI-CODING-AGENT-ARENA-NATIVE.md` (đã duyệt; chờ xác minh giao diện tích hợp chính thức trước khi bật tự động).

## Lộ trình

| Giai đoạn | Nội dung | Trạng thái |
| --- | --- | --- |
| 1 | Phân tích & thiết kế | Đã duyệt 14/11/2026 |
| 2 | Nền tảng SaaS: đăng nhập, nhà xe, chi nhánh, người dùng, phân quyền, cấu hình, vai trò, nhật ký | Xong 18/11/2026 (tổ chức + nhà xe tự đăng ký để GĐ 8) |
| 3 | Tuyến, xe, ghế, chuyến, lái xe, nhân viên, đại lý, hồ sơ giấy tờ | Xong 19/11/2026: 3.1 tuyến + giá, 3.2 loại xe + sơ đồ ghế + xe + giấy tờ (AI đọc), 3.3 lái xe / nhân viên + lý lịch hành nghề, 3.4 lịch chạy + chuyến + xếp xe + in lệnh vận chuyển. **3.5 đại lý: tạm hoãn (chủ đầu tư chưa duyệt làm)** |
| 4 | Kho ghế, bán vé quầy, QR chuyển khoản, đổi/hủy/hoàn | Xong 19/11/2026: 4.1 bán vé quầy + in vé nhiệt, 4.2 QR chuyển khoản xác nhận tay, 4.3 đổi / hủy / hoàn theo mốc phí, 4.4 bán khi mất mạng + nhập vé giấy. Thêm: nhập dữ liệu app cũ, lịch chạy theo tuyến kiểu Vexere, giao diện mới |
| 5 | Marketplace | Chưa |
| 6 | Điều hành, app lái xe, trung chuyển, hợp đồng, hàng hóa, Zalo Bot, quét ảnh AI | Chưa |
| 7 | Tài chính, báo cáo | Chưa |
| 8 | Hoàn thiện thương mại | Chưa |

## Kiến trúc hạ tầng – luân phiên hai dự án Supabase và sao lưu Google Drive (đã chốt, triển khai sau)

**Trạng thái:** Chủ đầu tư đã chốt yêu cầu ngày 22/12/2026. Chỉ đưa vào triển khai sau khi hoàn tất đợt sửa lỗi/code-agent hiện tại. Đây là yêu cầu kiến trúc/lộ trình, **chưa phải cấu hình đang chạy và chưa có code triển khai**.

### Mục tiêu vận hành

- Chuẩn bị sẵn hai dự án Supabase tương thích schema: **Dự án 1** và **Dự án 2**.
- TMS luân phiên nơi tiếp nhận dữ liệu theo chu kỳ: 1 → 2 → 1 → 2.
- Ngưỡng kích hoạt chuyển đổi mặc định: **95% dung lượng** dự án đang hoạt động. Ngưỡng phải cấu hình được trong Super Admin, không hard-code.
- Khi chuyển sang dự án còn lại, dự án vừa ngừng nhận ghi mới được sao lưu đầy đủ ra kho bên ngoài Supabase: **Google Drive hoặc ổ cứng máy tính do chủ đầu tư cấu hình** (có thể cấu hình cả hai). Chỉ sau khi bản sao lưu ở đích đã chọn được xác minh mới được phép dọn/thu hồi dữ liệu đã lưu trữ an toàn để chuẩn bị cho vòng tiếp theo.
- Lặp lại quy trình tương tự khi dự án thứ hai đạt ngưỡng 95%.
- Super Admin có màn hình theo dõi dung lượng, trạng thái Primary/Standby, lần chuyển đổi, tiến độ sao lưu, kiểm tra toàn vẹn, dọn dẹp, lỗi và khôi phục.
- Người dùng TMS không phải đổi tài khoản, URL hoặc thao tác thủ công khi luân phiên.

### Yêu cầu an toàn và kiến trúc bắt buộc

1. Không thực hiện bằng cách chỉ đổi Supabase URL/API key ở frontend. Xây dựng lớp điều phối dữ liệu phía server và định tuyến đọc/ghi có nhận biết vị trí dữ liệu.
2. Trước khi thiết kế phải kiểm kê schema, khóa ngoại, RPC, Edge Functions, Auth, Storage, Realtime, cron, webhook, RLS/RBAC và các luồng giao dịch hiện có.
3. Giữ một control plane ổn định cho định danh, tenant, phân quyền và cấu hình định tuyến. Không tự ý chia cắt các bảng có quan hệ giao dịch chặt chẽ (đặc biệt vé, ghế, chuyến, phân công và sổ cái tài chính) giữa hai PostgreSQL nếu chưa có thiết kế nhất quán/đối soát rõ ràng.
4. Mọi bản ghi phải có định danh toàn cục, tenant isolation, idempotency và metadata xác định dự án/vùng lưu trữ. Đọc phải tìm được dữ liệu ở cả hai dự án; cập nhật/xóa phải đi đúng nơi sở hữu bản ghi.
5. Chuyển đổi phải có trạng thái điều phối bền vững, khóa chuyển đổi, drain/đóng luồng ghi cũ, xử lý giao dịch đang chạy, kiểm tra dự án đích, kiểm tra ghi/đọc và cơ chế rollback. Không được có khoảng thời gian ghi thành công giả hoặc mất/nhân đôi giao dịch.
6. Sao lưu **cả hai dự án** ra kho độc lập với hai Supabase: Google Drive và/hoặc ổ cứng máy tính theo cấu hình. Nếu chọn ổ cứng máy tính, cần Desktop Agent/ứng dụng cục bộ có xác thực để nhận và ghi backup; Supabase cloud không thể tự ghi trực tiếp vào ổ cứng người dùng. Sao lưu phải mã hóa trước khi truyền/lưu, có manifest/checksum, phiên bản, retention, nhật ký và kiểm tra khôi phục định kỳ. Credential Google và Supabase chỉ lưu trong secret vault/server-side; tuyệt đối không đưa vào Git hoặc frontend.
7. Chỉ dọn dữ liệu sau khi xác minh bản sao lưu hoàn chỉnh, đối soát số lượng/quan hệ và xác nhận dữ liệu có thể khôi phục. Không bao giờ xóa giao dịch tài chính hoặc dữ liệu vận hành còn cần truy cập; ưu tiên archive có thể truy vấn/khôi phục.
8. Có cảnh báo sớm và chế độ bảo vệ trước ngưỡng đầy thực tế; không đợi database chuyển read-only mới bắt đầu di chuyển. Nếu dự án đích, Google Drive hoặc quy trình xác minh không sẵn sàng, phải dừng dọn dữ liệu và báo Super Admin; không chuyển đổi mù.
9. Phải đánh giá hạn mức Supabase theo từng project và theo Organization/plan. Hai dự án Free không mặc nhiên nhân đôi quota; không cam kết luân phiên sẽ giải quyết giới hạn tổng theo tổ chức.
10. Thiết kế kiểm thử phục hồi, mất kết nối giữa chừng, hết dung lượng, upload Drive lỗi, checksum sai, retry, ghi đồng thời, tenant isolation, dữ liệu trùng/thiếu và rollback trước khi bật tự động trên Production.

### Trình tự triển khai sau

1. Kiểm kê hạ tầng/schema và xác nhận vị trí hai dự án, quota, vùng lưu trữ.
2. Chọn mô hình phân vùng/luân phiên phù hợp với quan hệ dữ liệu thật; lập bản đồ dữ liệu và phương án cutover/rollback.
3. Chuẩn bị dự án thứ hai tương thích, thiết lập kho backup độc lập và cấu hình đích Google Drive và/hoặc ổ cứng máy tính (bao gồm Desktop Agent nếu chọn ổ cứng).
4. Xây dựng Backup Manager, Capacity Monitor và Data Router; hiển thị cấu hình ngưỡng 95% trong Super Admin.
5. Chạy thử backup/restore và chuyển đổi trên môi trường thử nghiệm; đối soát toàn bộ dữ liệu và quyền tenant.
6. Chỉ bật luân phiên Production sau khi có bằng chứng kiểm thử phục hồi và chuyển đổi không mất dữ liệu.

**Không tự ý:** tạo/sửa/xóa project production, thay secret, chạy migration production có rủi ro, dọn/xóa dữ liệu hoặc bật luân phiên thật trước khi có kế hoạch an toàn và xác nhận cần thiết của chủ đầu tư.
