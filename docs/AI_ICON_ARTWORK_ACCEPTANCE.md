# AI icon artwork — tiêu chí nghiệm thu

## Ảnh chuẩn nhà đầu tư đã xác minh
- `10 Phong Cách Icon AI Cho TMS.png`: bảng tổng thể 10 bộ, đúng thứ tự 01–10.
- `Bộ biểu tượng giao thông đa phong cách.png`: bảng artwork riêng của 5 glyph, nền trong suốt; 5 cột là Trang chủ, Vé, Xe, Báo cáo, Cài đặt.
- Đã đối chiếu trực tiếp ảnh gốc: Vé phải có ngôi sao ở giữa; Xe là xe khách nhìn chính diện; Báo cáo có mũi tên tăng trưởng; Trang chủ có cửa và cửa sổ; Cài đặt là bánh răng có lỗ tâm.

## Phạm vi
- Giữ nguyên 10 ID và thứ tự bộ icon AI đã chốt; không tự đổi bộ mặc định `material-rounded`.
- Không tự chọn hoặc áp dụng pack vào tài khoản người dùng.
- Bộ đang xem trước phải dùng cùng renderer với icon trong ứng dụng.

## Các sửa đổi bắt buộc
- Mỗi chất liệu phải đi qua nhánh render chuyên biệt; không dùng một hiệu ứng chung cho tất cả pack.
- `ai-glassy-pastel` phải dùng material mode `glass`, không phải pastel opaque.
- `ai-3d-realistic` phải đi qua material mode riêng, không dùng gradient mặc định.
- Màn hình cài đặt phải cho phép rà soát toàn bộ glyph mà renderer hỗ trợ, không chỉ 5 icon minh họa.

## Kiểm tra
- Chạy `npm run check` trong thư mục `web`.
- Xác minh 10 pack, toàn bộ glyph mapping, không có icon app-wide rơi về font icon ngoài chủ đích.
- Kiểm tra trực quan ở desktop, tablet và mobile; kiểm tra kích thước lớn/nhỏ, tương phản nền và tính dễ nhận diện.
- Đối chiếu trực tiếp với ảnh tham chiếu gốc của nhà đầu tư. CI xanh không thay thế visual QA.
- Không merge hoặc triển khai production nếu chưa qua CI và đối chiếu trực quan.

## Visual acceptance theo từng pack
1. AI Outline: nét xanh sạch, không đổ khối.
2. AI Solid: silhouette xanh đặc, dễ nhận diện ở 20–24 px.
3. AI 3D Realistic: vật liệu bóng, khối sâu, phản sáng và chi tiết xe/nhà/vé rõ.
4. AI Glassy Pastel: kính trong, pastel, viền khúc xạ xanh/tím.
5. AI Chrome 3D: kim loại chrome phản chiếu, không chỉ gradient xám.
6. AI Holographic: dải phổ màu đổi sắc, ánh sáng lăng kính.
7. AI Liquid Glass: thân kính xanh trong, highlight dạng chất lỏng.
8. AI Sculpted Ceramic: gốm ngà/kem, men bóng và cạnh điêu khắc.
9. AI Iridescent Titanium: titan đổi màu theo góc, phản quang cầu vồng.
10. AI Soft Clay 3D: khối đất sét mềm, bo tròn, bóng đổ mềm.

## Giới hạn cần ghi nhận
50 tile artwork cốt lõi hiện lấy trực tiếp từ ảnh board nhà đầu tư đã tải lên và được hiển thị qua sprite crop ở runtime. Các icon nghiệp vụ phụ chưa có artwork riêng trong bộ ảnh tham chiếu nên vẫn dùng semantic silhouette với material renderer. Cần visual QA xác nhận tọa độ crop, viền nền tile và độ rõ ở kích thước nhỏ trước khi ký nghiệm thu.


Cập nhật vòng sửa này gắn 50 tile (10 pack × 5 glyph cốt lõi) từ ảnh board gốc vào `PreviewIcon`, được `AppIcon` sử dụng chung cho các semantic key tương ứng. Các glyph khác vẫn dùng SVG material simulation. Đây chưa phải chứng nhận artwork đạt 100%: cần visual QA trên desktop/tablet/mobile, xác nhận crop không lẫn nền/card bên cạnh và glyph nhận diện tốt ở 20–24 px.

## Đồng bộ nhánh
Nhánh nghiệm thu được đồng bộ trên commit main mới nhất trước khi chạy lại CI. Việc đồng bộ nhánh không thay thế kiểm tra trực quan artwork gốc và không tự động áp dụng bộ icon cho tài khoản.

