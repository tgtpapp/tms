# Ảnh gốc 1024 px — 10 bộ × 5 icon

Mỗi thư mục là một bộ icon, chứa đúng 5 tệp PNG **1024×1024, RGBA, nền trong suốt**
(4 pixel góc alpha = 0). Đây là các tệp bàn giao chính thức và là nguồn hiển thị ở kích thước
lớn trong ứng dụng (từ 64 px trở lên); dưới 64 px giao diện dùng SVG cho nhẹ và sắc nét.

| Tệp | Nghĩa | Glyph trong code |
| --- | --- | --- |
| home.png | Trang chủ | home |
| ticket.png | Vé | ticket |
| bus.png | Xe khách | bus |
| analytics.png | Báo cáo | chart |
| settings.png | Cài đặt | settings |

## Danh sách 50 tệp

### 01 · AI Outline — Nét mảnh một màu xanh, không đổ khối, không bóng đổ.
- ai-outline/home.png — Home (glyph home)
- ai-outline/ticket.png — Ticket (glyph ticket)
- ai-outline/bus.png — Bus (glyph bus)
- ai-outline/analytics.png — Analytics (glyph chart)
- ai-outline/settings.png — Settings (glyph settings)

### 02 · AI Solid — Silhouette xanh đặc, phẳng, lỗ khoét trong suốt, không gradient.
- ai-solid/home.png — Home (glyph home)
- ai-solid/ticket.png — Ticket (glyph ticket)
- ai-solid/bus.png — Bus (glyph bus)
- ai-solid/analytics.png — Analytics (glyph chart)
- ai-solid/settings.png — Settings (glyph settings)

### 03 · AI 3D Realistic — Khối đùn sâu, mặt bóng ướt xanh sáng, vát sáng và bóng đổ mềm.
- ai-3d-realistic/home.png — Home (glyph home)
- ai-3d-realistic/ticket.png — Ticket (glyph ticket)
- ai-3d-realistic/bus.png — Bus (glyph bus)
- ai-3d-realistic/analytics.png — Analytics (glyph chart)
- ai-3d-realistic/settings.png — Settings (glyph settings)

### 04 · AI Glassy Pastel — Kính pastel trong, viền khúc xạ, ánh sáng tán sắc; alpha thật trong file.
- ai-glassy-pastel/home.png — Home (glyph home)
- ai-glassy-pastel/ticket.png — Ticket (glyph ticket)
- ai-glassy-pastel/bus.png — Bus (glyph bus)
- ai-glassy-pastel/analytics.png — Analytics (glyph chart)
- ai-glassy-pastel/settings.png — Settings (glyph settings)

### 05 · AI Chrome 3D — Kim loại chrome xám bạc, dải phản chiếu gương, cạnh vát sắc.
- ai-chrome-3d/home.png — Home (glyph home)
- ai-chrome-3d/ticket.png — Ticket (glyph ticket)
- ai-chrome-3d/bus.png — Bus (glyph bus)
- ai-chrome-3d/analytics.png — Analytics (glyph chart)
- ai-chrome-3d/settings.png — Settings (glyph settings)

### 06 · AI Holographic — Quang phổ đổi màu trên nền tối, viền lăng kính, dải sáng nghiêng.
- ai-holographic/home.png — Home (glyph home)
- ai-holographic/ticket.png — Ticket (glyph ticket)
- ai-holographic/bus.png — Bus (glyph bus)
- ai-holographic/analytics.png — Analytics (glyph chart)
- ai-holographic/settings.png — Settings (glyph settings)

### 07 · AI Liquid Glass — Thân kính xanh dày, highlight chất lỏng, viền sáng, bóng loang.
- ai-liquid-glass/home.png — Home (glyph home)
- ai-liquid-glass/ticket.png — Ticket (glyph ticket)
- ai-liquid-glass/bus.png — Bus (glyph bus)
- ai-liquid-glass/analytics.png — Analytics (glyph chart)
- ai-liquid-glass/settings.png — Settings (glyph settings)

### 08 · AI Sculpted Ceramic — Gốm ngà, men bóng, cạnh vát điêu khắc hai tông và chữ khắc chìm.
- ai-sculpted-ceramic/home.png — Home (glyph home)
- ai-sculpted-ceramic/ticket.png — Ticket (glyph ticket)
- ai-sculpted-ceramic/bus.png — Bus (glyph bus)
- ai-sculpted-ceramic/analytics.png — Analytics (glyph chart)
- ai-sculpted-ceramic/settings.png — Settings (glyph settings)

### 09 · AI Iridescent Titanium — Titan xước, ánh cầu vồng đổi góc, cạnh máy CNC sắc lạnh.
- ai-iridescent-titanium/home.png — Home (glyph home)
- ai-iridescent-titanium/ticket.png — Ticket (glyph ticket)
- ai-iridescent-titanium/bus.png — Bus (glyph bus)
- ai-iridescent-titanium/analytics.png — Analytics (glyph chart)
- ai-iridescent-titanium/settings.png — Settings (glyph settings)

### 10 · AI Soft Clay 3D — Đất sét phồng, bo tròn mềm, bóng đổ ấm, chi tiết dập nổi.
- ai-soft-clay-3d/home.png — Home (glyph home)
- ai-soft-clay-3d/ticket.png — Ticket (glyph ticket)
- ai-soft-clay-3d/bus.png — Bus (glyph bus)
- ai-soft-clay-3d/analytics.png — Analytics (glyph chart)
- ai-soft-clay-3d/settings.png — Settings (glyph settings)

## Kiểm tra

    cd web/icon-artwork && node build.mjs     # dựng lại từ lib/glyphs.mjs + lib/styles.mjs
    cd web && node scripts/check-icons.mjs    # xác minh 50 tệp: tồn tại, sha256, 1024×1024, RGBA, góc trong suốt
