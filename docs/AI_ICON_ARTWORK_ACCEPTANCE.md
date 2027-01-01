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

## 5. Quy trình tạo ảnh — tối ưu token ChatGPT và lượt tạo miễn phí

Mục tiêu là dùng **ít token ChatGPT nhất có thể**, ít lượt tạo nhất có thể và không phát sinh chi phí; tuyệt đối không đánh đổi chất lượng hoặc tính độc lập của 50 ảnh.

1. Chỉ đọc brief và quy chuẩn đầy đủ một lần trong phiên làm việc. Sau đó dùng bảng thông số ngắn bên dưới, không dán lại toàn bộ tài liệu vào từng yêu cầu tạo ảnh.
2. Tạo một prompt nền tối giản, tái sử dụng xuyên suốt 50 ảnh. Mỗi yêu cầu chỉ truyền mã phong cách và glyph cần tạo; không lặp lại giải thích, checklist hay bối cảnh dài.
3. Chia theo 10 pack, mỗi pack 5 glyph. Theo dõi trạng thái từng file bằng checklist/manifest để không tạo trùng hoặc mất lượt.
4. Dùng lượt tạo ảnh miễn phí sẵn có của ChatGPT trước. Không nâng cấp gói, mua credit, gọi API, chuyển sang model trả phí hoặc dịch vụ bên ngoài tính phí nếu chưa có chấp thuận rõ ràng.
5. Mỗi icon chỉ được phép **một lần gọi tạo ảnh duy nhất**. Trước khi gọi, phải chốt prompt và yêu cầu đầu ra đầy đủ; không tạo nháp, preview, biến thể hoặc ảnh trang trí.
6. **Cấm tạo lại, chỉnh sửa bằng AI, inpaint, regenerate hoặc thử prompt lần hai** cho cùng một glyph, kể cả khi ảnh đầu tiên không đạt QA. Không tự tiêu thêm lượt miễn phí để sửa ảnh.
7. Nếu ảnh đầu tiên bị lỗi hoặc không đạt, giữ nguyên file để báo cáo trạng thái FAIL/NEEDS_REVIEW; dừng ở icon đó hoặc tiếp tục các icon khác mà chưa cần tạo lại. Chỉ được tạo lần thứ hai khi người dùng ra lệnh riêng, rõ ràng cho đúng icon đó.
8. Nếu công cụ hỗ trợ tạo nhiều ảnh độc lập trong một lượt, chỉ dùng khi mỗi ảnh trả về thành file riêng và ánh xạ chính xác một-một với glyph/style. Không dùng ảnh ghép thay cho các PNG độc lập.
9. Không tạo sprite sheet, collage hay bảng 5/50 icon để crop. Mỗi icon phải là một artwork độc lập.
10. Tối ưu câu lệnh văn bản, không bỏ kiểm tra. Chỉ kiểm tra theo checklist cô đọng; không yêu cầu model tóm tắt lại brief hoặc giải thích quy trình sau mỗi ảnh.
11. Nếu hạn mức miễn phí ChatGPT hết hoặc công cụ không thể xuất PNG RGBA có alpha vào workspace, dừng tạo ảnh, giữ nguyên các file đã có và báo số file còn thiếu. Không tự chuyển sang phương án tính phí.
12. Nếu cần chuyển file thủ công, chỉ đề xuất một lần đường chuyển ngắn nhất; không yêu cầu người dùng tải lên lại file đã có sẵn.
13. Không tuyên bố đã tạo/tích hợp ảnh nếu chưa có 50 file thực tế, manifest và kết quả validator.

**Bảng biến ngắn dùng cho prompt:** 10 pack ID và 5 glyph ID đã được liệt kê tại Mục 2–3. Chỉ truyền `STYLE=<pack-id>` và `GLYPH=<glyph>`; giữ cố định mọi quy chuẩn còn lại.

**Prompt nền tối giản tái sử dụng:**

`TMS app icon; glyph={GLYPH}; style={STYLE}. Premium, instantly recognizable at 20–24px, centered balanced composition, clean silhouette, style-specific material/lighting, no text/watermark/frame/extra objects, genuinely transparent background. Return ONE independent 1024x1024 RGBA PNG.`

**Nguyên tắc hạn mức:** ưu tiên một lần tạo đạt chuẩn cho mỗi glyph; không có cam kết rằng ChatGPT hỗ trợ batch 5 ảnh độc lập hoặc rằng hạn mức miễn phí đủ cho 50 ảnh. Kiểm tra khả năng thực tế trước khi chọn batch; tuyệt đối không tiêu lượt vào thử nghiệm không cần thiết.

## 6. Sổ theo dõi lượt tạo đã sử dụng — KHÔNG TẠO LẠI

Sổ này là nguồn kiểm soát chống tạo trùng. Một glyph đã xuất hiện trong kết quả tạo ảnh thì được xem là **đã tiêu lượt tạo**, kể cả ảnh ghép không đạt chuẩn file độc lập. Không được tạo lại glyph đó, trừ khi người dùng cho phép rõ ràng đúng glyph.

