# Nhật ký tạo artwork bằng AI (bằng chứng)

## Model
- Công cụ: image generation tích hợp của Arena (tool `generate_image`).
- **Tên model/phiên bản: KHÔNG được công cụ trả về.** Không thể xác nhận "GPT Image 2.6 Sunburst/Flare".
- Không gọi được API ngoài: sandbox chỉ mở `github.com`, npm, pypi.

## Phương thức
- Mỗi icon = một lần gọi sinh ảnh riêng (text + ảnh tham chiếu truyền vào qua tham số `images`).
- Ảnh mẫu dùng làm tham chiếu: `/tmp/ref-analytics.png`, `/tmp/ref-outline-strip.png`
  (trích từ `web/public/assets/ai-icon-artwork/investor-reference.png`).
- Hậu kỳ alpha: `node tools/key-alpha.mjs <raw> <out> --margin=0.07` — flood-fill nền trắng
  rồi suy alpha; **không vẽ lại, không SVG, không canvas**.

## Mẫu Analytics · AI Outline (chờ nghiệm thu)
| Bước | Tệp |
| --- | --- |
| raw v1 | `ai-src/_test/ai-outline-analytics.png` |
| raw v3 (có thanh đế) | `ai-src/_test/ai-outline-analytics-v3.png` |
| raw v4 (mảnh, đầu mũi tên rỗng — loại) | `ai-src/_test/ai-outline-analytics-v4.png` |
| raw v5 (đậm, đầu mũi tên đặc, xanh sáng) | `ai-src/_test/ai-outline-analytics-v5.png` |
| PNG 1024 nền trong suốt | `ai-src/_test/ai-outline-analytics-final-1024.png` |

## Vòng tinh chỉnh 2 (theo phương án 2)
| Bước | Tệp | Ghi chú |
| --- | --- | --- |
| raw v6 | `ai-src/_test/ai-outline-analytics-v6.png` | mũi tên mảnh hơn nhưng khúc gấp thành đoạn ngang dài |
| raw v7 | `ai-src/_test/ai-outline-analytics-v7.png` | **tốt nhất**: mũi tên Z-zigzag mảnh, đầu tam giác đặc, nét cột dày |
| raw v8 | `ai-src/_test/ai-outline-analytics-v8.png` | loại: mũi tên thành nét đôi, chồng lên cột |
| PNG 1024 trong suốt (v7) | `ai-src/_test/ai-outline-analytics-v7-final-1024.png` | margin 0.14 → glyph ~78% khung, góc alpha = 0 |
| Ảnh so sánh | `ai-src/_test/preview/so-sanh-analytics-cuoi.png` | mẫu · v5 · v6 · v7 · v8 |
| Ảnh nền trong suốt | `ai-src/_test/preview/analytics-v7-nen-trong-suot.png` | v7 trên nền caro |

Điểm model không tuân sau 3 vòng: đỉnh cột vẫn bo tròn ~16–20 px thay vì ~6 px.

## Bản chốt đưa lên GitHub (nghiệm thu)
| Bước | Tệp |
| --- | --- |
| raw v9 (chốt) | `web/public/assets/icon-pack-artwork/arena-acceptance/raw/analytics-ai-raw.png` |
| PNG 1024 RGBA (chốt) | `web/public/assets/icon-pack-artwork/arena-acceptance/analytics.png` |
| Báo cáo kiểm | `web/public/assets/icon-pack-artwork/arena-acceptance/verification/report.json` |
| So sánh | `web/public/assets/icon-pack-artwork/arena-acceptance/verification/analytics-vs-reference.png` |

Ghi chú: các bản thử v1–v8 được lưu tạm trong `ai-src/_test/` (không commit để tránh nặng repo);
bản chốt và ảnh gốc của nó nằm trong thư mục nghiệm thu ở trên.
