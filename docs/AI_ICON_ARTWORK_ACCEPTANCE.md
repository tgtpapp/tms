# AI icon artwork — tiêu chí nghiệm thu và bàn giao thực thi

## 1. Mục tiêu bắt buộc

Hoàn thiện đủ **290 icon AI độc lập**, gồm 10 bộ phong cách × 29 biểu tượng sidebar, tích hợp vào PR #729.

Mỗi icon phải là một artwork AI riêng. Không dùng một ảnh tổng hợp rồi cắt thành nhiều file.

## 2. Danh mục 29 glyph sidebar — đúng thứ tự

1. `home`
2. `calendar`
3. `location`
4. `steering`
5. `ticket`
6. `signature`
7. `shieldWarning`
8. `fuel`
9. `road`
10. `tools`
11. `chart`
12. `bus`
13. `route`
14. `badge`
15. `clipboard`
16. `timesheet`
17. `network`
18. `building`
19. `document`
20. `folder`
21. `camera`
22. `users`
23. `shieldCheck`
24. `settings`
25. `history`
26. `user`
27. `headset`
28. `play`
29. `qr`

Mỗi glyph phải là hình tượng độc lập, không có chữ/tên/nhãn hiển thị trong artwork. Tên glyph chỉ được dùng trong tên file, mã nguồn và manifest.

## 3. Mười phong cách đã duyệt — đúng thứ tự

1. **3D chân thực** — `ai-3d-realistic`
2. **Kính pastel** — `ai-glassy-pastel`
3. **Neon phát sáng** — `ai-holographic`
4. **Chuyển sắc đa màu** — `ai-liquid-glass`
5. **Tối giản** — `ai-solid`
6. **Nét viền** — `ai-outline`
7. **Đất sét 3D mềm** — `ai-soft-clay-3d`
8. **Gốm sứ tông tối** — `ai-sculpted-ceramic`
9. **Vàng kim sang trọng** — `ai-chrome-3d`
10. **Titan ánh sắc tương lai** — `ai-iridescent-titanium`

Tên hiển thị trong giao diện và tài liệu phải dùng tiếng Việt. Pack ID tiếng Anh chỉ là mã kỹ thuật nội bộ, giữ nguyên để không phá vỡ đường dẫn tài sản, dữ liệu lưu và tương thích ngược. Không tự ý đổi thứ tự, gộp phong cách hoặc thay pack ID. Mỗi bộ phải thể hiện rõ chất liệu/ngôn ngữ thiết kế riêng, không chỉ đổi màu.

## 4. Quy chuẩn đầu ra từng file

- PNG 1024×1024, RGBA 8-bit, nền trong suốt thực sự bằng alpha channel.
- Một file chỉ chứa một icon hoàn chỉnh, căn giữa, cân đối, không chạm mép canvas.
- Nhận diện rõ ở kích thước nhỏ; đường nét và chi tiết không bị bết.
- 29 icon trong cùng một bộ phải đồng nhất phong cách; mười bộ phải khác biệt thực sự.
- Không chữ, tên chức năng, ký tự, số thứ tự, watermark, khung bảng, nền giả caro hoặc nền màu đặc.
- Artwork: `web/public/assets/ai-icon-packs/<pack-id>/<glyph>.png`
- Manifest: `web/public/assets/ai-icon-packs/manifest.json`

## 5. Quy trình tạo ảnh — pack 01 là chuẩn gốc, tuyệt đối không tạo ảnh ghép

### 5.1. Chuẩn phong cách

- **Pack 01 — `ai-3d-realistic` là bộ chuẩn gốc duy nhất** để đối chiếu hình tượng, bố cục, tỷ lệ chủ thể, độ rõ silhouette, độ hoàn thiện và tính nhất quán của 29 glyph.
- Khi tạo cùng glyph ở pack 02–10, phải dùng đúng icon độc lập tương ứng của pack 01 làm ảnh tham chiếu phong cách nếu công cụ hỗ trợ ảnh tham chiếu. Chỉ thay đổi ngôn ngữ vật liệu/ánh sáng theo pack đích; không đổi ý nghĩa glyph, góc nhìn nhận diện cốt lõi hoặc bố cục tùy tiện.
- Pack 01 là chuẩn về **nhận diện và cấu trúc**, không có nghĩa sao chép nguyên xi chất liệu Modern 3D sang các pack khác. Mỗi pack vẫn phải thể hiện đúng phong cách riêng tại Mục 3.
- Chỉ được dùng **một file icon độc lập** làm tham chiếu cho mỗi lần tạo. Cấm dùng ảnh ghép, sprite sheet, contact sheet hoặc ảnh chứa nhiều glyph làm ảnh tham chiếu.
- Nếu chưa xác định được file độc lập đúng glyph trong pack 01, **dừng tại đó** và báo thiếu nguồn tham chiếu; không tự đoán, không lấy ảnh ghép thay thế.

