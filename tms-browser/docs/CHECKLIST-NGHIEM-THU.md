# Checklist nghiệm thu TMS Browser – giai đoạn 1 (VeXeRe, chỉ đọc)

**Trạng thái nghiệm thu: CHƯA ĐẠT — chưa có người thử trên máy Windows văn phòng với tài khoản VeXeRe thật.**

Mọi kết quả trong bảng hiện là **Chưa thử**. Chỉ điền **Đạt** khi có bằng chứng thực tế (ảnh chụp, tệp nhật ký, ghi chú giờ). Kết quả chạy giả lập hoặc test tự động **không** được tính là nghiệm thu VeXeRe thật.

## Thông tin lần thử

| Mục | Điền |
|---|---|
| Người thử (chủ tài khoản / nhân viên văn phòng) | |
| Ngày, giờ bắt đầu | |
| Máy Windows (tên, phiên bản Windows) | |
| Phiên bản TMS Browser (thẻ Trạng thái) | |
| Mã SHA-256 của tệp `.exe` (tính trên máy thử sau khi tải artifact) | |
| Bản build tham chiếu | Run CI mới nhất của PR #418, artifact `TMS-Browser-Setup` (xem mục Commit SHA trong PR) |
| Commit SHA của bản build | |
| Trình duyệt TMS Web (Chrome/Edge, phiên bản) | |
| Địa chỉ TMS Web đã dùng | |

Quy ước cột **Kết quả**: `Đạt` / `Không đạt` / `Chưa thử`. Khi `Không đạt`: ghi **thời điểm lỗi**, **mã lỗi** trên màn hình, và **đính kèm tệp nhật ký** xuất theo mục 7 của `HUONG-DAN-CAI-DAT.md`.

## A. Cài đặt và khởi động (điều kiện 1)

| Mã | Bước | Kết quả | Kết quả thực tế / bằng chứng |
|---|---|---|---|
| A1 | Tải kèm `SHA256SUMS.txt` trong artifact; tính lại SHA-256 của tệp `.exe` trên máy Windows và đối chiếu chính xác với dòng tương ứng trong tệp checksum | Chưa thử | |
| A2 | Cài mới (chưa có TMS Browser trên máy), không cần quyền quản trị | Chưa thử | |
| A3 | SmartScreen: có cảnh báo không; ghi rõ cách đã xử lý | Chưa thử | |
| A4 | Mở ứng dụng; biểu tượng xuất hiện ở khay hệ thống | Chưa thử | |
| A5 | Nhập mã nhà xe + cổng 47821, bấm "Lưu và khởi động lại Agent"; trạng thái "Đang chạy" | Chưa thử | |
| A6 | Bật "Khởi động cùng Windows"; khởi động lại máy, ứng dụng tự chạy nền | Chưa thử | |

## B. Kết nối TMS Web (điều kiện 1)

| Mã | Bước | Kết quả | Kết quả thực tế / bằng chứng |
|---|---|---|---|
| B1 | Mở TMS Web → Điều hành → Thao tác ▾ → "TMS Browser (VeXeRe)" | Chưa thử | |
| B2 | "Kiểm tra kết nối" → thấy TMS Browser và phiên bản agent | Chưa thử | |
| B3 | "Kết nối" → hộp chấp thuận hiện trên máy; bấm Chấp thuận trong 60 giây → trạng thái "Sẵn sàng" | Chưa thử | |
| B4 | Nếu trình duyệt hỏi quyền "thiết bị trong mạng cục bộ": ghi rõ hộp hiện hay không và đã bấm Cho phép | Chưa thử | |
| B5 | Bấm Từ chối (hoặc để hết 60 giây) → TMS báo "Chưa chấp thuận", không ghép nối | Chưa thử | |
| B6 | "Ngắt kết nối" → trạng thái "Chưa kết nối" | Chưa thử | |

## C. Mở đúng trang VeXeRe (điều kiện 2)

| Mã | Bước | Kết quả | Kết quả thực tế / bằng chứng |
|---|---|---|---|
| C1 | Bấm "Mở VeXeRe (Điều hành xe)" khi đã Sẵn sàng | Chưa thử | |
| C2 | Cửa sổ TMS Browser mở đúng `https://nhaxe.vexere.com/bus-management-ver2` (kiểm tra thanh địa chỉ) | Chưa thử | |
| C3 | Đăng nhập VeXeRe trực tiếp trên cửa sổ TMS Browser (không nhập qua TMS). Ghi nếu có CAPTCHA/MFA và người thử tự xử lý | Chưa thử | |

## D. Chọn ngày, kể cả ngày cũ (điều kiện 3, 4, 5)

Thử với các ngày trong bảng. Ghi lại ngày đọc được trên màn hình VeXeRe để đối chiếu.