## Điều kiện bắt buộc cho lần triển khai raster
- Không dùng URL ảnh bên ngoài. Mọi ảnh phải nằm trong repository và được Vite đóng gói cùng ứng dụng; không phụ thuộc CDN, GitHub Raw, Drive hoặc host ảnh khác.
- Không dùng SVG, icon font, Lucide, CSS-drawn glyph hoặc bộ icon thay thế trong renderer của 10 AI packs. Renderer cuối cùng chỉ đọc ảnh raster nội bộ (PNG/WebP) theo manifest pack/glyph.
- 50 artwork đang có trong investor board chỉ chứng minh được 10 × 5 glyph cốt lõi. Không được nhân bản, recolor hoặc giả lập chúng để tuyên bố đã có artwork gốc cho glyph nghiệp vụ khác.
- Mỗi glyph bổ sung phải có artwork được duyệt riêng cho đủ 10 phong cách, hoặc phải được đánh dấu chưa có artwork và không được nghiệm thu là hoàn chỉnh.
- Tách ảnh từ board phải kiểm tra alpha, bounding box, padding, không dính tiêu đề/viền/card kế bên; không chỉ crop theo tọa độ ước lượng rồi coi là chuẩn.
- Manifest phải kiểm tra file tồn tại, pack/glyph không trùng, không thiếu, kích thước/alpha hợp lệ; CI phải fail nếu có asset ngoài repo hoặc renderer SVG trong AI icon system.
- Chỉ xóa SVG renderer sau khi toàn bộ glyph đang được dùng trong app đã có raster artwork thay thế và kiểm thử không có icon bị mất.

## Trạng thái triển khai thực tế
- Đã xác định nhánh làm việc: `feat/icon-pack-raster-artwork`.
- Hiện trạng nguồn: 50 tile cốt lõi được crop từ `web/public/assets/ai-icon-artwork/investor-reference.png`; các glyph phụ vẫn được vẽ bằng SVG trong `IconPackArtwork.tsx`.
- Chưa có bộ ảnh raster độc lập đã duyệt cho toàn bộ glyph nghiệp vụ. Vì vậy chưa thể xóa SVG an toàn hoặc tuyên bố đạt 100% giống ảnh gốc.
- Không merge/deploy khi điều kiện trên chưa đạt.

## Chuẩn bị bộ nạp raster nội bộ
- `IconPackArtwork.tsx` có manifest `RASTER_ARTWORK` để map chính xác `pack → glyph → đường dẫn ảnh nội bộ`.
- Renderer ưu tiên ảnh raster trong manifest; đường dẫn chỉ được thêm sau khi file PNG/WebP đã được commit vào `web/public/assets/ai-icon-packs/<pack>/<glyph>.webp`.
- Manifest hiện để trống có chủ đích vì chưa có ảnh raster độc lập nào được nghiệm thu. Khi thêm ảnh ngày tiếp theo, chỉ thêm mapping sau khi kiểm tra file thực tế; không tạo URL ngoài, không dùng placeholder giả làm artwork.
- Khi manifest có dữ liệu, ảnh raster được hiển thị trực tiếp bằng `img`; các glyph chưa có ảnh vẫn giữ renderer tạm hiện tại và phải tiếp tục được đánh dấu chưa nghiệm thu.

## Chỉ đạo ưu tiên tối cao – hoàn thành đủ 10 bộ artwork AI

**Ưu tiên số 1 của hạng mục icon:** tập trung hoàn thành đủ 10 bộ icon AI đã thống nhất trước khi chuyển sang hạng mục công việc khác. Không coi việc chuẩn bị renderer, manifest, crop ảnh hoặc preview là hoàn thành thiết kế artwork.

- Mỗi bộ có 5 icon cốt lõi: Home, Ticket, Bus, Analytics và Settings; tổng cộng tối thiểu 50 ảnh artwork độc lập.
- Mỗi ảnh phải được thiết kế và dựng riêng từ đầu theo đúng phong cách của bộ tương ứng. Cấm crop, tách tile, trace hoặc lấy lại hình từ bảng tổng hợp/ảnh tham chiếu để làm file sản phẩm.
- Ảnh tham chiếu chỉ dùng để định hướng hình dáng và phong cách; không được dùng làm nguồn pixel cho artwork cuối.
- Mỗi file phải là một icon duy nhất, nền trong suốt thật, sắc nét, không chữ, không watermark và được tối ưu để nhận diện ở kích thước desktop/tablet/mobile.
- Preview board chỉ được ghép từ các file icon độc lập đã dựng; tuyệt đối không crop preview board ngược lại để tạo asset.
- Ưu tiên hoàn thiện artwork đủ 10 phong cách; không chuyển sang việc khác trong phạm vi dự án icon khi còn thiếu bộ, trừ blocker khách quan về công cụ/quyền truy cập. Nếu blocker xảy ra, tiếp tục các phần kỹ thuật độc lập nhưng không được đánh dấu bộ icon là hoàn thành.
- Trạng thái chỉ được ghi COMPLETE khi đủ 50 file độc lập đã được tạo, kiểm tra alpha/kích thước/chất lượng và lưu vào repository. Code/manifest trống hoặc ảnh cắt không được tính vào tiến độ artwork hoàn thành.
- Danh sách phong cách và thứ tự bắt buộc: AI Outline; AI Solid; AI 3D Realistic; AI Glassy Pastel; AI Chrome 3D; AI Holographic; AI Liquid Glass; AI Sculpted Ceramic; AI Iridescent Titanium; AI Soft Clay 3D.
