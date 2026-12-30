# Nghiệm thu — 1 artwork Analytics (AI Outline)

Thư mục này chứa **một** artwork để nghiệm thu trước khi sản xuất đủ 50.
Không có file nào trong thư mục này được ứng dụng TMS sử dụng; artwork đang chạy trong app giữ nguyên.

## Tệp

| Tệp | Nội dung |
| --- | --- |
| `analytics.png` | **Artwork hoàn thiện** — PNG 1024×1024, RGBA, nền trong suốt thật |
| `raw/analytics-ai-raw.png` | **Ảnh AI gốc** do công cụ sinh ảnh trả về (1024×1024, nền trắng đục) |
| `verification/report.json` | Kết quả đo máy: IHDR, alpha góc, độ phủ, số pixel viền mềm, sha256 |
| `verification/analytics-checkerboard.png` | Ảnh hoàn thiện đặt trên nền caro để thấy vùng trong suốt |
| `verification/analytics-vs-reference.png` | `[ảnh mẫu] · [ảnh AI gốc] · [PNG hoàn thiện]` |

## Model và phương thức tạo

- Công cụ: **image generation tích hợp của Arena** (tool `generate_image`).
  **Tên model/phiên bản không được công cụ trả về** → không thể xác nhận "GPT Image 2.6 Sunburst/Flare".
- Sandbox chỉ mở mạng tới `github.com`, npm, pypi → không gọi được `api.openai.com`.
- Mỗi artwork = **một lần gọi sinh ảnh riêng**, có **truyền ảnh mẫu** làm tham chiếu (image conditioning),
  không ghép từ bảng nhiều icon, không cắt sprite.
- **Không** dùng SVG path, canvas, CSS hay code hình học để tạo/dựng artwork.

## Hậu kỳ (được phép, không vẽ lại)

Công cụ sinh ảnh trả nền trắng đục. Bước duy nhất sau khi sinh:

```
node web/icon-artwork/tools/key-alpha.mjs <ảnh-AI-gốc> <đầu-ra.png> --margin=0.14
```

- Flood-fill vùng nền trắng từ 4 biên → alpha 0; pixel viền suy alpha theo độ phủ để khử viền trắng,
  có khử màu trắng bị trộn (un-premultiply).
- Crop theo bao nội dung rồi thêm lề đều 14% → glyph chiếm ~78% khung.
- Resample bilinear về 1024×1024.
- Không thay đổi hình dáng, không thêm/bớt chi tiết, không đổi màu.

## Kết quả xác minh (`verification/report.json`)

| Hạng mục | Kết quả |
| --- | --- |
| Kích thước | 1024 × 1024 ✔ |
| Định dạng | PNG, bit depth 8, **colorType 6 = RGBA** ✔ |
| 4 pixel góc | alpha `[0, 0, 0, 0]` ✔ |
| Kênh alpha thật | 7.709 pixel viền mềm (alpha bán phần) ✔ |
| Độ phủ mực | 24,44% diện tích |
| sha256 bản hoàn thiện | `5b2dfe4ef08cec91e59cf0f258acf7e7865effb02df6b9be47cd561b8e6d7b1a` |
| sha256 ảnh AI gốc | `01889acc078ecd952fcb85fc4ff9e2c7d20547c9b856c97c4027096a7a365a63` |

## Đối chiếu với ảnh mẫu (tự đánh giá, không tự kết luận đạt)

Khớp: một màu xanh royal phẳng, nét đều dày, thanh đế ngang bo hai đầu, ba cột rỗng dính liền đế,
mũi tên gấp khúc mảnh có đầu tam giác đặc, lề đều, không gradient/bóng.

Còn lệch so với mẫu: đỉnh cột vẫn bo nhẹ (~10 px ở 1024) thay vì gần vuông tuyệt đối; đầu mũi tên
hơi lớn hơn mẫu; ba cột cao hơn mẫu một chút.

Các bản đã thử và loại: `v6` (khúc gấp sai), `v8` (mũi tên thành nét đôi) — nhật ký đầy đủ ở
`web/icon-artwork/ai-src/PROMPTS.md`.
