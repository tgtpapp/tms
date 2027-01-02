# AI icon artwork — tiêu chí nghiệm thu và bàn giao thực thi

## 1. Mục tiêu bắt buộc

**Đợt triển khai 1: hoàn thiện đúng 58 icon AI độc lập**, gồm Pack 01 `ai-3d-realistic` và Pack 02 `ai-glassy-pastel`, mỗi bộ đủ 29 biểu tượng sidebar. Tám bộ còn lại thuộc giai đoạn sau, không chặn nghiệm thu đợt 1.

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

**Phạm vi bổ sung theo lệnh chủ dự án ngày 02/01/2027:** gồm ba phong cách đầu tiên: `ai-3d-realistic`, `ai-glassy-pastel` và `ai-holographic` (Neon phát sáng). Các pack 04–10 vẫn thuộc giai đoạn sau.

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

### 5.1C. NGOẠI LỆ ĐƯỢC CHỦ DỰ ÁN CHO PHÉP — SIGNATURE

Chủ dự án đã xác nhận glyph `signature` đại diện cho chức năng ký xác nhận chứng từ/biên bản và cho phép tự thiết kế Pack 03 `ai-holographic/signature` không cần ảnh tham chiếu Pack 01. Đây là ngoại lệ chỉ áp dụng cho đúng glyph này, không mở rộng sang glyph khác. Chủ dự án đã cho phép tạo lại riêng glyph này sau lần FAIL kỹ thuật. Khi tạo, hình tượng chính phải là **nét ký xác nhận** rõ ràng; bút ký chỉ là chi tiết hỗ trợ, không được lấn át nét ký. Vẫn bắt buộc một icon duy nhất, đúng phong cách Pack 03 và đáp ứng toàn bộ quy chuẩn đầu ra/cổng kiểm tra còn lại.

### 5.1B. SIDEBAR TMS LÀ NGUỒN SỰ THẬT VỀ TÊN VÀ CHỨC NĂNG; MÀU SẮC THEO PACK ĐƯỢC CHỌN TRONG APP

Ảnh sidebar TMS do chủ dự án cung cấp ngày 01/01/2027 là nguồn tham chiếu chính thức để xác định **tên hiển thị, chức năng và hình tượng nhận diện** của icon trong ứng dụng.

1. **Tên và chức năng:** đối chiếu glyph với tên mục menu/nút thực tế trong sidebar. Icon phải truyền đạt đúng chức năng đó, không dịch tên glyph sang một vật thể bất kỳ.
2. **Độ gọn:** artwork phải có silhouette đơn giản, rõ ràng, ít chi tiết, nhận diện tốt ở kích thước 20–24 px. Không đưa chữ, tên menu hoặc nhãn vào ảnh.
3. **Màu sắc và vật liệu:** tuyệt đối **không khóa màu theo ảnh sidebar**. Màu sắc, ánh sáng, chất liệu, hiệu ứng và cách phối màu phải tuân theo **pack icon mà người dùng đang chọn trong app**, đúng mô tả phong cách tại Mục 3. Ví dụ Pack 03 dùng neon phát sáng; Pack 04 dùng chuyển sắc đa màu; Pack 05 dùng tối giản. Không áp màu xanh dương/xanh tím của icon sidebar lên mọi pack.
4. **Giữ nguyên ý nghĩa qua các pack:** khi thay pack trong app, cùng một glyph phải giữ tên, chức năng, silhouette cốt lõi và khả năng nhận diện; chỉ ngôn ngữ màu sắc/chất liệu/ánh sáng thay đổi theo pack.
5. **Không tự gán bừa:** nếu không xác định được chức năng tương ứng từ sidebar hoặc mô tả module TMS, dừng và hỏi chủ dự án trước khi tạo.
6. **Không dùng ảnh chụp toàn màn hình làm ảnh tham chiếu trực tiếp cho ImageGen** nếu có nguy cơ tạo lại giao diện hoặc nhiều icon. Ảnh sidebar dùng để tra cứu tên/chức năng và silhouette; mỗi lượt tạo vẫn chỉ có đúng một icon độc lập.

Ảnh sidebar thể hiện các nhóm menu: Thường dùng, Điều hành & bán vé, Xe – nhiên liệu & chi phí, Quản lý & hợp đồng, Văn bản & hồ sơ, Tài khoản & hệ thống; gồm các mục như Quét QR, Tài khoản của tôi, AI Command Center, Sửa chữa, Tổng quan, Điều hành, Vị trí xe, Việc của tôi, Bán vé, Hợp đồng, Giám sát ATGT, Nhiên liệu, Km xe, Báo cáo, Xe, Tuyến, Lái xe & nhân viên, Chi nhánh & phòng vé, Văn bản, Lưu trữ hồ sơ, Scan tài liệu, Người dùng, Vai trò, Cấu hình, Nhật ký, Báo sự cố và Giải trí.