### 5.2. Quy tắc tạo — mỗi lần đúng một icon

1. Mỗi lần gọi công cụ tạo ảnh chỉ được yêu cầu và nhận **đúng 01 icon cho đúng 01 glyph của đúng 01 pack**.
2. Một lượt tạo phải ánh xạ một-một: `STYLE=<pack-id>`, `GLYPH=<glyph>`. Không yêu cầu 5 icon, nhiều glyph, nhiều biểu tượng, bộ icon, bảng icon hoặc nhiều phương án trong cùng một lượt.
3. Kết quả hợp lệ phải là **một ảnh độc lập chỉ có một biểu tượng hoàn chỉnh**. Nếu công cụ trả về ảnh có 2 biểu tượng trở lên, ảnh ghép 29 biểu tượng, sprite sheet, contact sheet hoặc bố cục nhiều ô thì kết quả đó là **FAIL ngay lập tức**.
4. **ẢNH GHÉP TUYỆT ĐỐI KHÔNG ĐƯỢC PHÉP DƯỚI BẤT KỲ HÌNH THỨC NÀO.** Không tạo, nhận, sử dụng, crop hoặc tách ảnh ghép. Không có ngoại lệ, kể cả ảnh ghép đẹp, đủ 29 glyph, nền trong suốt hoặc có thể crop được.
5. Khi phát hiện ảnh ghép hoặc sai glyph: không crop, không tách ô, không dùng lại một phần, không đưa vào manifest, không commit. Đánh dấu FAIL và dừng quy trình tại glyph đó để báo cáo.
6. Không được tự động gọi tạo lại sau FAIL. Chỉ được tạo lần tiếp theo cho đúng glyph đó khi người dùng cho phép rõ ràng; lần tạo được cho phép vẫn phải tuân thủ đúng một icon độc lập.
7. Trước mỗi lượt tạo, kiểm tra sổ tại Mục 6 để tránh tạo trùng. Sau mỗi lượt, cập nhật sổ ngay với pack, glyph, kết quả và trạng thái; không gọi lượt kế tiếp trước khi xác nhận kết quả chỉ có một glyph.
8. Hoàn tất từng glyph rồi mới chuyển sang glyph tiếp theo; hoàn tất 29 glyph của một pack rồi mới chuyển pack tiếp theo. Không batch 29 glyph.
9. Không tạo nháp, preview, biến thể hoặc ảnh trang trí. Không tạo lại, inpaint, regenerate hay chỉnh sửa bằng AI nếu chưa có lệnh riêng của người dùng cho đúng glyph.
10. Dùng lượt tạo miễn phí sẵn có trước. Không nâng cấp gói, mua credit, gọi API, chuyển sang model trả phí hoặc dịch vụ bên ngoài tính phí nếu chưa có chấp thuận rõ ràng.
11. Nếu hạn mức miễn phí hết hoặc công cụ không thể xuất PNG RGBA có alpha vào workspace, dừng tạo ảnh, giữ nguyên file đã có và báo số file còn thiếu. Không tự chuyển sang phương án tính phí.
12. Không tuyên bố đã tạo/tích hợp ảnh nếu chưa có file thực tế, manifest và kết quả validator.

### 5.3. Prompt nền bắt buộc

Dùng prompt ngắn, thay đúng hai biến `STYLE` và `GLYPH`; kèm **một ảnh tham chiếu độc lập cùng glyph từ pack 01**:

`Create exactly ONE standalone TMS app icon. STYLE=<pack-id>; GLYPH=<glyph>. Use the matching single-glyph Pack 01 icon as the identity, composition and proportion reference; render the target pack's distinct material and visual language. One subject only, centered, instantly recognizable at 20–24px, clean silhouette, transparent alpha background. No text, no letters, no numbers, no labels, no names, no second icon, no extra symbol, no collage, no grid, no sprite sheet, no contact sheet, no multiple panels, no text, no watermark, no frame. Output exactly one independent 1024x1024 RGBA PNG.`

### 5.4. Cổng kiểm tra ngay sau mỗi lượt

Trước khi chấp nhận hoặc chuyển sang glyph tiếp theo, xác minh đủ tất cả:

