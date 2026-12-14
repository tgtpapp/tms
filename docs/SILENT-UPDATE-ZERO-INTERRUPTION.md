# SILENT UPDATE – ZERO INTERRUPTION

**Trạng thái:** Tiêu chuẩn vận hành bắt buộc của TMS AI  
**Phạm vi:** Toàn bộ ứng dụng web/PWA, điện thoại và máy tính; áp dụng cho mọi lần phát hành phiên bản.

## 1. Mục tiêu

Cập nhật ứng dụng âm thầm ở nền, không làm gián đoạn thao tác của người dùng và đặc biệt không làm mất dữ liệu đang nhập dở. Trải nghiệm công việc đang diễn ra được ưu tiên cao hơn việc chuyển sang phiên bản mới ngay lập tức.

## 2. Quy tắc bắt buộc

1. Không tự động tải lại trang, đóng phiên hoặc điều hướng người dùng chỉ vì có phiên bản mới.
2. Không kích hoạt Service Worker mới theo cách chiếm quyền điều khiển hoặc làm thay đổi trang đang chạy giữa chừng.
3. Không làm mất dữ liệu biểu mẫu, nội dung soạn thảo, bộ lọc, lựa chọn, trạng thái màn hình hoặc thao tác chưa hoàn tất.
4. Tải và chuẩn bị tài nguyên phiên bản mới ở nền; phiên bản đang chạy tiếp tục phục vụ người dùng bình thường.
5. Chỉ chuyển phiên bản tại **điểm an toàn**: người dùng không còn thao tác chưa lưu, không có giao dịch/tiến trình nghiệp vụ đang thực hiện và ứng dụng xác nhận có thể chuyển.
6. Nếu chưa xác định được trạng thái an toàn, tiếp tục giữ phiên bản hiện tại; không ép cập nhật theo thời gian chờ.
7. Nếu tải/cài đặt phiên bản mới thất bại, tiếp tục dùng phiên bản ổn định hiện tại. Không để ứng dụng rơi vào trạng thái nửa cũ nửa mới.
8. Có khả năng khôi phục bản ổn định trước đó khi phiên bản mới gặp lỗi nghiêm trọng.
9. Không âm thầm thay đổi dữ liệu nghiệp vụ, quyền truy cập, cấu hình quan trọng hoặc hành vi nghiệp vụ. Những thay đổi này phải theo quy trình phê duyệt riêng.
10. Mọi cập nhật phải tương thích ngược trong giai đoạn chuyển tiếp; không xóa/đổi cấu trúc dữ liệu đang được phiên bản cũ sử dụng khi vẫn còn phiên hoạt động.

## 3. Bảo vệ dữ liệu đang nhập

- Tự lưu nháp cục bộ hoặc cơ chế lưu nháp phù hợp cho biểu mẫu dài và nội dung soạn thảo; không coi việc tải lại trang là cách lưu dữ liệu.
- Khôi phục được bản nháp sau khi đóng/mở lại ứng dụng hoặc khi trình duyệt/thiết bị gặp sự cố, trong giới hạn dữ liệu và quyền truy cập cho phép.
- Chỉ xóa bản nháp sau khi máy chủ xác nhận lưu thành công hoặc người dùng chủ động hủy.
- Tránh ghi đè bản nháp mới hơn bằng dữ liệu cũ; xử lý xung đột rõ ràng.
- Không lưu bí mật, token hoặc dữ liệu nhạy cảm vào nơi lưu trữ phía trình duyệt nếu không có thiết kế bảo mật phù hợp.

## 4. Luồng phát hành và kích hoạt phiên bản

1. AI/nhà phát triển làm việc trên nhánh riêng.
2. CI chạy các kiểm tra cần thiết và tạo Preview.
3. Người dùng kiểm tra Preview trên điện thoại/máy tính.
4. Chỉ sau khi người dùng xác nhận đạt mới đưa thay đổi vào `main`.
5. `main` là nhánh Production; Cloudflare Pages tự triển khai Production khi `main` thay đổi theo cấu hình đã thống nhất.
6. Người dùng đang mở ứng dụng tiếp tục làm việc trên phiên bản cũ cho đến điểm an toàn; người dùng mở phiên mới có thể nhận phiên bản mới.
7. Theo dõi lỗi sau phát hành và có phương án rollback khi cần.

