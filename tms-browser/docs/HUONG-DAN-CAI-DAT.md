# TMS Browser – Hướng dẫn cài đặt, kết nối và xuất nhật ký

Dành cho nhân viên văn phòng và chủ tài khoản TMS. Áp dụng cho **giai đoạn 1**: chỉ **đọc** lịch VeXeRe, không ghi đè lịch TMS.

> Trạng thái: bản cài **chưa ký số**. Lần đầu chạy, Windows SmartScreen có thể cảnh báo. Chỉ tiếp tục khi file đúng là bản đã được Arena/kỹ thuật gửi và mã SHA-256 khớp (mục 1).

## 0. Yêu cầu

- Windows 10 hoặc 11, 64-bit.
- Tài khoản Windows có quyền cài đặt cho người dùng hiện tại (không cần quyền quản trị).
- Có tài khoản VeXeRe nhà xe (đăng nhập trực tiếp trên cửa sổ TMS Browser).
- Trình duyệt Chrome hoặc Edge mới để mở TMS Web.
- Kết nối Internet bình thường (TMS Web và VeXeRe cần Internet; TMS Browser chạy trên máy này).

## 1. Kiểm tra tệp cài đặt

Tệp: `TMS-Browser-Setup-<phiên bản>.exe`.

Mở PowerShell trong thư mục chứa tệp và chạy:

```powershell
Get-FileHash .\TMS-Browser-Setup-*.exe -Algorithm SHA256
```