| Pack | Glyph | Lượt tạo đã dùng | Kết quả đã quan sát | Trạng thái |
|---|---|---:|---|---|
| `ai-3d-realistic` | `home` | 2 | Xuất hiện trong ảnh ghép 5 biểu tượng; sau đó có thêm một ảnh Home độc lập | ĐÃ TẠO, BỊ TRÙNG; KHÔNG TẠO LẠI |
| `ai-3d-realistic` | `ticket` | 1 | Xuất hiện trong ảnh ghép cùng Home, Bus, Chart, Settings | ĐÃ TẠO; KHÔNG TẠO LẠI |
| `ai-3d-realistic` | `bus` | 1 | Xuất hiện trong ảnh ghép cùng Home, Ticket, Chart, Settings | ĐÃ TẠO; KHÔNG TẠO LẠI |
| `ai-3d-realistic` | `chart` | 1 | Xuất hiện trong ảnh ghép cùng Home, Ticket, Bus, Settings | ĐÃ TẠO; KHÔNG TẠO LẠI |
| `ai-3d-realistic` | `settings` | 1 | Xuất hiện trong ảnh ghép cùng Home, Ticket, Bus, Chart | ĐÃ TẠO; KHÔNG TẠO LẠI |

**Bằng chứng hiện có trong phiên làm việc:**
- Ảnh ghép 5 biểu tượng: `/mnt/data/a_clean_graphic_set_on_a_transparent_background_f.png` — 2172×724, RGBA. Đây là một ảnh ghép, không phải 5 PNG độc lập; không được crop để đưa vào manifest.
- Ảnh Home độc lập: `/mnt/data/a_high_detail_polished_3d_cgi_app_icon_style_illu.png` — 1261×1247, RGBA. Đây là lần tạo Home thứ hai; kích thước không đạt chuẩn 1024×1024.

**Quyết định:** Cả 5 glyph trên được đánh dấu đã tiêu lượt tạo và bị khóa chống tạo trùng. Hai ảnh hiện có không được tính là tài sản đạt chuẩn tích hợp PR vì không đáp ứng cấu trúc 5 file độc lập và/hoặc kích thước 1024×1024. Không tự crop, resize, chỉnh sửa, tạo lại hoặc thay thế. Các lượt tạo còn lại phải tra sổ này trước khi gọi công cụ; nếu glyph đã có trong sổ thì tuyệt đối bỏ qua và báo người dùng, không gọi tạo ảnh.

## 7. Những cách làm bị cấm

- Không dùng SVG, Canvas, CSS, polygon, hình học lập trình hoặc procedural generator để giả làm AI artwork.
- Không dùng ảnh ghép, sprite sheet, crop infographic, ảnh stock, placeholder hoặc bản sao đổi màu.
- Không khai báo AI-generated nếu ảnh không thực sự được tạo bằng AI.
- Không dùng công cụ/model trả phí nếu chưa có chấp thuận rõ ràng.

## 8. Manifest và kiểm định tự động

Manifest phải ghi trung thực cho từng ảnh: pack ID, glyph, đường dẫn, kích thước, định dạng, byte size, SHA-256, `generatedByAI: true`, `generatedFromGeometry: false`.

Validator phải kiểm tra:
- Đủ chính xác 50 đường dẫn, không thiếu/thừa.
- PNG signature và cấu trúc file hợp lệ.
- 1024×1024, RGBA, alpha thực sự có vùng trong suốt.
- Không trùng SHA-256.
- Byte size và SHA-256 khớp manifest.
- Không có file giả, file rỗng hoặc placeholder.

Validator chỉ kiểm tra tài sản và manifest; không tự vẽ, tạo hoặc raster hóa artwork.

## 9. Kiểm định trực quan

- Mở và kiểm tra riêng từng ảnh trong đủ 50 ảnh; bảng tổng hợp chỉ dùng để đối chiếu, không thay thế kiểm tra từng file.
- Kiểm tra ở 20–24 px, 42 px, 64 px và 128 px.
- Kiểm tra trên nền sáng và tối; Desktop, Tablet và Mobile.
- Xác minh hình tượng: home có mái nhà/cửa; ticket nhận diện rõ vé; bus là xe khách; chart là biểu đồ; settings là bánh răng.
- Xác minh sự đồng nhất trong từng bộ và sự khác biệt thực sự giữa 10 phong cách.

## 10. Kiểm thử, tích hợp và quyền hạn

Sau khi đủ ảnh:
- Chạy icon validator, typecheck, unit tests, Tenant build và Super Admin build.
- Sửa các lỗi phát hiện được theo nhóm trong một lượt, chạy lại toàn bộ kiểm tra liên quan.
- Commit ảnh, manifest và mã nguồn lên nhánh PR #729.
- Báo cáo số lượng 50/50, danh sách tài sản, manifest, commit SHA, kết quả CI/test/build và bằng chứng visual QA.

**Không merge, không deploy Production.** Chỉ thực hiện trong PR #729. Không tự ý phát sinh chi phí.

## 11. Trạng thái nghiệm thu

Chỉ đánh dấu hoàn thành khi có đủ 50 PNG AI độc lập, manifest trung thực, validator PASS, Tenant và Super Admin build PASS, CI PASS và visual QA đủ 50 ảnh.

**CHƯA NGHIỆM THU nếu thiếu bất kỳ điều kiện nào ở trên.**
