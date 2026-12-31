# AI icon artwork — tiêu chí nghiệm thu và bàn giao thực thi

## 1. Mục tiêu bắt buộc

Hoàn thiện đủ **50 icon AI độc lập**, gồm 10 bộ phong cách × 5 biểu tượng cốt lõi, tích hợp vào PR #729.

Mỗi icon phải là một artwork AI riêng. Không dùng một ảnh tổng hợp rồi cắt thành nhiều file.

## 2. Năm biểu tượng cốt lõi

Theo đúng thứ tự:

1. `home` — Trang chủ
2. `ticket` — Vé
3. `bus` — Xe khách
4. `chart` — Thống kê
5. `settings` — Cài đặt

`camera` không thuộc bộ 5 biểu tượng cốt lõi và không được xuất hiện trong manifest 50 ảnh.

## 3. Mười phong cách đã duyệt — đúng thứ tự

1. **Modern 3D** — `ai-3d-realistic`
2. **Glassmorphism** — `ai-glassy-pastel`
3. **Neon Glow** — `ai-holographic`
4. **Gradient Color** — `ai-liquid-glass`
5. **Minimalist** — `ai-solid`
6. **Outline Style** — `ai-outline`
7. **Soft 3D** — `ai-soft-clay-3d`
8. **Dark Mode** — `ai-sculpted-ceramic`
9. **Luxury Gold** — `ai-chrome-3d`
10. **Futuristic AI** — `ai-iridescent-titanium`

Không tự ý đổi tên, đổi thứ tự, gộp phong cách hoặc thay pack ID. Mỗi bộ phải thể hiện rõ chất liệu/ngôn ngữ thiết kế riêng, không chỉ đổi màu.

## 4. Quy chuẩn đầu ra từng file

- PNG 1024×1024, RGBA 8-bit, nền trong suốt thực sự bằng alpha channel.
- Một file chỉ chứa một icon hoàn chỉnh, căn giữa, cân đối, không chạm mép canvas.
- Nhận diện rõ ở kích thước nhỏ; đường nét và chi tiết không bị bết.
- Năm icon trong cùng một bộ phải đồng nhất phong cách; mười bộ phải khác biệt thực sự.
- Không chữ, watermark, khung bảng, nền giả caro hoặc nền màu đặc.
- Artwork: `web/public/assets/ai-icon-packs/<pack-id>/<glyph>.png`
- Manifest: `web/public/assets/ai-icon-packs/manifest.json`

## 5. Quy trình tạo ảnh — tối ưu token và lượt tạo

Mục tiêu là giảm tối đa token văn bản, lượt tạo dư thừa và chi phí; **không được giảm chất lượng hoặc vi phạm tính độc lập của 50 ảnh**.

1. Đọc toàn bộ tài liệu và quy chuẩn này một lần trước khi tạo.
2. Soạn một prompt nền ngắn, dùng chung cho cả 50 ảnh.
3. Với mỗi ảnh chỉ thay hai biến: tên phong cách và glyph/mô tả hình tượng. Không lặp lại các chỉ dẫn dài giống nhau.
4. Tạo theo từng bộ 5 icon để kiểm soát tính nhất quán và phát hiện lỗi sớm.
5. Không tạo ảnh nháp, ảnh xem thử hoặc biến thể không cần thiết.
6. Không tạo lại ảnh đã đạt tiêu chuẩn; chỉ tái tạo file lỗi hoặc không đạt QA.
7. Tái sử dụng prompt nền và quy tắc đã thiết lập; không yêu cầu model phân tích lại toàn bộ brief cho từng ảnh.
8. Ưu tiên công cụ tạo ảnh AI sẵn có và đã được cho phép. Không tự ý dùng API/model trả phí, dịch vụ tính phí hoặc phát sinh chi phí.
9. Không tạo một sprite sheet/bảng tổng hợp rồi crop ra 5 hay 50 file. Mỗi đầu ra phải là ảnh độc lập.
10. Nếu công cụ không hỗ trợ xuất ảnh trực tiếp thành file PNG có alpha vào workspace, báo rõ giới hạn và đề xuất đường chuyển file ngắn nhất. Không tuyên bố đã tích hợp khi chưa có file thực tế.

