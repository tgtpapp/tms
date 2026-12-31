# AI icon artwork — tiêu chí nghiệm thu chính thức

## Phạm vi

- Chính xác **10 phong cách × 5 biểu tượng cốt lõi = 50 PNG độc lập**.
- Năm biểu tượng theo đúng thứ tự ảnh tham chiếu: `home` (Trang chủ), `ticket` (Vé), `bus` (Xe khách), `chart` (Thống kê), `settings` (Cài đặt).
- `camera` không thuộc bộ 5 biểu tượng cốt lõi và không được xuất hiện trong manifest 50 ảnh.
- Tên và thứ tự phong cách được giữ nguyên theo ảnh “10 Bộ Icon AI Đẹp Nhất Thế Giới”.

## 10 phong cách theo đúng thứ tự ảnh tham chiếu

1. **AI Outline** (`ai-outline`) — Tinh tế, tối giản, hiện đại.
2. **AI Solid** (`ai-solid`) — Mạnh mẽ, rõ nét.
3. **AI 3D Realistic** (`ai-3d-realistic`) — Sống động, chân thực.
4. **AI Glassy Pastel** (`ai-glassy-pastel`) — Dịu mắt, sang trọng.
5. **AI Chrome 3D** (`ai-chrome-3d`) — Đẳng cấp, kim loại bóng.
6. **AI Holographic** (`ai-holographic`) — Công nghệ, tương lai.
7. **AI Liquid Glass** (`ai-liquid-glass`) — Trong suốt, uyển chuyển.
8. **AI Sculpted Ceramic** (`ai-sculpted-ceramic`) — Tinh xảo, nghệ thuật.
9. **AI Iridescent Titanium** (`ai-iridescent-titanium`) — Độc đáo, đổi màu.
10. **AI Soft Clay 3D** (`ai-soft-clay-3d`) — Thân thiện, dễ thương.

## Quy chuẩn đầu ra

- Mỗi cặp phong cách/biểu tượng có một artwork AI độc lập; tổng cộng 50 file.
- PNG 1024×1024, RGBA 8-bit, alpha trong suốt thực.
- Không dùng ảnh ghép, sprite sheet, crop infographic, bản sao đổi màu, SVG/hình học lập trình hoặc generator procedural để giả AI artwork.
- Mỗi ảnh có nội dung riêng đúng biểu tượng và chất liệu phong cách, khử răng cưa alpha, không chạm mép canvas.
- Manifest ghi đường dẫn, byte size, SHA-256, kích thước và loại màu từng file.

## Đường dẫn và công cụ

- Artwork: `web/public/assets/ai-icon-packs/<pack-id>/<glyph>.png`
- Manifest: `web/public/assets/ai-icon-packs/manifest.json`
- Generator: `web/scripts/generate-ai-icon-pngs.mjs` — chỉ kiểm tra và lập manifest từ PNG AI đã có; tuyệt đối không tạo/vẽ/raster hóa artwork.
- Validator: `web/scripts/check-icons.mjs`.

Generator phải dừng và liệt kê đầy đủ file thiếu nếu chưa có 50 PNG thật. Không tự tạo ảnh thay thế.

## Kiểm định tự động

CI xác minh chính xác 50 đường dẫn; PNG signature/chunk/CRC/IDAT/IEND hợp lệ; 1024×1024 RGBA; alpha trong suốt và bán phần; không chạm mép; không trùng SHA-256; byte size và SHA-256 khớp manifest; không có PNG thừa. Cả Tenant và Super Admin build phải PASS.

## Kiểm định trực quan

- Xem riêng đủ 50 ảnh, không chỉ xem bảng tổng hợp.
- Đánh giá ở 20–24 px, 42 px, 64 px và 128 px trên nền sáng/tối.
- Xác minh home có mái nhà/cửa; ticket có hình vé và rãnh; bus là xe khách chính diện có kính; chart là biểu đồ tăng trưởng; settings là bánh răng có lỗ tâm.
- Xác minh chất liệu của 10 phong cách khác biệt thực sự.
- CI xanh không thay thế visual QA.

## Trạng thái

**CHƯA NGHIỆM THU.** Không merge hoặc deploy cho đến khi có đủ 50 AI artwork độc lập, validator PASS, cả hai app build PASS và visual QA được duyệt.
