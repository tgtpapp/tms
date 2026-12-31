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

## Independent PNG artwork generation — 2026-12-31

- Added a dependency-free Node generator at `web/scripts/generate-ai-icon-pngs.mjs`.
- It independently rasterizes five approved core silhouettes (home, ticket with center star, front-facing passenger bus, rising chart, and center-aperture gear) into each of the ten approved material styles.
- Output: `web/public/assets/ai-icon-packs/<pack>/<glyph>.png`; 50 separate 1024×1024 RGBA PNG files, no sprite sheet or composite-board crop.
- Tenant and Super Admin build scripts run the generator before Vite; `check-icons.mjs` now blocks the build if any PNG is missing or has the wrong PNG signature, dimensions, or RGBA color type.
- `PreviewIcon` uses the independent PNG files for the five core glyphs. The remaining semantic glyph catalog continues to use its dedicated vector material renderer; it is not being represented as completed PNG artwork.
- Local generator output was verified: 50 files, 1024×1024, RGBA, non-empty alpha bounds, transparent canvas corner, and 50 unique file hashes.
- Production acceptance remains blocked pending full CI/typecheck/unit/build validation and visual QA at 24–128px on light/dark surfaces and desktop/tablet/mobile. No merge or deployment is authorized by this checkpoint.


### Raster validation refinement — 2026-12-31

- Increased the core silhouette edge weight to preserve definition at 24px.
- The PNG checker now inflates each generated RGBA file and verifies filter rows, non-empty visible alpha, and transparent top-left and bottom-right canvas pixels; it does not rely only on PNG metadata.
- Re-ran the exact generator algorithm locally after this refinement: 50/50 files passed the 1024×1024 RGBA and alpha-transparency checks.
