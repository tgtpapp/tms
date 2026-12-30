# Icon TMS — 64 biểu tượng nghiệp vụ × 10 phong cách

Sản phẩm artwork thật: **SVG gốc, lưới 24 × 24, nền trong suốt**, kèm bản PNG có kênh alpha,
bảng kiểm định từng bộ, manifest và báo cáo kỹ thuật.

## Dựng lại

```bash
cd web/icon-artwork
npm install          # cài @resvg/resvg-js (chỉ dùng để xuất PNG)
node build.mjs       # SVG + PNG + bảng + manifest + báo cáo + zip
node build.mjs --no-png   # chỉ SVG + manifest + báo cáo cấu trúc (nhanh)
node build.mjs --clean    # xoá thư mục ra rồi dựng lại từ đầu
node preview.mjs home,ticket ai-outline,ai-chrome-3d 180 6   # xem nhanh vài glyph ra /tmp/preview/sheet.png
```

Kết quả ghi vào `web/public/assets/icon-pack-artwork/`:

| Đường dẫn | Nội dung |
| --- | --- |
| `svg/<bộ>/<icon>.svg` | 640 tệp gốc, `viewBox="0 0 24 24"`, không có phần tử nền |
| `png/64/<bộ>/<icon>.png` | 640 ảnh RGBA 64 px — bằng chứng alpha cho từng icon (commit cùng repo) |
| `png/{24,48,128,256}/…` | 2560 ảnh raster theo cỡ (commit cùng repo); bộ 128 px là nguồn hiển thị cho các glyph không có ảnh gốc |
| `original/<bộ>/{home,ticket,bus,analytics,settings}.png` | **50 ảnh gốc 1024×1024 RGBA, nền trong suốt** — bàn giao chính thức, mỗi icon một tệp |
| `contact-sheets/<bộ>.png` | Bảng 64 icon của một bộ, nền trong suốt |
| `contact-sheets/_board-10-styles-x-5-core.png` | Bảng 10 phong cách × 5 glyph cốt lõi |
| `manifest.json` | Danh mục bộ/glyph, đường dẫn, dung lượng, sha256 của cả 3840 tệp |
| `qa-report.md`, `qa-report.json` | Kết quả đo và kiểm tra kỹ thuật tự động |
| `review/index.html` | Trang rà soát từng icon / từng bộ / so 10 bộ |
| `tms-icon-artwork-v1.zip` | Gói gửi kiểm định (SVG + PNG 64 px + bảng + báo cáo + trang rà soát) |
| `README.md` | Bản mô tả sản phẩm bàn giao, tự sinh cùng mỗi lần build |

## Nguồn

- `lib/glyphs.mjs` — hình học 64 glyph (một hình học duy nhất cho cả 10 phong cách).
- `lib/styles.mjs` — 10 bộ dựng vật liệu khác nhau.
- `lib/png.mjs` — đọc/ghép/ghi PNG thuần Node (đo alpha, ghép bảng).

## Nguyên tắc

1. Mỗi bộ có cách dựng riêng (nét, khối phẳng, đùn 3D, kính trong, chrome, quang phổ, kính lỏng,
   gốm vát, titan xước, đất sét), không chỉ đổi màu gradient.
2. Mọi lớp màu đều nằm trong mask silhouette nên nền ngoài icon luôn alpha = 0.
3. Hình học dùng chung nên 10 bộ đồng bộ về tỷ lệ, khung mực và vị trí quang học.
4. Báo cáo QA chỉ nêu số đo; không tự kết luận sản phẩm đạt nghiệm thu.
5. Giao diện tải **từng tệp PNG riêng** (`original/` cho 5 icon chính, `png/128/` cho glyph còn lại);
   không cắt từ ảnh sprite tổng hợp và không dùng SVG thay artwork AI ở runtime.