### 5.1A. BẮT BUỘC đọc lại MD và khóa glyph trước MỖI lần tạo

**Không được gọi công cụ tạo ảnh nếu chưa hoàn thành đầy đủ bước tiền kiểm này ngay trong lượt làm việc hiện tại. Không được dựa vào trí nhớ, tóm tắt hội thoại hoặc prompt của lượt trước.**

1. Mở và đọc lại **toàn bộ file MD phiên bản mới nhất trên đúng nhánh PR #729** trước mỗi lần gọi tạo ảnh; không chỉ đọc riêng đoạn prompt. Nếu không đọc được file hoặc không xác nhận được phiên bản mới nhất, dừng và báo người dùng.
2. Đọc lại Mục 2, Mục 3, Mục 4, toàn bộ Mục 5 và Mục 6. Kiểm tra cả quy tắc, phong cách, sổ lượt tạo và các glyph đã FAIL/đã được nghiệm thu để tránh lặp hoặc nhảy thứ tự.
3. Xác định glyph kế tiếp bằng **danh sách Mục 2 và trạng thái thực tế trong Mục 6**. Ghi rõ trước khi tạo: `PACK_ID`, số thứ tự pack, `GLYPH`, số thứ tự glyph, tên hình tượng tiếng Việt và mô tả hình dạng cốt lõi phải xuất hiện. Không suy đoán glyph kế tiếp từ lời nhắn ngắn hoặc từ hình ảnh của lượt trước.
4. Đối chiếu hai chiều: (a) tên glyph trong yêu cầu tạo ảnh phải trùng chính xác với glyph kế tiếp trong Mục 2; (b) mô tả hình tượng trong prompt phải biểu đạt đúng glyph đó. Ví dụ: `ticket` phải là một vé có hình dáng nhận diện rõ; `steering` phải là vô lăng; `users` mới là nhóm người. Không dùng biểu tượng phụ làm chủ thể thay thế.
5. Viết prompt chỉ cho đúng glyph đã khóa. Prompt phải nêu rõ chủ thể chính, silhouette, góc nhìn và các bộ phận bắt buộc; cấm thêm chủ thể hoặc biểu tượng không cần thiết có thể khiến ảnh bị hiểu thành glyph khác. Không tự ý đổi glyph để làm prompt dễ hơn.
6. Trước khi gọi công cụ, tự kiểm tra lần cuối bằng câu xác nhận nội bộ: **“STYLE đúng? GLYPH đúng thứ tự? Chủ thể mô tả đúng nghĩa glyph? Chỉ một icon?”** Nếu bất kỳ câu trả lời nào là “không” hoặc chưa chắc chắn, không tạo ảnh.
7. Sau khi tạo, kiểm tra trực quan ngay: gọi đúng tên glyph có thể nhận diện ngay từ hình chính không? Có đúng một chủ thể/icon không? Có bị thêm hình tượng khác làm sai nghĩa không? Nếu sai glyph, đánh dấu FAIL, khóa kết quả và dừng; không chuyển sang glyph sau.
8. Cập nhật Mục 6 ngay sau mỗi lượt, bao gồm cả lượt FAIL, lượt được người dùng cho phép tạo lại và lượt đã được nghiệm thu. Không được xóa lịch sử lượt tạo hoặc ghi PASS chỉ vì người dùng muốn tiếp tục; trạng thái nghiệm thu của người dùng và trạng thái đạt chuẩn kỹ thuật phải ghi riêng, trung thực.
9. Nếu người dùng yêu cầu “tiếp”, chỉ được hiểu là chuyển sang glyph kế tiếp **sau khi glyph hiện tại đã được nghiệm thu và tiền kiểm Mục 5.1A đã hoàn tất**. Nếu glyph trước FAIL, phải dừng và xin phép tạo lại đúng glyph đó theo Mục 5.2; không tự nhảy qua.

**Vi phạm bất kỳ bước tiền kiểm nào thì không được gọi tạo ảnh. Ưu tiên tuyệt đối độ chính xác glyph hơn tốc độ tạo.**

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

### Quy tắc bắt buộc cho mỗi lượt tạo

- **Một lần gọi công cụ = đúng một icon = đúng một glyph = đúng một pack.**
- Không yêu cầu hoặc chấp nhận nhiều icon, nhiều glyph, lưới, collage, sprite sheet hay nhiều biến thể trong cùng một lần gọi.
- Ghi nhận kết quả ngay vào sổ trước khi chuyển sang lượt tiếp theo.
- Nếu kết quả sai glyph, có nhiều icon, nền không đạt hoặc không đáp ứng tiêu chí, đánh dấu FAIL và dừng tại glyph đó; không tự gọi tạo lại.

