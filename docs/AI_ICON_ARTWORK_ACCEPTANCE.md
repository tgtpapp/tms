# AI icon artwork — tiêu chí nghiệm thu chính thức

## Phạm vi được chốt

- Đúng **10 phong cách × 5 icon cốt lõi = 50 ảnh PNG độc lập**.
- Năm glyph cố định theo ảnh mẫu: `home` (Trang chủ), `ticket` (vé), `bus` (xe khách), `chart` (Thống kê), `settings` (bánh răng).
- Mỗi file phải là artwork được tạo độc lập bằng AI; không được dựng lại bằng polygon, SVG, canvas, thuật toán tô màu hay hình học lập trình.
- **Cấm** cắt ảnh từ bảng tổng hợp/sprite sheet, ghép 5 icon thành một ảnh, dùng ảnh crop, hoặc dùng một ảnh làm fallback cho nhiều glyph.
- Không tự đổi thứ tự/ID 10 pack, không tự đổi pack mặc định `material-rounded`, không tự áp dụng pack vào tài khoản.

## 10 phong cách bắt buộc

1. `ai-3d-realistic` — **Modern 3D**: khối nổi, chiều sâu và phản sáng chân thực.
2. `ai-glassy-pastel` — **Glassmorphism**: kính mờ trong suốt, highlight mềm.
3. `ai-holographic` — **Neon Glow**: ánh neon phát sáng, tương phản mạnh.
4. `ai-liquid-glass` — **Gradient Color**: chuyển sắc nhiều lớp, liền mạch.
5. `ai-solid` — **Minimalist**: hình khối gọn, rõ ở kích thước nhỏ.
6. `ai-outline` — **Outline Style**: nét viền thanh, nền trong suốt.
7. `ai-soft-clay-3d` — **Soft 3D**: khối mềm, bo tròn và bóng dịu.
8. `ai-sculpted-ceramic` — **Dark Mode**: nền tối sâu, điểm sáng công nghệ.
9. `ai-chrome-3d` — **Luxury Gold**: kim loại vàng sang trọng, phản chiếu.
10. `ai-iridescent-titanium` — **Futuristic AI**: titan ánh sắc, cảm giác tương lai.

## Quy chuẩn file

- Mỗi file: PNG độc lập, 1024×1024, RGBA 8-bit.
- Nền ngoài artwork phải trong suốt thực (alpha = 0), không phải nền trắng/ô caro giả.
- Artwork phải có pixel nhìn thấy, vùng alpha trong suốt, cạnh khử răng cưa bằng alpha bán phần; không chạm mép canvas.
- Mỗi glyph trong mỗi pack phải có file riêng; không chấp nhận file rỗng, file hỏng, ảnh trùng byte hoặc ảnh sai pack/glyph.
- Manifest phải liệt kê chính xác 50 asset, pack, glyph, đường dẫn, byte size, kích thước, color type và SHA-256.
- Không được có PNG thừa ngoài 50 đường dẫn trong manifest.

## Đường dẫn và thực thi

- Không có generator hình học. PNG AI là asset nguồn được commit trực tiếp vào repository; `web/scripts/check-icons.mjs` chỉ kiểm định, tuyệt đối không tạo hoặc sửa ảnh.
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
- Kiểm tra đúng nhận diện theo ảnh mẫu: Trang chủ có mái/khối nhà nhận diện rõ; vé có hình vé; xe khách có thân xe và cửa kính; thống kê có biểu đồ; cài đặt là bánh răng có lỗ tâm.
- Kiểm tra Desktop, Tablet và Mobile.
- CI xanh không thay thế visual QA. Không được đánh dấu PASS khi chưa có bằng chứng kiểm tra ảnh thực tế.

## Trạng thái nghiệm thu

**CHƯA NGHIỆM THU.** Generator hình học bị loại bỏ. Chỉ chấp nhận 50 ảnh AI độc lập được commit thật; validator chỉ kiểm tra PNG, alpha, CRC, manifest, hash và tính duy nhất. Mã nguồn/pipeline không phải bằng chứng đã có artwork AI.

Còn phải chờ CI chạy trên commit mới nhất, xác nhận cả Tenant và Super Admin build, sau đó kiểm tra trực quan đủ 50 PNG ở các kích thước/nền/thiết bị nêu trên. Không merge và không triển khai Production trước khi hoàn tất các cổng này.

## Phạm vi ngoài bộ 50 artwork

Các glyph nghiệp vụ khác ngoài năm glyph cốt lõi không được tính vào bộ nghiệm thu 50 PNG này. Manifest phải khai báo `generatedByAI: true` và `generatedFromGeometry: false` cho từng asset. Nếu còn renderer SVG hoặc fallback vector cho các glyph khác, không được tuyên bố rằng toàn bộ hệ icon của sản phẩm đã chuyển hoàn toàn sang PNG.
