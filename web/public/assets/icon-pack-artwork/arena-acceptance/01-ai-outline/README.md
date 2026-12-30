# Bộ 01 · AI Outline — 5 icon nghiệm thu

Thư mục này chứa **5 artwork của bộ 01**, mỗi icon được tạo bằng **một lần gọi AI Image Generation riêng**
(không cắt từ bảng tổng hợp, không dựng bằng SVG/CSS/Canvas).

## Cấu trúc

| Tệp | Nội dung |
| --- | --- |
| `home.png` | Ngôi nhà — PNG 1024×1024, RGBA, nền trong suốt |
| `ticket.png` | Vé — có khía hai cạnh, sao rỗng ở giữa |
| `bus.png` | Xe khách chính diện — kính, đèn, 2 bánh tròn, 2 gương |
| `analytics.png` | Biểu đồ 3 cột rỗng tăng dần + mũi tên gấp khúc **đầu rỗng** |
| `settings.png` | Bánh răng 8 răng, tâm rỗng |
| `raw/*.png` | **Ảnh AI gốc** chưa xử lý (nền trắng đục), giữ riêng để đối chứng |
| `verification/report.json` | Số đo máy từng icon + kiểm đồng bộ |
| `verification/report.md` | Bảng kiểm dạng đọc được |
| `verification/preview-pack01-neutral-bg.png` | Bảng 5 icon trên nền trung tính (#EEF2F7) |
| `verification/legibility-48-32-24px.png` | Từng icon ở 48/32/24 px (phóng 8× để xem) |

## Cách tạo

1. **AI Image Generation**, mỗi icon một lần gọi, prompt khóa phong cách: một màu royal blue `#2456ff`,
   nét đều, ruột rỗng, cap/join bo tròn, phẳng, không gradient/3D/bóng đổ.
2. Các icon được sinh lại với **ảnh cả bộ làm tham chiếu** để khóa độ dày nét và tỷ lệ.
3. **Hậu kỳ chỉ tách nền** (`tools/key-alpha.mjs --global`): flood-fill nền ngoài + xóa mọi vùng trắng
   bị bao kín (lòng vé, kính xe, tâm bánh răng, lòng cột) → alpha thật; crop + lề 13% + resample 1024.
   Không vẽ lại, không đổi hình dáng, không đổi màu.

## Kết quả kiểm (máy đo, `verification/report.json`)

| Hạng mục | Kết quả |
| --- | --- |
| 5/5 file PNG 1024×1024 | ✔ |
| 5/5 colorType 6 (RGBA) | ✔ |
| 5/5 bốn góc alpha = 0 | ✔ |
| 5/5 lệch tâm ≤ 8 px | ✔ (0–0,5 px) |
| 5/5 lấp khung 75–85% | ✔ (79,1–79,5%) |
| 5 file khác nhau (không trùng/đổi màu) | ✔ |
| **Độ dày nét đồng đều** | ✘ **chưa đạt**: 41/44 px (home, ticket) vs 24/25/24 px (bus, analytics, settings) — lệch 1,74× |

## Việc còn lại

Ba icon `bus`, `analytics`, `settings` cần được sinh lại ở độ dày nét ~40 px để khớp `home`/`ticket`.
Lượt hiện tại đã chạm **hạn mức 10 ảnh/turn** của công cụ sinh ảnh nên chưa thực hiện được;
đây là bước duy nhất còn thiếu để đạt tiêu chí "cùng độ dày nét".