## 6. Sổ theo dõi lượt tạo đã sử dụng — KHÔNG TẠO LẠI

Sổ này là nguồn kiểm soát chống tạo trùng. Một glyph đã xuất hiện trong kết quả tạo ảnh thì được xem là **đã tiêu lượt tạo**, kể cả ảnh ghép không đạt chuẩn file độc lập. Không được tạo lại glyph đó, trừ khi người dùng cho phép rõ ràng đúng glyph.

**Phạm vi hiện tại theo lệnh bổ sung ngày 02/01/2027:** Pack 01, Pack 02 và Pack 03 (`ai-holographic`). Pack 03 dùng 12 ảnh PNG gốc đã có trên `main`; không tạo ảnh mới hoặc tự bù glyph còn thiếu. Pack 01–02 giữ nguyên hiện trạng. Các pack 04–10 chưa thuộc phạm vi.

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

**Quyết định phạm vi đợt 1 theo lệnh mới nhất:** chỉ bàn giao Pack 01 (`ai-3d-realistic`) và Pack 02 (`ai-glassy-pastel`), tổng cộng **58 PNG độc lập**. Tám pack còn lại không thuộc đợt này và không được đưa vào manifest hoặc validator đợt 1. Việc chủ dự án xác nhận đã có 58 icon không thay thế kiểm kê file thực tế: trước khi lập manifest phải xác minh từng file, glyph, pack, kích thước, alpha và SHA-256. Không crop ảnh ghép để bù thiếu.

## 7. Những cách làm bị cấm

- Không dùng SVG, Canvas, CSS, polygon, hình học lập trình hoặc procedural generator để giả làm AI artwork.
- Không dùng ảnh ghép, sprite sheet, crop infographic, ảnh stock, placeholder hoặc bản sao đổi màu.
- Không khai báo AI-generated nếu ảnh không thực sự được tạo bằng AI.
- Không dùng công cụ/model trả phí nếu chưa có chấp thuận rõ ràng.

## 8. Manifest và kiểm định tự động

Manifest phải ghi trung thực cho từng ảnh: pack ID, glyph, đường dẫn, kích thước, định dạng, byte size, SHA-256, `generatedByAI: true`, `generatedFromGeometry: false`.

Validator phải kiểm tra:
- Đủ chính xác 58 đường dẫn thuộc Pack 01 và Pack 02, không thiếu/thừa.
- PNG signature và cấu trúc file hợp lệ.
- 1024×1024, RGBA, alpha thực sự có vùng trong suốt.
- Không trùng SHA-256.
- Byte size và SHA-256 khớp manifest.
- Không có file giả, file rỗng hoặc placeholder.

Validator chỉ kiểm tra tài sản và manifest; không tự vẽ, tạo hoặc raster hóa artwork.

## 9. Kiểm định trực quan

- Mở và kiểm tra riêng từng ảnh trong đủ 58 ảnh; bảng tổng hợp chỉ dùng để đối chiếu, không thay thế kiểm tra từng file.
- Kiểm tra ở 20–24 px, 42 px, 64 px và 128 px.
- Kiểm tra trên nền sáng và tối; Desktop, Tablet và Mobile.
- Xác minh hình tượng: home có mái nhà/cửa; ticket nhận diện rõ vé; bus là xe khách; chart là biểu đồ; settings là bánh răng.
- Xác minh sự đồng nhất trong từng bộ và sự khác biệt thực sự giữa 10 phong cách.

## 10. Kiểm thử, tích hợp và quyền hạn

**Thứ tự ưu tiên theo chỉ đạo mới nhất của Chủ đầu tư:** tập trung hoàn thiện đủ 58 artwork độc lập của Pack 01 và Pack 02 trước. Tạm gác việc lấy/copy các ảnh hiện có để đưa vào giao diện ứng dụng; không coi việc tích hợp một phần ảnh hiện có là hoàn thành bộ icon. Không dùng ảnh thiếu chuẩn để lấp chỗ trống. Chỉ chuyển sang bước tích hợp/hiển thị trong app sau khi cả 58 file đã có thật và vượt qua kiểm định tài sản, manifest và QA trực quan.

Sau khi đủ 58 ảnh của Pack 01 và Pack 02:
- Chạy icon validator, typecheck, unit tests, Tenant build và Super Admin build.
- Sửa các lỗi phát hiện được theo nhóm trong một lượt, chạy lại toàn bộ kiểm tra liên quan.
- Commit ảnh, manifest và mã nguồn lên nhánh PR #729.
- Báo cáo số lượng 58/58, danh sách tài sản, manifest, commit SHA, kết quả CI/test/build và bằng chứng visual QA.

