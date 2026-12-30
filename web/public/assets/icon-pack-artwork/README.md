# TMS AI Icon Artwork v1 — sản phẩm bàn giao

10 bộ × 64 biểu tượng = **640 tệp SVG gốc** và **3200 ảnh PNG** (24/48/64/128/256 px).
Lưới thiết kế 24×24, vùng sống 2…22, nền trong suốt thật (alpha), mỗi bộ có cách dựng riêng.

## Cấu trúc thư mục

| Đường dẫn | Nội dung |
| --- | --- |
| `original/<bộ>/{home,ticket,bus,analytics,settings}.png` | **50 ảnh gốc 1024×1024, RGBA, nền trong suốt** — bàn giao chính thức |
| `svg/<bộ>/<glyph>.svg` | 640 tệp SVG gốc — nguồn vector của mọi bản raster |
| `png/{24,48,64,128,256}/<bộ>/<glyph>.png` | 3200 ảnh PNG xuất từ SVG bằng resvg · bộ **128 px** là nguồn hiển thị runtime cho 59 glyph còn lại |
| `contact-sheets/<bộ>.png` | Bảng 8×8 của cả 64 glyph trong một bộ (nền caro để thấy vùng trong suốt) |
| `review/index.html` | Trang rà soát: lọc theo bộ/glyph, phóng to, xem cạnh nhau |
| `manifest.json` | Danh mục máy đọc được: 10 bộ, 64 glyph, đường dẫn + dung lượng + sha256 của từng tệp |
| `qa-report.json / qa-report.md` | Kết quả đo của 7 phép kiểm (cấu trúc, alpha, keyline, cỡ quang học, độ tách bộ, độ phủ) |
| `tms-icon-artwork-v1.zip` | Gói bàn giao: SVG + PNG 64 px + bảng kiểm định + báo cáo + trang rà soát |

## Năm icon chính của mỗi bộ

| Tệp | Nghĩa | Glyph |
| --- | --- | --- |
| `home.png` | Trang chủ | `home` |
| `ticket.png` | Vé | `ticket` |
| `bus.png` | Xe khách | `bus` |
| `analytics.png` | Báo cáo | `chart` |
| `settings.png` | Cài đặt | `settings` |

Dùng trong mã nguồn — mỗi icon là một tệp PNG riêng, không cắt sprite, không dùng SVG runtime:

```tsx
import { PreviewIcon } from '../components/IconPackArtwork';
<PreviewIcon pack="ai-soft-clay-3d" name="home" size={96} />   // → original/ai-soft-clay-3d/home.png (1024 px)
<PreviewIcon pack="ai-soft-clay-3d" name="bell" size={24} />   // → png/128/ai-soft-clay-3d/bell.png
```

## Mười bộ

01. **01 · AI Outline** — Nét mảnh một màu xanh, không đổ khối, không bóng đổ.
02. **02 · AI Solid** — Silhouette xanh đặc, phẳng, lỗ khoét trong suốt, không gradient.
03. **03 · AI 3D Realistic** — Khối đùn sâu, mặt bóng ướt xanh sáng, vát sáng và bóng đổ mềm.
04. **04 · AI Glassy Pastel** — Kính pastel trong, viền khúc xạ, ánh sáng tán sắc; alpha thật trong file.
05. **05 · AI Chrome 3D** — Kim loại chrome xám bạc, dải phản chiếu gương, cạnh vát sắc.
06. **06 · AI Holographic** — Quang phổ đổi màu trên nền tối, viền lăng kính, dải sáng nghiêng.
07. **07 · AI Liquid Glass** — Thân kính xanh dày, highlight chất lỏng, viền sáng, bóng loang.
08. **08 · AI Sculpted Ceramic** — Gốm ngà, men bóng, cạnh vát điêu khắc hai tông và chữ khắc chìm.
09. **09 · AI Iridescent Titanium** — Titan xước, ánh cầu vồng đổi góc, cạnh máy CNC sắc lạnh.
10. **10 · AI Soft Clay 3D** — Đất sét phồng, bo tròn mềm, bóng đổ ấm, chi tiết dập nổi.

## Cách kiểm tra độc lập

1. Mở `review/index.html` (chạy được trực tiếp, không cần build) để xem từng glyph ở mọi cỡ.
2. So `manifest.json` với thư mục: 640 mục `files.svg` và 3200 mục `files.png`, mỗi mục có sha256.
   Kiểm tra nhanh bằng shell: `sha256sum `find svg -name '*.svg'`` rồi đối chiếu.
3. Mở vài tệp `svg/...` bằng trình soạn thảo: mọi khối màu đều nằm trong `<mask id="sil">` nên
   không có pixel nào tràn ra ngoài hình dạng; thuộc tính `data-pack`, `data-glyph`, `data-mode`
   cho biết tệp thuộc bộ nào.
4. Đối chiếu `qa-report.json`: mỗi phép kiểm ghi rõ `level`, `detail` và số liệu thô; báo cáo chỉ
   **đo**, không tự kết luận đạt/không đạt.

## Ghi chú

- Ảnh PNG sinh lại được từ SVG bằng `node build.mjs` trong `web/icon-artwork`.
- Không có hình nền, không có khung viền, không nhúng chữ hoặc logo trong bất kỳ tệp nào.
