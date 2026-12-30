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
| coverage | info | 10 bộ × 64 glyph = 640 file SVG gốc + 3200 ảnh PNG |

## Chỉ số từng bộ

| Bộ | Chế độ dựng | Màu trung bình (RGB) | Độ phủ TB | Alpha TB | Khung mực TB |
| --- | --- | --- | --- | --- | --- |
| 01 · AI Outline | outline | rgb(15, 98, 254) | 21.6% | 0.261 | 18.46 × 19.36 |
| 02 · AI Solid | solid | rgb(47, 106, 236) | 27.4% | 0.301 | 17.34 × 18.17 |
| 03 · AI 3D Realistic | realistic | rgb(51, 119, 162) | 33.5% | 0.364 | 17.49 × 19.47 |
| 04 · AI Glassy Pastel | glass | rgb(220, 207, 251) | 2.9% | 0.276 | 17.34 × 19.17 |
| 05 · AI Chrome 3D | chrome | rgb(130, 139, 149) | 33.1% | 0.362 | 17.5 × 19.57 |
| 06 · AI Holographic | holo | rgb(161, 124, 198) | 32.7% | 0.362 | 17.61 × 19.64 |
| 07 · AI Liquid Glass | liquid | rgb(184, 219, 240) | 8.7% | 0.3 | 17.36 × 19.51 |
| 08 · AI Sculpted Ceramic | ceramic | rgb(201, 185, 164) | 33.7% | 0.368 | 17.36 × 19.57 |
| 09 · AI Iridescent Titanium | titanium | rgb(106, 107, 131) | 32.9% | 0.362 | 17.61 × 19.7 |
| 10 · AI Soft Clay 3D | clay | rgb(246, 168, 93) | 30.1% | 0.345 | 18.19 × 19.98 |

## Khoảng cách màu giữa các bộ (thang 0…441)

| Bộ A | Bộ B | Khoảng cách |
| --- | --- | --- |
| ai-outline | ai-solid | 38 |
| ai-glassy-pastel | ai-liquid-glass | 40 |
| ai-chrome-3d | ai-iridescent-titanium | 44 |
| ai-chrome-3d | ai-holographic | 60 |
| ai-3d-realistic | ai-iridescent-titanium | 64 |
| ai-solid | ai-3d-realistic | 75 |
| ai-holographic | ai-sculpted-ceramic | 80 |
| ai-3d-realistic | ai-chrome-3d | 83 |
| ai-liquid-glass | ai-sculpted-ceramic | 85 |
| ai-chrome-3d | ai-sculpted-ceramic | 86 |
| ai-sculpted-ceramic | ai-soft-clay-3d | 86 |
| ai-holographic | ai-iridescent-titanium | 88 |
| ai-glassy-pastel | ai-sculpted-ceramic | 92 |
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