**Không merge, không deploy Production.** Chỉ thực hiện trong PR #729. Không tự ý phát sinh chi phí.

## 11. Trạng thái nghiệm thu

Chỉ đánh dấu hoàn thành đợt 1 khi có đủ 58 PNG độc lập thuộc Pack 01 và Pack 02, manifest trung thực, validator PASS, Tenant build PASS, CI PASS và visual QA đủ 58 ảnh. Super Admin chỉ chạy kiểm tra riêng nếu mã nguồn thực sự bị ảnh hưởng; không kéo Super Admin vào chỉ vì tài sản Tenant.

**CHƯA NGHIỆM THU đợt 1 nếu thiếu bất kỳ điều kiện nào ở trên.**


---

## 12. CHỈ ĐẠO MỚI NHẤT CỦA CHỦ DỰ ÁN — NHẬN ẢNH ĐÃ TẢI LÊN, PHÂN LOẠI VÀ ĐƯA VÀO 2 BỘ ICON

Mục này **ghi đè các yêu cầu trái ngược ở các mục 5, 5.1A, 5.2, 5.4, 8, 9, 10 và 11** đối với công việc nhập ảnh hiện có trong PR #729.

### Phạm vi thực hiện
1. Chỉ làm đúng 2 bộ:
   - `ai-3d-realistic`
   - `ai-glassy-pastel`
2. Nguồn ảnh là **các file ảnh gốc mà Chủ dự án tải trực tiếp lên GitHub** trong nhánh PR #729. Không tạo ảnh mới, không yêu cầu ImageGen, không dùng ảnh trong thư viện khác để tự thay thế.
3. Lấy file ảnh đã tải lên, phân loại theo phong cách nhìn thấy và đưa nguyên file vào thư mục bộ tương ứng:
   - `web/public/assets/ai-icon-packs/ai-3d-realistic/`
   - `web/public/assets/ai-icon-packs/ai-glassy-pastel/`
4. Giữ nguyên ảnh gốc và tên file có thể nhận diện; nếu cần đặt tên theo glyph thì chỉ đổi tên file, không chỉnh sửa nội dung ảnh.
5. Nếu có ảnh trùng lặp, chỉ giữ một bản và bỏ bản trùng. Không xóa các ảnh khác nhau chỉ vì cùng chủ đề/glyph.
6. Không crop, không tách ảnh ghép, không vẽ lại, không tạo ảnh thay thế, không nén/chuyển định dạng hoặc chỉnh sửa ảnh.
7. Không ép số lượng 29 ảnh/bộ trong lúc phân loại. Đưa vào tất cả ảnh gốc phù hợp đang có; thiếu ảnh thì để thiếu và báo đúng số lượng thực tế, không tự bịa hoặc tạo bù.
8. Nếu không tìm thấy file ảnh người dùng tải lên trong nhánh PR, không được lấy ảnh khác thay thế hoặc nói đã nhập. Báo rõ thư mục/nhánh GitHub hiện chưa có file ảnh để tiếp tục.

### Bỏ các bước kiểm tra kỹ thuật ảnh
- Không chạy validator ảnh, không kiểm tra kích thước, độ phân giải, RGBA/alpha, CRC, SHA-256, byte size, metadata hoặc provenance để quyết định có nhận ảnh hay không.
- Không yêu cầu visual QA nhiều kích thước, nền sáng/tối, desktop/tablet/mobile.
- Không dùng kết quả kiểm tra kỹ thuật làm lý do chặn việc phân loại và đưa ảnh gốc vào hai bộ.
- Chỉ kiểm tra ở mức thao tác quản lý file: xác định file ảnh, phân loại pack, nhận diện bản trùng rõ ràng và bảo đảm file được đặt trong đúng thư mục.
- Không cần cập nhật manifest kỹ thuật/hash. Nếu ứng dụng cần danh sách file để hiển thị, chỉ cập nhật danh sách đường dẫn/tên file tối thiểu; không khai báo thông số kỹ thuật chưa được kiểm tra.

### Thứ tự thực hiện
1. Liệt kê file ảnh người dùng đã tải lên GitHub trong nhánh PR #729.
2. Bỏ bản trùng rõ ràng.
3. Phân loại ảnh theo 2 phong cách và đưa nguyên file vào đúng thư mục pack.
4. Cập nhật phần tham chiếu đường dẫn tối thiểu để app nhận diện hai bộ icon.
5. Commit lên đúng nhánh PR #729 và gửi đường dẫn GitHub để Chủ dự án xem.

**Ưu tiên:** thực hiện phân loại và nhập ảnh ngay; không biến công việc này thành dự án kiểm định kỹ thuật artwork. Không merge hoặc deploy khi chưa có chỉ đạo riêng.