## 5. Điểm an toàn khi chuyển phiên bản

Ứng dụng chỉ được chuyển phiên bản khi tất cả điều kiện liên quan đều đạt:

- Không có biểu mẫu hoặc trình soạn thảo đang có thay đổi chưa lưu.
- Không có hộp thoại nghiệp vụ đang xử lý hoặc xác nhận.
- Không có yêu cầu ghi dữ liệu/giao dịch đang chờ hoàn tất.
- Không có tác vụ tải lên/tải xuống hoặc quy trình nhiều bước đang chạy.
- Bản nháp cần thiết đã được lưu và xác minh có thể khôi phục.
- Phiên bản mới và phiên bản hiện tại tương thích với API/dữ liệu trong giai đoạn chuyển tiếp.

Nếu không thể xác minh một điều kiện, **không chuyển phiên bản**.

## 6. Tiêu chí nghiệm thu

- Có phiên bản mới trong lúc người dùng đang nhập biểu mẫu: không reload, dữ liệu nhập vẫn nguyên vẹn.
- Có phiên bản mới trong lúc đang mở modal, soạn thảo hoặc xử lý nghiệp vụ: không bị đóng hoặc gián đoạn.
- Đang lưu hoặc gửi giao dịch: không bị hủy giữa chừng; không tạo giao dịch trùng.
- Chuyển màn hình/đổi tab/quay lại ứng dụng: không tự ý reload khi còn công việc chưa hoàn tất.
- Sau khi lưu hoặc hoàn tất công việc và đến điểm an toàn: có thể chuyển phiên bản mà không mất trạng thái cần thiết.
- Mất mạng hoặc cài đặt phiên bản mới thất bại: phiên bản hiện tại vẫn hoạt động.
- Đóng/mở lại ứng dụng sau sự cố: bản nháp chưa lưu được khôi phục theo thiết kế.
- Kiểm tra trên điện thoại và máy tính, cả chế độ cài PWA và trình duyệt.
- Không có cập nhật nào âm thầm sửa dữ liệu nghiệp vụ hoặc nâng quyền người dùng.

## 7. Triển khai kỹ thuật

- Quản lý vòng đời Service Worker theo hướng chờ kích hoạt; không gọi cơ chế ép skip-waiting/claim gây reload ngoài điểm an toàn.
- Dùng vòng đời Service Worker chuẩn: tải/cài ở nền, giữ worker mới ở trạng thái waiting, chỉ activate sau khi mọi client cũ đã đóng. Không dùng `skipWaiting()`/`clients.claim()` để ép chuyển phiên bản.
- Với bản triển khai đầu tiên, chọn chính sách an toàn nhất: không thay worker trong bất kỳ tab đang mở nào; chờ tất cả tab/phiên bản cũ đóng. Chỉ bổ sung chuyển phiên ngay khi rảnh sau này nếu có bộ theo dõi trạng thái bận toàn ứng dụng được kiểm thử đầy đủ.
- Có cơ chế lưu/khôi phục bản nháp theo từng màn hình nghiệp vụ và kiểm thử phục hồi.
- Giữ tương thích API và schema trong thời gian các phiên bản cũ còn hoạt động.
- Có log phiên bản, kết quả cập nhật và lỗi để chẩn đoán; không ghi nội dung nhạy cảm của biểu mẫu vào log.

## 8. Ghi chú hiện trạng

Triển khai trong nhánh `feat/enterprise-silent-update`: `main.tsx` chỉ kiểm tra bản mới định kỳ và khi app quay lại foreground; không hiển thị nút tải lại và không gọi `window.location.reload()`. `sw.js` cài worker mới ở nền, không gọi `skipWaiting()` hoặc `clients.claim()`. Worker mới chỉ activate theo vòng đời chuẩn sau khi tất cả client còn dùng worker cũ đã đóng. Cần chạy CI và kiểm tra Preview thực tế trước khi coi thay đổi đã được nghiệm thu.

---

**Nguyên tắc cuối cùng:** Không hy sinh dữ liệu đang nhập hoặc thao tác đang diễn ra để cập nhật nhanh hơn. Khi chưa chắc an toàn, giữ nguyên phiên bản hiện tại.