So sánh với mã SHA-256 mà kỹ thuật đã công bố cho đúng bản build (ghi trong PR #418). Nếu **không khớp, không cài**, báo kỹ thuật.

Lưu ý: artifact tải từ GitHub Actions là một tệp nén (zip). Giải nén để lấy `TMS-Browser-Setup-<phiên bản>.exe` rồi mới tính SHA-256.

## 2. Cài đặt

1. Nhấp đôi `TMS-Browser-Setup-<phiên bản>.exe`.
2. Nếu SmartScreen hiện "Windows protected your PC": bấm **More info** → **Run anyway** (chỉ làm khi mã SHA-256 đã khớp).
3. Chọn thư mục cài (mặc định ổn), bấm **Install**, rồi **Finish**.
4. Ứng dụng tự khởi động cùng Windows (có thể tắt trong màn hình cài đặt của ứng dụng). Biểu tượng TMS Browser nằm ở khay hệ thống (góc dưới bên phải, mục mũi tên ▲).

## 3. Cấu hình lần đầu

Mở TMS Browser từ khay hệ thống → thẻ **Cấu hình nhà xe**:

- **Mã nhà xe**: chuỗi UUID do kỹ thuật/chủ tài khoản cung cấp. Phải đúng nhà xe đang dùng.
- **Địa chỉ TMS được phép**: hiển thị ngay trong thẻ (cấu hình sẵn, không sửa trên giao diện). Không chấp nhận địa chỉ lạ.
- **Cổng nội bộ**: mặc định `47821`. Không đổi trừ khi kỹ thuật yêu cầu.

Bấm **Lưu và khởi động lại Agent**. Thẻ **Trạng thái** hiển thị **Đang chạy**.

## 4. Kết nối TMS Web với TMS Browser

1. Mở TMS Web (Chrome/Edge) bằng tài khoản có quyền Điều hành xe.
2. Vào **Điều hành** → menu **Thao tác ▾** → **🖥 TMS Browser (VeXeRe)**.
3. Bấm **Kiểm tra kết nối**. Nếu thấy "Đã thấy TMS Browser trên máy này" là đúng.
4. Bấm **Kết nối**. Trên máy có TMS Browser sẽ hiện hộp thoại hỏi chấp thuận: **kiểm tra đúng tên nhà xe và địa chỉ TMS, rồi bấm Chấp thuận trong 60 giây**. Nếu không bấm, hoặc bấm Từ chối, kết nối không được tạo.
5. Nếu Chrome/Edge hiện hộp hỏi **quyền truy cập thiết bị trong mạng cục bộ**: bấm **Cho phép**. Đây là quyền để TMS Web nói chuyện với TMS Browser trên chính máy này. Không bấm Chặn.
6. Trạng thái chuyển sang **Sẵn sàng**. Phiên có hiệu lực **15 phút**; hết hạn thì bấm **Kết nối** lại.

## 5. Mở VeXeRe và đọc lịch

1. Bấm **Mở VeXeRe (Điều hành xe)**. Cửa sổ TMS Browser sẽ mở trang VeXeRe.
2. **Đăng nhập VeXeRe trực tiếp trên cửa sổ đó.** Không nhập mật khẩu VeXeRe vào TMS Web. Nếu VeXeRe hỏi mã xác thực/CAPTCHA, tự thao tác trên cửa sổ đó; TMS không vượt qua các bước này.
3. Trở lại TMS Web, chọn **Ngày** (có thể chọn ngày cũ), bấm **Đọc lịch ngày này**.
4. TMS Browser sẽ tự chọn đúng ngày trên VeXeRe, chờ dữ liệu tải xong, rồi kiểm tra ngày đang hiển thị trước khi đọc. Nếu ngày không khớp, TMS **không hiển thị** dữ liệu và báo lỗi.
5. Kết quả hiện bảng chuyến. Dòng "Chưa ghi vào TMS" nghĩa là chưa có thay đổi nào trên TMS.

Nếu báo lỗi, đọc dòng **Cách xử lý** và **Mã lỗi** trên màn hình, rồi làm theo mục 7.

## 6. Ngắt kết nối

- Trong TMS Web: bấm **Ngắt kết nối**.
- Trên TMS Browser: có thể thu nhỏ vào khay; muốn dừng hẳn, chuột phải biểu tượng khay → **Thoát**.

## 7. Xuất nhật ký chẩn đoán (khi có lỗi)

Khi gặp lỗi, cần gửi kèm **nhật ký**, **thời điểm lỗi** và **phiên bản ứng dụng**.

1. Mở TMS Browser từ khay hệ thống.
2. Ở thẻ **Nhật ký hoạt động**, bấm **Xuất nhật ký chẩn đoán**. Chọn nơi lưu (ví dụ Desktop). Tệp có tên `tms-browser-log-<ngày>.log`.
3. Nếu cần xem thư mục nhật ký gốc, bấm **Mở thư mục nhật ký**.
4. Ghi lại: **thời điểm lỗi** (giờ, ngày), **ngày đang chọn trên TMS** khi lỗi, **mã lỗi** hiển thị, và **phiên bản** (xem ở dòng Phiên bản trong thẻ **Trạng thái**).
5. Gửi tệp `.log` và các thông tin trên cho kỹ thuật.

Nhật ký **không chứa** mật khẩu VeXeRe, cookie, hay token phiên. Nếu thấy thông tin nhạy cảm trong nhật ký, báo ngay cho kỹ thuật và **không gửi ra ngoài**.

## 8. Gỡ cài đặt

Windows: **Settings → Apps → TMS Browser → Uninstall**. Dữ liệu cấu hình nằm trong thư mục người dùng và có thể xóa thủ công nếu cần.

## 9. Các lỗi thường gặp

| Hiện tượng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| "Không kết nối được TMS Browser" | Ứng dụng chưa chạy, hoặc bị tắt khỏi khay | Mở TMS Browser từ Start menu; kiểm tra Cho phép quyền mạng cục bộ |
| Không thấy hộp chấp thuận | Hộp đã đóng quá 60 giây | Bấm Kết nối lại |
| "Chưa chấp thuận" | Đã bấm Từ chối hoặc hết giờ | Bấm Kết nối và chấp thuận |
| "Phiên đã hết hạn" | Quá 15 phút | Bấm Kết nối lại |
| Ngày không khớp | VeXeRe chưa đổi ngày kịp | Thử đọc lại; nếu lặp lại, xuất nhật ký |
| Không tìm thấy ô chọn ngày | VeXeRe có thể đã đổi giao diện | Báo kỹ thuật kèm nhật ký, không tự sửa |
| Bị yêu cầu đăng nhập VeXeRe | Phiên VeXeRe hết | Đăng nhập lại trên cửa sổ TMS Browser |