- [ ] Chỉ có đúng **01 biểu tượng** trong toàn bộ canvas.
- [ ] Glyph đúng tuyệt đối với yêu cầu; không nhầm lẫn với glyph khác.
- [ ] Không có biểu tượng phụ, bản lặp, ô phụ, ảnh ghép, sprite sheet hoặc contact sheet.
- [ ] Là một file ảnh độc lập, không phải ảnh tổng hợp cần crop.
- [ ] PNG 1024×1024, RGBA 8-bit, alpha trong suốt thực sự.
- [ ] Phong cách đúng pack đích và không phá vỡ nhận diện/bố cục chuẩn pack 01.

**Chỉ khi cả 6 điều kiện PASS mới được ghi nhận PASS và chuyển sang icon tiếp theo.** Nếu bất kỳ điều kiện nào FAIL, khóa kết quả, không crop/không sửa/không tạo lại và báo người dùng.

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

**Quyết định:** Chỉ 5 glyph `home`, `ticket`, `bus`, `chart`, `settings` của pack 01 được ghi nhận đã tiêu lượt tạo; 24 glyph còn lại và các pack 02–10 chưa có bằng chứng tạo độc lập đạt chuẩn. Hai ảnh hiện có không được tính là tài sản đạt chuẩn tích hợp PR vì không đáp ứng cấu trúc file độc lập và/hoặc kích thước 1024×1024. Không tự crop, resize, chỉnh sửa, tạo lại hoặc thay thế. Các lượt tạo còn lại phải tra sổ này trước khi gọi công cụ; nếu glyph đã có trong sổ thì tuyệt đối bỏ qua và báo người dùng, không gọi tạo ảnh.

## 7. Những cách làm bị cấm

- Không dùng SVG, Canvas, CSS, polygon, hình học lập trình hoặc procedural generator để giả làm AI artwork.
- Không dùng ảnh ghép, sprite sheet, crop infographic, ảnh stock, placeholder hoặc bản sao đổi màu.
- Không khai báo AI-generated nếu ảnh không thực sự được tạo bằng AI.
- Không dùng công cụ/model trả phí nếu chưa có chấp thuận rõ ràng.

## 8. Manifest và kiểm định tự động

Manifest phải ghi trung thực cho từng ảnh: pack ID, glyph, đường dẫn, kích thước, định dạng, byte size, SHA-256, `generatedByAI: true`, `generatedFromGeometry: false`.

Validator phải kiểm tra:
- Đủ chính xác 290 đường dẫn, không thiếu/thừa.
- PNG signature và cấu trúc file hợp lệ.
- 1024×1024, RGBA, alpha thực sự có vùng trong suốt.
- Không trùng SHA-256.
- Byte size và SHA-256 khớp manifest.
- Không có file giả, file rỗng hoặc placeholder.

Validator chỉ kiểm tra tài sản và manifest; không tự vẽ, tạo hoặc raster hóa artwork.

## 9. Kiểm định trực quan

- Mở và kiểm tra riêng từng ảnh trong đủ 290 ảnh; bảng tổng hợp chỉ dùng để đối chiếu, không thay thế kiểm tra từng file.
- Kiểm tra ở 20–24 px, 42 px, 64 px và 128 px.
- Kiểm tra trên nền sáng và tối; Desktop, Tablet và Mobile.
- Xác minh hình tượng: home có mái nhà/cửa; ticket nhận diện rõ vé; bus là xe khách; chart là biểu đồ; settings là bánh răng.
- Xác minh sự đồng nhất trong từng bộ và sự khác biệt thực sự giữa 10 phong cách.

## 10. Kiểm thử, tích hợp và quyền hạn

Sau khi đủ ảnh:
- Chạy icon validator, typecheck, unit tests, Tenant build và Super Admin build.
- Sửa các lỗi phát hiện được theo nhóm trong một lượt, chạy lại toàn bộ kiểm tra liên quan.
- Commit ảnh, manifest và mã nguồn lên nhánh PR #729.
- Báo cáo số lượng 290/290, danh sách tài sản, manifest, commit SHA, kết quả CI/test/build và bằng chứng visual QA.

**Không merge, không deploy Production.** Chỉ thực hiện trong PR #729. Không tự ý phát sinh chi phí.

## 11. Trạng thái nghiệm thu

Chỉ đánh dấu hoàn thành khi có đủ 290 PNG AI độc lập, manifest trung thực, validator PASS, Tenant và Super Admin build PASS, CI PASS và visual QA đủ 290 ảnh.

**CHƯA NGHIỆM THU nếu thiếu bất kỳ điều kiện nào ở trên.**