| Mã | Ngày yêu cầu | Loại | Kết quả | Ngày hiển thị trên VeXeRe | Số chuyến TMS đọc được | Ghi chú |
|---|---|---|---|---|---|---|
| D1 | Ngày hôm nay | Hiện tại | Chưa thử | | | |
| D2 | Ngày mai | Tương lai | Chưa thử | | | |
| D3 | Ngày cũ, cách đây 7 ngày | Quá khứ | Chưa thử | | | |
| D4 | Ngày cũ, cách đây 30 ngày | Quá khứ | Chưa thử | | | |
| D5 | Ngày cũ có nhiều chuyến | Quá khứ | Chưa thử | | | |

| Mã | Bước | Kết quả | Kết quả thực tế / bằng chứng |
|---|---|---|---|
| D6 | Chọn ngày yêu cầu và bấm "Đọc lịch" → VeXeRe đổi đúng ngày (điều kiện 3) | Chưa thử | |
| D7 | Kết quả chỉ hiện khi ngày trên VeXeRe **khớp** ngày yêu cầu (điều kiện 4). Thử đổi ngày giữa chừng để xem TMS không hiển thị dữ liệu sai ngày | Chưa thử | |
| D8 | Chờ VeXeRe tải xong trước khi đọc; không đọc khi bảng còn đang tải (điều kiện 5) | Chưa thử | |
| D9 | Số chuyến và giờ đối chiếu được với màn hình VeXeRe thật (điều kiện 7). Ghi số lượng đối chiếu: ____ chuyến khớp / ____ chuyến lệch | Chưa thử | |
| D10 | Thử ít nhất 3 ngày khác nhau, đối chiếu từng ngày với VeXeRe thật (điều kiện 7) | Chưa thử | |
| D11 | Kiểm tra: không có thay đổi nào trên TMS sau khi đọc (phần "Chưa ghi vào TMS") | Chưa thử | |

## E. Lỗi có log rõ nguyên nhân (điều kiện 6)

Các bước này cần thử chủ động (ví dụ đổi tạm sang trang không phải VeXeRe, đăng xuất VeXeRe). Không tự sửa dữ liệu VeXeRe.

| Mã | Tình huống | Kết quả | Mã lỗi hiển thị + ghi trong nhật ký |
|---|---|---|---|
| E1 | Chưa mở VeXeRe mà bấm "Đọc lịch" → báo "Chưa mở trang VeXeRe" | Chưa thử | |
| E2 | Đăng xuất VeXeRe rồi đọc → báo phiên VeXeRe hết hạn, không đọc | Chưa thử | |
| E3 | Không tìm thấy ô chọn ngày (nếu gặp) → báo rõ, nhật ký có nguyên nhân | Chưa thử | |
| E4 | Không đổi được ngày (nếu gặp) → báo "chưa đổi sang ngày yêu cầu" | Chưa thử | |
| E5 | Dữ liệu chưa tải xong (nếu gặp) → báo "chưa tải xong", nhật ký có nguyên nhân | Chưa thử | |
| E6 | Tắt TMS Browser rồi bấm Kiểm tra kết nối → báo "Không kết nối được" kèm hướng dẫn | Chưa thử | |
| E7 | Đợi 15 phút (hoặc hết phiên) rồi bấm lệnh → báo phiên hết hạn, yêu cầu kết nối lại | Chưa thử | |

## F. Bảo vệ và an toàn

| Mã | Kiểm tra | Kết quả | Bằng chứng |
|---|---|---|---|
| F1 | Trang TMS không được phép (địa chỉ lạ) không gọi được TMS Browser | Chưa thử | |
| F2 | Mật khẩu, cookie, token không xuất hiện trong nhật ký (mở tệp .log kiểm tra) | Chưa thử | |
| F3 | Không có hành vi vượt CAPTCHA/MFA; người thử tự thao tác khi VeXeRe yêu cầu | Chưa thử | |
| F4 | Xuất nhật ký chẩn đoán thành công (mục 7 hướng dẫn) | Chưa thử | |

## G. Ghi nhận nghiệm thu

- Số mục **Đạt**: ____ / Số mục **Không đạt**: ____ / Số mục **Chưa thử**: ____
- Các điều kiện 1–7 đã đạt: ☐ 1 ☐ 2 ☐ 3 ☐ 4 ☐ 5 ☐ 6 ☐ 7 (chỉ tick khi có bằng chứng)
- Điều kiện 8 (không coi DOM là đã kiểm chứng khi chỉ có test giả lập): đánh dấu **Đạt** chỉ khi toàn bộ mục C, D, E được thử trên VeXeRe thật.
- Người thử ký tên / ngày: ______________________
- Kết luận: ☐ Đạt nghiệm thu ☐ Chưa đạt (kèm danh sách lỗi và tệp nhật ký)

> Không tick kết luận "Đạt" khi còn mục **Chưa thử** hoặc **Không đạt** chưa được xử lý.
