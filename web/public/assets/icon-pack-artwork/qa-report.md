# Báo cáo kỹ thuật — Icon TMS 10 phong cách

> Đây là các phép đo và kiểm tra kỹ thuật tự động. Báo cáo KHÔNG tự kết luận sản phẩm đạt nghiệm thu; việc đánh giá chất lượng thiết kế, tính đồng bộ và mức khác biệt giữa 10 phong cách thuộc hội đồng kiểm định.

- Lưới thiết kế: 24 × 24, vùng sống 2…22, nền **trong suốt**.
- Số lượng: **10 bộ × 64 biểu tượng = 640 file SVG gốc**, 3200 ảnh PNG RGBA (24/48/64/128/256 px).
- Bản PNG 64 px cho từng icon được lưu cùng sản phẩm để kiểm tra kênh alpha.

## Kiểm tra kỹ thuật tự động

| Mã | Mức | Kết quả đo |
| --- | --- | --- |
| svg-structure | info | 640/640 tệp SVG có viewBox 0 0 24 24, không nền, mọi khối phủ toàn khung đều qua mask |
| png-alpha-corner | info | 640/640 ảnh PNG: cả 4 pixel góc alpha = 0 |
| png-alpha-area | info | toàn bộ ảnh PNG có ≥ 20% pixel trong suốt (kênh alpha thật) |
| keyline-bounds | info | không icon nào bị cắt ở mép khung 24; lề nhỏ nhất 0.37 đơn vị (tính cả nét và bóng đổ) |
| optical-size | info | khung mực nhỏ nhất 4.5 đơn vị, lớn nhất 22.5 đơn vị (thang 24) |
| style-separation | warn | khoảng cách màu trung bình giữa 2 bộ gần nhau nhất: 38/441 |
| original-files | info | 50/50 ảnh gốc 1024×1024 RGBA (Home, Ticket, Bus, Analytics, Settings) · cả 4 góc alpha = 0, nền trong suốt |
| coverage | info | 10 bộ × 64 glyph = 640 file SVG gốc + 3200 ảnh PNG + 50 ảnh gốc 1024 px |

## Chỉ số từng bộ

| Bộ | Chế độ dựng | Màu trung bình (RGB) | Độ phủ TB | Alpha TB | Khung mực TB |
| --- | --- | --- | --- | --- | --- |
| 01 · AI Outline | outline | rgb(15, 98, 254) | 21.6% | 0.261 | 18.46 × 19.36 |
| 02 · AI Solid | solid | rgb(47, 106, 236) | 27.4% | 0.301 | 17.34 × 18.17 |
| 03 · AI 3D Realistic | realistic | rgb(41, 114, 158) | 33.5% | 0.367 | 17.49 × 19.47 |
| 04 · AI Glassy Pastel | glass | rgb(221, 209, 251) | 2.6% | 0.272 | 17.34 × 19.17 |
| 05 · AI Chrome 3D | chrome | rgb(129, 138, 148) | 33.1% | 0.366 | 17.5 × 19.57 |
| 06 · AI Holographic | holo | rgb(160, 124, 199) | 32.7% | 0.366 | 17.61 × 19.64 |
| 07 · AI Liquid Glass | liquid | rgb(185, 220, 240) | 8.4% | 0.299 | 17.36 × 19.51 |
| 08 · AI Sculpted Ceramic | ceramic | rgb(200, 184, 163) | 33.7% | 0.371 | 17.36 × 19.57 |
| 09 · AI Iridescent Titanium | titanium | rgb(99, 102, 123) | 33% | 0.367 | 17.61 × 19.7 |
| 10 · AI Soft Clay 3D | clay | rgb(245, 167, 93) | 30.1% | 0.347 | 18.19 × 19.98 |

## Khoảng cách màu giữa các bộ (thang 0…441)

| Bộ A | Bộ B | Khoảng cách |
| --- | --- | --- |
| ai-outline | ai-solid | 38 |
| ai-glassy-pastel | ai-liquid-glass | 39 |
| ai-chrome-3d | ai-iridescent-titanium | 53 |
| ai-chrome-3d | ai-holographic | 61 |
| ai-3d-realistic | ai-iridescent-titanium | 69 |
| ai-solid | ai-3d-realistic | 79 |
| ai-holographic | ai-sculpted-ceramic | 81 |
| ai-sculpted-ceramic | ai-soft-clay-3d | 85 |
| ai-chrome-3d | ai-sculpted-ceramic | 86 |
| ai-liquid-glass | ai-sculpted-ceramic | 86 |
| ai-3d-realistic | ai-chrome-3d | 92 |
| ai-glassy-pastel | ai-sculpted-ceramic | 94 |
| ai-holographic | ai-iridescent-titanium | 100 |
| ai-outline | ai-3d-realistic | 101 |

## Icon có khung mực nhỏ nhất (cần soi kỹ ở 20–24 px)

- `ai-solid/more-vertical`: khung mực 4.5 × 17.25
- `ai-3d-realistic/more-vertical`: khung mực 4.5 × 18.75
- `ai-glassy-pastel/more-vertical`: khung mực 4.5 × 18.38
- `ai-chrome-3d/more-vertical`: khung mực 4.5 × 18.75
- `ai-holographic/more-vertical`: khung mực 4.5 × 18.75

## Cách rà soát

1. Mở `review/index.html` (được phục vụ tại `/assets/icon-pack-artwork/review/`) để xem từng icon, từng bộ, trên nền caro/trắng/tối.
2. Đối chiếu từng tệp tại `svg/<bộ>/<icon>.svg`; kiểm tra thuộc tính `data-pack`, `data-glyph`, `viewBox` và không có phần tử nền.
3. Kiểm tra alpha của `png/64/<bộ>/<icon>.png` (kênh alpha, 4 góc trong suốt).
4. Đối chiếu bảng `contact-sheets/<bộ>.png` và `_board-10-styles-x-5-core.png` với ảnh tham chiếu của nhà đầu tư.