**Mẫu prompt nền ngắn để tái sử dụng:**

"Tạo một icon ứng dụng TMS duy nhất mô tả [GLYPH], theo phong cách [STYLE]. Artwork cao cấp, rõ nghĩa, cân đối, căn giữa, silhouette dễ nhận diện ở 20–24 px, chi tiết tinh gọn, ánh sáng/chất liệu đúng phong cách, không chữ, không watermark, không khung, không vật thể phụ, nền trong suốt thực sự. Xuất một ảnh PNG độc lập 1024×1024 RGBA."

Có thể bổ sung một câu mô tả riêng cho glyph/phong cách khi cần để tránh hình tượng sai; không kéo dài prompt bằng cách lặp lại quy chuẩn chung.

## 6. Những cách làm bị cấm

- Không dùng SVG, Canvas, CSS, polygon, hình học lập trình hoặc procedural generator để giả làm AI artwork.
- Không dùng ảnh ghép, sprite sheet, crop infographic, ảnh stock, placeholder hoặc bản sao đổi màu.
- Không khai báo AI-generated nếu ảnh không thực sự được tạo bằng AI.
- Không dùng công cụ/model trả phí nếu chưa có chấp thuận rõ ràng.

## 7. Manifest và kiểm định tự động

Manifest phải ghi trung thực cho từng ảnh: pack ID, glyph, đường dẫn, kích thước, định dạng, byte size, SHA-256, `generatedByAI: true`, `generatedFromGeometry: false`.

Validator phải kiểm tra:
- Đủ chính xác 50 đường dẫn, không thiếu/thừa.
- PNG signature và cấu trúc file hợp lệ.
- 1024×1024, RGBA, alpha thực sự có vùng trong suốt.
- Không trùng SHA-256.
- Byte size và SHA-256 khớp manifest.
- Không có file giả, file rỗng hoặc placeholder.

Validator chỉ kiểm tra tài sản và manifest; không tự vẽ, tạo hoặc raster hóa artwork.

## 8. Kiểm định trực quan

- Mở và kiểm tra riêng từng ảnh trong đủ 50 ảnh; bảng tổng hợp chỉ dùng để đối chiếu, không thay thế kiểm tra từng file.
- Kiểm tra ở 20–24 px, 42 px, 64 px và 128 px.
- Kiểm tra trên nền sáng và tối; Desktop, Tablet và Mobile.
- Xác minh hình tượng: home có mái nhà/cửa; ticket nhận diện rõ vé; bus là xe khách; chart là biểu đồ; settings là bánh răng.
- Xác minh sự đồng nhất trong từng bộ và sự khác biệt thực sự giữa 10 phong cách.

## 9. Kiểm thử, tích hợp và quyền hạn

Sau khi đủ ảnh:
- Chạy icon validator, typecheck, unit tests, Tenant build và Super Admin build.
- Sửa các lỗi phát hiện được theo nhóm trong một lượt, chạy lại toàn bộ kiểm tra liên quan.
- Commit ảnh, manifest và mã nguồn lên nhánh PR #729.
- Báo cáo số lượng 50/50, danh sách tài sản, manifest, commit SHA, kết quả CI/test/build và bằng chứng visual QA.

**Không merge, không deploy Production.** Chỉ thực hiện trong PR #729. Không tự ý phát sinh chi phí.

## 10. Trạng thái nghiệm thu

Chỉ đánh dấu hoàn thành khi có đủ 50 PNG AI độc lập, manifest trung thực, validator PASS, Tenant và Super Admin build PASS, CI PASS và visual QA đủ 50 ảnh.

**CHƯA NGHIỆM THU nếu thiếu bất kỳ điều kiện nào ở trên.**
