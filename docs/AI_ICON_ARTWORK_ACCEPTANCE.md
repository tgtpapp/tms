# AI icon artwork — tiêu chí nghiệm thu chính thức

## Phạm vi được chốt

- Đúng **10 phong cách × 5 icon cốt lõi = 50 ảnh PNG độc lập**.
- Năm glyph cố định theo ảnh mẫu: `chart` (Dashboard), `bus` (xe khách), `ticket` (vé), `camera` (camera), `settings` (bánh răng).
- Mỗi file là artwork riêng được raster hóa từ hình học glyph và chất liệu của pack tương ứng.
- **Cấm** cắt ảnh từ bảng tổng hợp/sprite sheet, ghép 5 icon thành một ảnh, dùng ảnh crop, hoặc dùng một ảnh làm fallback cho nhiều glyph.
- Không tự đổi thứ tự/ID 10 pack, không tự đổi pack mặc định `material-rounded`, không tự áp dụng pack vào tài khoản.

## 10 phong cách bắt buộc

1. `ai-outline`: nét viền rõ, ruột rỗng và nền alpha thật.
2. `ai-solid`: khối xanh đặc, silhouette nhận diện tốt ở 20–24 px.
3. `ai-3d-realistic`: khối nổi, thành cạnh, sáng/tối và phản sáng.
4. `ai-glassy-pastel`: kính pastel trong, highlight và viền sáng; không được thành màu opaque phẳng.
5. `ai-chrome-3d`: chrome kim loại với dải phản chiếu rõ, không chỉ tô xám.
6. `ai-holographic`: phổ màu lăng kính đổi sắc.
7. `ai-liquid-glass`: kính xanh trong, phản sáng dạng chất lỏng.
8. `ai-sculpted-ceramic`: gốm ngà/kem, khối điêu khắc và men sáng.
9. `ai-iridescent-titanium`: titan đổi sắc và phản quang.
10. `ai-soft-clay-3d`: đất sét mềm, khối bo tròn và bóng đổ dịu.

## Quy chuẩn file

- Mỗi file: PNG độc lập, 1024×1024, RGBA 8-bit.
- Nền ngoài artwork phải trong suốt thực (alpha = 0), không phải nền trắng/ô caro giả.
- Artwork phải có pixel nhìn thấy, vùng alpha trong suốt, cạnh khử răng cưa bằng alpha bán phần; không chạm mép canvas.
- Mỗi glyph trong mỗi pack phải có file riêng; không chấp nhận file rỗng, file hỏng, ảnh trùng byte hoặc ảnh sai pack/glyph.
- Manifest phải liệt kê chính xác 50 asset, pack, glyph, đường dẫn, byte size, kích thước, color type và SHA-256.
- Không được có PNG thừa ngoài 50 đường dẫn trong manifest.

## Đường dẫn và thực thi

- Generator: `web/scripts/generate-ai-icon-pngs.mjs`.
- Output: `web/public/assets/ai-icon-packs/<pack>/<glyph>.png`.
- Manifest: `web/public/assets/ai-icon-packs/manifest.json`.
- Validator: `web/scripts/check-icons.mjs`.
- Cả Tenant và Super Admin phải chạy generator + validator trước Vite build khi thay đổi thuộc phạm vi icon artwork.
- Preview và icon trong ứng dụng phải dùng cùng PNG master cho năm glyph cốt lõi.

## Cổng nghiệm thu tự động

CI phải kiểm tra:
1. Đủ chính xác 10 pack × 5 glyph = 50 PNG và manifest hợp lệ.
2. PNG signature, chunk bounds, CRC, IDAT/IEND và dữ liệu giải nén.
3. Kích thước 1024×1024, RGBA, alpha thật, có vùng trong suốt và alpha bán phần khử răng cưa.
4. Artwork không chạm mép canvas; mỗi ảnh có pixel nhìn thấy.
5. SHA-256 khớp manifest, byte size khớp, không trùng file, không thiếu/thừa đường dẫn.
6. Hai app build thành công; không chạy ma trận kiểm thử module nghiệp vụ không liên quan chỉ vì icon thay đổi.

## Visual QA bắt buộc trước nghiệm thu cuối

- Kiểm tra đủ 50 ảnh riêng lẻ, không chỉ xem một bảng tổng hợp.
- Xem ở 20–24 px, 42 px, 64 px và 128 px trên nền sáng và tối.
- Xem riêng từng pack để kiểm tra chất liệu có khác biệt thực, không chỉ thay màu.
- Kiểm tra đúng nhận diện theo ảnh mẫu: Dashboard dạng màn hình/bảng điều khiển; xe khách có thân xe và cửa kính dễ nhận biết; vé có hình vé; camera có thân và ống kính; cài đặt là bánh răng có lỗ tâm.
- Kiểm tra Desktop, Tablet và Mobile.
- CI xanh không thay thế visual QA. Không được đánh dấu PASS khi chưa có bằng chứng kiểm tra ảnh thực tế.

## Trạng thái nghiệm thu

**CHƯA NGHIỆM THU.** Generator đã được bổ sung raster supersampling 2× và validator đang được tăng cường để bắt buộc alpha bán phần, nền trong suốt, CRC, manifest và tính duy nhất. Những thay đổi này chỉ là cập nhật pipeline; không tự chứng minh 50 artwork đạt chất lượng thị giác.

Còn phải chờ CI chạy trên commit mới nhất, xác nhận cả Tenant và Super Admin build, sau đó kiểm tra trực quan đủ 50 PNG ở các kích thước/nền/thiết bị nêu trên. Không merge và không triển khai Production trước khi hoàn tất các cổng này.

## Phạm vi ngoài bộ 50 artwork

Các glyph nghiệp vụ khác ngoài năm glyph cốt lõi không được tính vào bộ nghiệm thu 50 PNG này. Nếu còn renderer SVG hoặc fallback vector cho các glyph khác, không được tuyên bố rằng toàn bộ hệ icon của sản phẩm đã chuyển hoàn toàn sang PNG.
