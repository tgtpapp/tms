# AI icon artwork — tiêu chí nghiệm thu

## Sản phẩm thực tế (không phải ảnh minh hoạ)

Bộ artwork nằm trong repo tại `web/public/assets/icon-pack-artwork/`:

- **50 ảnh gốc 1024×1024 PNG, RGBA, nền trong suốt** — `original/<bộ>/{home,ticket,bus,analytics,settings}.png`,
  đúng 10 thư mục × 5 tệp. Đây là các tệp bàn giao chính thức, mỗi tệp là một ảnh độc lập
  (không cắt từ ảnh sprite `investor-reference.png`).
- **640 tệp SVG gốc** — `svg/<bộ>/<glyph>.svg`, lưới 24×24, nền trong suốt; là nguồn vector để xuất raster.
- **3200 ảnh PNG** — `png/24|48|64|128|256/<bộ>/<glyph>.png`, xuất từ chính các SVG trên bằng resvg.
- **10 bảng kiểm định** — `contact-sheets/<bộ>.png` (8×8, cả 64 glyph của một bộ) và bảng 10 bộ × 5 glyph cốt lõi.
- **Trang rà soát** — `review/index.html`, mở trực tiếp bằng trình duyệt, có lọc theo bộ/glyph và xem ở mọi cỡ.
- **Manifest + báo cáo QA** — `manifest.json` (đường dẫn, dung lượng, sha256 của từng tệp), `qa-report.json`, `qa-report.md`.
- **Gói bàn giao** — `tms-icon-artwork-v1.zip` (SVG + PNG 64 px + bảng kiểm định + báo cáo + trang rà soát).

Mã nguồn sinh artwork: `web/icon-artwork/` (`lib/glyphs.mjs` = hình học 64 glyph, `lib/styles.mjs` = 10 chất liệu, `build.mjs` = pipeline + QA). Chạy `node build.mjs` trong thư mục đó để dựng lại toàn bộ (≈35 s).

## Ảnh chuẩn nhà đầu tư

- `10 Phong Cách Icon AI Cho TMS.png`: bảng tổng thể 10 bộ, đúng thứ tự 01–10.
- `Bộ biểu tượng giao thông đa phong cách.png`: bảng artwork riêng của 5 glyph, nền trong suốt; 5 cột là Trang chủ, Vé, Xe, Báo cáo, Cài đặt.
- Đã đối chiếu trực tiếp ảnh gốc: Vé có ngôi sao ở giữa; Xe là xe khách nhìn chính diện; Báo cáo có mũi tên tăng trưởng; Trang chủ có cửa và cửa sổ; Cài đặt là bánh răng có lỗ tâm.
- Ảnh gốc được giữ tại `web/public/assets/ai-icon-artwork/investor-reference.png` **chỉ để đối chiếu**. Runtime không còn cắt sprite từ ảnh này — mọi icon hiển thị đều trỏ về tệp SVG đã sinh.

## Phạm vi

- Giữ nguyên 10 ID và thứ tự bộ icon AI đã chốt; không tự đổi bộ mặc định `material-rounded`.
- Không tự chọn hoặc áp dụng pack vào tài khoản người dùng.
- Bản xem trước và icon trong ứng dụng dùng **cùng một tệp nguồn**: `PreviewIcon` render `<img>` trỏ trực tiếp
  tới tệp PNG riêng của từng icon — 5 icon chính dùng `original/<bộ>/<tên>.png` (1024 px),
  59 glyph còn lại dùng `png/128/<bộ>/<glyph>.png`. Không cắt sprite, không dựng SVG thay artwork.
- Màn hình cài đặt cho phép rà soát đủ 64 glyph của bộ đang chọn, không chỉ 5 icon minh hoạ.

## Mười bộ và cách dựng riêng

1. AI Outline — nét xanh một độ dày, không đổ khối, không bóng.
2. AI Solid — silhouette xanh đặc, sạch, đọc tốt ở 20–24 px.
3. AI 3D Realistic — khối đùn sâu, gradient bề mặt, bevel, vệt phản sáng.
4. AI Glassy Pastel — kính trong pastel, viền khúc xạ, highlight mềm.
5. AI Chrome 3D — kim loại bạc phản chiếu, dải sáng dọc, bevel kim loại.
6. AI Holographic — nền tối, dải phổ đổi màu, viền lăng kính.
7. AI Liquid Glass — thân kính xanh trong, highlight dạng giọt, viền sáng.
8. AI Sculpted Ceramic — gốm ngà, men bóng, cạnh điêu khắc.
9. AI Iridescent Titanium — gunmetal tối, phủ cầu vồng, vát kim loại.
10. AI Soft Clay 3D — đất sét cam, bo tròn mạnh, bóng đổ mềm.

## Kiểm tra tự động (`npm run check` trong `web`)

`scripts/check-icons.mjs` xác minh trên **tệp thật**, không chỉ trên mã nguồn:

- Manifest khai báo đủ 50 ảnh gốc 1024 px + 640 SVG + 3200 PNG; từng tệp tồn tại và khớp `sha256`.
- 50 ảnh gốc: đúng 1024×1024, RGBA (colorType 6), 4 góc alpha = 0, tỷ lệ trong suốt ≥ 20%.
- `IconPackArtwork.tsx` không được tham chiếu `iconArtworkSrc` (SVG) và phải dùng `iconArtworkOriginalSrc()`/`iconArtworkPngSrc()`.
- Mỗi SVG có `viewBox="0 0 24 24"`, không có nền đặc, mọi khối phủ toàn khung đều đi qua mask silhouette.
- Danh mục trong `src/lib/iconArtworkCatalog.ts` khớp manifest (10 bộ, 64 glyph, đúng thứ tự).
- `qa-report.json` có đủ 640 icon và không còn phép kiểm mức `error`.
- `IconPackArtwork.tsx` render qua `iconArtworkSrc()`; không còn tham chiếu ảnh sprite tham chiếu ở runtime.
- 63 mapping Material Symbols → glyph artwork, 29 icon điều hướng, 39 điểm dùng `AppIcon`, 28 alias legacy.

Bảy phép đo trong `qa-report.json`: `svg-structure`, `png-alpha-corner`, `png-alpha-area`, `keyline-bounds`, `optical-size`, `style-separation`, `coverage`. Báo cáo **chỉ ghi số đo**, không tự kết luận đạt/không đạt.

## Nghiệm thu bên ngoài

- Hội đồng kiểm tra từng tệp trong `svg/`, từng bảng trong `contact-sheets/`, manifest và báo cáo QA.
- CI xanh và báo cáo QA không thay thế đánh giá thẩm mỹ; sản phẩm chỉ được coi là đạt khi bên kiểm tra độc lập chấp thuận.
- Mọi điểm bị từ chối sẽ được sửa trong `lib/glyphs.mjs` / `lib/styles.mjs`, dựng lại và bàn giao lại kèm báo cáo mới.
