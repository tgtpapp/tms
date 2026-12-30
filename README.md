# TMS – Transport Ecosystem

Nền tảng quản lý vận tải đa nhà xe, kèm sàn đặt vé (giai đoạn sau).
Nhà xe chạy thử đầu tiên: **Nhà Xe Thịnh Phát**.

Quy tắc bắt buộc khi phát triển: xem [`CLAUDE.md`](CLAUDE.md). Tài liệu thiết kế và lộ trình: xem [`docs/README.md`](docs/README.md).

---

## Tính năng chính

Theo menu của app:

| Nhóm | Các mục |
| --- | --- |
| Bán vé & điều hành | Việc của tôi, Bán vé, Gửi hàng, Hợp đồng, Vị trí xe, Điều hành, Giám sát ATGT |
| Danh mục | Tuyến, Sửa chữa, Nhiên liệu, Báo cáo, Km xe, Xe, Lái xe & nhân viên, Hợp đồng lao động, Bảng chấm công, Chi nhánh & phòng vé |
| Quản trị | Văn bản, Lưu trữ hồ sơ, Scan tài liệu, Người dùng, Vai trò, Cấu hình, Nhật ký |
| Cá nhân | Giải trí, Tài khoản của tôi, Báo sự cố |

### Fanpage Facebook

Menu **Quản trị › Cài đặt › Công ty › Fanpage Facebook** (cần quyền sửa cài đặt để kết nối và duyệt). Mỗi nhà xe kết nối **một** Fanpage bằng quyền quản trị trên Facebook; mã truy cập Fanpage chỉ nằm trên máy chủ.

| Việc | Cách hoạt động |
| --- | --- |
| Bài tuần (2 bài/tuần, thứ Tư và thứ Bảy 19:00) | AI (cấu hình `AI_PROVIDERS`, dùng chung với AI đọc giấy tờ) viết từ giá vé, giờ chạy, loại xe đang hoạt động và hotline. Kiểm tra đầu ra: không được có số ngoài dữ liệu thật, không có link; không đạt hoặc không có AI thì dùng bài mẫu cố định, thiếu mục nào thì bỏ mục đó. Nhãn trên màn hình ghi rõ bài do AI hay bài mẫu. Bài vào hàng chờ, **phải duyệt mới đăng**. Ảnh lấy từ ảnh xe đang hoạt động trong app (tối đa 2 ảnh mỗi bài) |
| Bài soạn tay | Nhân viên soạn, duyệt, đặt giờ đăng (tối đa 3 ảnh xe đang hoạt động; hiện chưa chọn ảnh trên giao diện) |
| Tin nhắn và bình luận | Tự trả lời **chỉ** khi là giá vé, hotline, địa chỉ hoặc câu mẫu đã duyệt. Câu khác vào hàng chờ để nhân viên trả lời; có thể lưu thành câu mẫu để lần sau tự trả |
| Dọn dữ liệu | Tin khách đã xử lý được xóa sau 180 ngày (cần xác minh theo quy định bảo vệ dữ liệu cá nhân) |

Việc nền chạy mỗi 5 phút (gửi trả lời đã duyệt, đăng bài đến giờ, soạn bài tuần) qua pg_cron gọi Edge Function `fanpage`.

Popup **Hỏi AI** (nút nổi góc phải) có hai tab: **Gemini** (hỏi đáp dữ liệu màn hình, chỉ đọc, không tự sửa dữ liệu TMS) và **Messenger Fanpage** (xem tin khách chưa trả lời từ hộp thư, AI soạn nháp từ giá vé / giờ chạy thật của nhà xe, nhân viên sửa rồi bấm **Gửi tới Messenger** qua Edge Function `fanpage` / Meta Graph API; tin nhập tay gửi trực tiếp bằng PSID khách).

Cấu hình Meta có hai cách, nhà xe chọn trong **Cài đặt › Công ty › Fanpage Facebook › Ứng dụng Meta**:

- **Dùng ứng dụng của nền tảng** (mặc định): người quản trị nền tảng tạo một app Meta, đặt `FANPAGE_APP_ID`, `FANPAGE_APP_SECRET`, `FANPAGE_VERIFY_TOKEN` trong secret GitHub (CI chép sang Supabase). Nhà xe không phải làm gì trên Meta, nhưng quyền đăng bài và đọc tin cần App Review và xác minh doanh nghiệp của Meta.
- **Dùng ứng dụng Meta riêng**: nhà xe tự tạo app Business trên developers.facebook.com, nhập App ID và App Secret vào app. App lưu theo từng nhà xe, App Secret chỉ đọc được ở máy chủ và không hiện lại trên giao diện. Callback URL và Verify token hiện ngay trong màn hình để dán vào Meta. Webhook xác minh chữ ký bằng khóa của đúng app đang kết nối Fanpage.

Callback URL (Valid OAuth Redirect URI và Webhook) là `https://<project>.supabase.co/functions/v1/fanpage`. Quyền xin: `pages_show_list`, `pages_messaging`, `pages_manage_metadata`, `pages_manage_posts`, `pages_read_engagement`, `pages_manage_engagement` (trả lời bình luận). Ứng dụng ở chế độ phát triển chỉ dùng được với người có vai trò trên app; để dùng cho Fanpage khác, cần App Review và xác minh doanh nghiệp (thời gian và điều kiện: kiểm tra trên trang nhà phát triển Meta). Chưa kiểm thử được với Facebook thật trong môi trường phát triển.

### Bảo dưỡng, sửa chữa và hồ sơ năm 2026

Theo Bộ hồ sơ kế hoạch bảo dưỡng kỹ thuật và sửa chữa phương tiện (xe khách tuyến cố định, năm 2026). Đối chiếu chi tiết: [`docs/doi-chieu-ho-so-bao-duong-2026.md`](docs/doi-chieu-ho-so-bao-duong-2026.md).

| Biểu mẫu | Nằm ở đâu trong app | Trạng thái |
| --- | --- | --- |
| BM-01 Kiểm tra trước chuyến (12 hạng mục) | Không còn trong mục Sửa chữa. Việc kiểm tra trước chuyến nằm ở Điều hành › An toàn giao thông › Checklist trước chuyến | Đã chuyển sang Điều hành; không còn biểu mẫu BM-01 trong Bộ hồ sơ năm |
| BM-02 Kiểm tra trước bảo dưỡng | Sửa chữa › phiếu › Biên bản | Có |
| BM-03 Đề nghị sửa chữa (mức ưu tiên, phê duyệt) | Sửa chữa › phiếu › Biên bản | Có, người quản lý ghi thay lái xe (chưa có lái xe tự gửi) |
| BM-04 Giao việc (người thực hiện, phụ tùng cũ, phát sinh được duyệt) | Sửa chữa › phiếu (từng dòng) và Biên bản | Có |
| BM-05 Nghiệm thu sau bảo dưỡng / sửa chữa | Sửa chữa › phiếu › Biên bản | Có |
| BM-06 Bàn giao và bảo hành | Sửa chữa › phiếu › Biên bản; cảnh báo bảo hành sắp hết | Có |
| BM-07 Sổ theo dõi toàn đội | Sửa chữa › Bộ hồ sơ năm | Có |
| HS-03 Danh mục xe, HS-04 Lịch bảo dưỡng 12 tháng | Sửa chữa › Bộ hồ sơ năm | Có |
| HS-01 Quyết định ban hành, HS-02 Kế hoạch tổng thể | Văn bản › Kế hoạch bảo dưỡng (số QĐ, KH theo năm) | Có |
| PL-02 Kiểm soát hạn (kể cả bình chữa cháy, búa thoát hiểm) | Sửa chữa › Bộ hồ sơ năm | Có |
| PL-03 Tổng hợp cuối năm | Sửa chữa › Bộ hồ sơ năm | Có |

Quy tắc đang áp dụng: chu kỳ mặc định của app là 10.000 km / 3 tháng. Khuyến nghị trong bộ hồ sơ là 4.000 km / 3 tháng; app cảnh báo khi đặt dài hơn và có ô ghi chú chu kỳ của hãng xe. Căn cứ pháp lý trong bộ hồ sơ được ghi là **cần xác minh** trước khi ban hành.

## Công nghệ

| Thành phần | Dùng |
| --- | --- |
| Giao diện | React 19 + TypeScript + Vite, cài được như app (PWA), dùng tốt trên điện thoại |
| Dữ liệu | Supabase: PostgreSQL, Auth, Edge Functions; pg_cron cho việc định kỳ |
| Dự phòng | Neon (Singapore) |
| Đưa giao diện lên | Cloudflare Pages |
| Tự động hóa | GitHub Actions (kiểm tra, đưa lên, sao lưu, cập nhật giá dầu) |
| Tích hợp | Google Drive (lưu hồ sơ), AI đọc giấy tờ, Zalo OA / ZNS, YouTube, thông báo đẩy |

## Cấu trúc thư mục

| Thư mục | Nội dung |
| --- | --- |
| `web/` | Giao diện (React + TypeScript + Vite) |
| `supabase/migrations/` | Cấu trúc database, chỉ thêm mới (`YYYYMMDDHHMMSS_mo_ta.sql`) |
| `supabase/functions/` | Edge Functions (xem bảng bên dưới) |
| `supabase/tests/` | Kiểm thử database (pgTAP), đơn vị (Deno), đầu-cuối |
| `web/public/assets/icon-pack-artwork/` | Bộ icon AI: 50 ảnh gốc 1024 px + 640 SVG gốc + 3200 PNG (xem [bên dưới](#bộ-icon-ai-10-phong-cách)) |
| `docs/` | Tài liệu thiết kế và lộ trình |
| `scripts/` | Cập nhật giá dầu, chẩn đoán AI |
| `tools/may-ca-nhan/` | Bộ chạy hệ thống dự phòng trên máy Windows |
| `.github/` | Quy trình CI/CD, sao lưu, khôi phục |
| `CLAUDE.md` | Quy tắc bắt buộc khi phát triển |

## Chạy trên máy (phát triển)

Cần Node.js 22.

```bash
cd web
cp .env.example .env.local   # điền địa chỉ Supabase
npm install
npm run dev
```

Lệnh thường dùng (trong thư mục `web/`):

| Lệnh | Việc |
| --- | --- |
| `npm run dev` | Chạy thử giao diện trên máy |
| `npm run check` | Kiểm tra icon + typecheck + build (phải đạt trước khi đưa lên) |
| `npm run test:ui` | Kiểm thử trình duyệt (cần Supabase chạy trên máy) |

Kiểm thử database và Edge Function (cần Docker và Supabase CLI 3.2.0). Cách khuyến
nghị: dùng môi trường kiểm thử dùng chung — nó cấp cổng riêng, workdir riêng, cài
một lần rồi dùng lại cho các lần sau:

```bash
node .github/scripts/test-env/cli.mjs bootstrap   # cài dependency (bỏ qua nếu đã đúng khóa)
node .github/scripts/test-env/cli.mjs start       # Supabase local cách ly cho môi trường này
node .github/scripts/test-env/cli.mjs health --expect-stack
node .github/scripts/test-env/cli.mjs test --tier unit   # hoặc db | edge | e2e | all
node .github/scripts/test-env/cli.mjs stop
```

Quy trình đầy đủ, khóa cache, cô lập dữ liệu và bảo vệ Production:
[`docs/TEST_ENVIRONMENT.md`](docs/TEST_ENVIRONMENT.md).

## Môi trường

| Môi trường | Địa chỉ | Database | Cấu hình |
| --- | --- | --- | --- |
| production | https://thinhphat.pages.dev | Supabase (Singapore) | `web/.env.production` |
| staging | (chưa dựng) | Neon (Singapore) | khai báo khi dựng bản thử |

## Đưa lên bản chạy thật (CI/CD)

Mỗi lần đẩy code hoặc mở pull request, GitHub Actions chạy kiểm tra:
kiểm tra kiểu và build, quét lỗ hổng thư viện, kiểm thử database (chỉ khi có sửa `supabase/`), Edge Function, và kịch bản trình duyệt.

Khi code được đưa vào nhánh `main`, thêm 2 bước theo đúng thứ tự:

1. **Database và Edge Function**: đưa migration mới lên Supabase (chỉ thêm, không xóa dữ liệu), rồi đưa Edge Function lên.
2. **Giao diện**: chỉ đưa lên Cloudflare Pages sau bước 1, để giao diện mới không gọi cột hoặc hàm chưa tồn tại.

Cloudflare không tự dựng khi có code mới nữa; mọi lần đưa lên đều qua CI.
Nhánh phụ chỉ chạy kiểm tra, không đưa lên bản chạy thật.

## Dữ liệu, sao lưu và dự phòng

- **Sao lưu mỗi đêm (01:00 giờ Việt Nam)**: sao lưu dữ liệu từng nhà xe lên Google Drive của chính nhà xe đó (giữ 30 bản gần nhất), và sao chép toàn hệ thống sang Neon.
- **Khôi phục**: workflow "Khôi phục từ bản dự phòng Neon" chạy thủ công. Mặc định là diễn tập, không đụng bản thật; khi khôi phục thật phải nhập mã project Supabase mới.
- **Giá xăng dầu**: tự cập nhật lúc 08:00 và 15:00 hằng ngày, thêm 15:20 thứ Năm (giờ Việt Nam). Không đọc được giá thì giữ giá cũ.
- **Bản dự phòng trên máy Windows**: tệp "TMS trên máy tính" (trang Releases) chạy hệ thống dự phòng trên máy của nhà xe bằng Docker Desktop, lấy dữ liệu mới nhất từ Neon.

## Edge Functions

| Hàm | Việc |
| --- | --- |
| `admin-users` | Tạo tài khoản, đặt lại mật khẩu nhân viên |
| `app-install` | Tệp cài app và biểu tượng theo ảnh đại diện |
| `doc-reader` | AI đọc giấy tờ, điền sẵn các ô để người dùng kiểm tra |
| `doc-writer` | AI soạn / sửa văn bản, người soạn luôn xem lại trước khi lưu |
| `drive` | Lưu hồ sơ trên Google Drive của nhà xe |
| `fanpage` | Kết nối Fanpage Facebook, nhận tin nhắn / bình luận (có chữ ký), soạn và đăng bài, trả lời |
| `lenh` | Lưu lệnh vận chuyển đã đóng dấu, lái xe quét mã QR trên lệnh |
| `push` | Thông báo đẩy (Web Push) |
| `qr-login` | Đăng nhập máy tính bằng mã QR từ điện thoại |
| `support` | Báo sự cố từ màn hình đăng nhập |
| `tep` | Tệp của nhà xe (ảnh giấy tờ, chữ ký, logo…) |
| `youtube` | Tìm video cho mục Giải trí |
| `zalo` | Kết nối Zalo OA, gửi tin ZNS |

## Bộ icon AI (10 phong cách)

Toàn bộ artwork nằm trong repo, không phụ thuộc dịch vụ ngoài.

### Ảnh gốc 1024 px — 10 thư mục × 5 icon

`web/public/assets/icon-pack-artwork/original/<mã-bộ>/` chứa đúng 5 tệp PNG 1024×1024, RGBA, nền trong suốt:

| Tệp | Ý nghĩa | Glyph trong code |
| --- | --- | --- |
| `home.png` | Trang chủ | `home` |
| `ticket.png` | Vé | `ticket` |
| `bus.png` | Xe khách | `bus` |
| `analytics.png` | Báo cáo | `chart` |
| `settings.png` | Cài đặt | `settings` |

Mười thư mục: `ai-outline`, `ai-solid`, `ai-3d-realistic`, `ai-glassy-pastel`, `ai-chrome-3d`,
`ai-holographic`, `ai-liquid-glass`, `ai-sculpted-ceramic`, `ai-iridescent-titanium`, `ai-soft-clay-3d`.

### Tệp vector và bản raster theo cỡ

| Đường dẫn | Nội dung |
| --- | --- |
| `svg/<bộ>/<glyph>.svg` | 640 tệp SVG gốc, lưới 24×24, nền trong suốt (nguồn của mọi bản raster) |
| `png/{24,48,64,128,256}/<bộ>/<glyph>.png` | 3200 ảnh PNG xuất từ SVG |
| `original/<bộ>/{home,ticket,bus,analytics,settings}.png` | 50 ảnh gốc 1024 px (bàn giao chính thức) |
| `contact-sheets/<bộ>.png` | Bảng 8×8 của 64 glyph trong một bộ |
| `manifest.json` | Đường dẫn, dung lượng, sha256, số đo của từng tệp (3840 + 50) |
| `qa-report.json` / `qa-report.md` | 8 phép đo kỹ thuật, không tự kết luận đạt |
| `review/index.html` | Trang rà soát mở trực tiếp bằng trình duyệt |
| `tms-icon-artwork-v1.zip` | Gói bàn giao đầy đủ |

### Cách dùng trong giao diện

```tsx
import { PreviewIcon } from './components/IconPackArtwork';

<PreviewIcon pack="ai-chrome-3d" name="bus" size={24} />   // → original/ai-chrome-3d/bus.png
<PreviewIcon pack="ai-chrome-3d" name="settings" size={96} /> // → original/ai-chrome-3d/settings.png
```

- Mỗi icon AI là **một tệp PNG riêng**, tải trực tiếp — không cắt từ ảnh sprite tổng hợp,
  không dựng SVG thay artwork:
  - 5 icon chính → `original/<bộ>/{home,ticket,bus,analytics,settings}.png` (1024 px);
  - 59 glyph nghiệp vụ còn lại → `png/128/<bộ>/<glyph>.png`.
- `PreviewIcon` trả `null` khi bộ hoặc glyph không tồn tại.
- Đường dẫn do `web/src/lib/iconArtworkCatalog.ts` (tệp sinh tự động) cung cấp, gồm
  `iconArtworkOriginalSrc()`, `iconArtworkPngSrc()`, `iconArtworkFileSrc()`, `ICON_ARTWORK_CORE`.
- `node web/scripts/check-icons.mjs` chặn mọi thay đổi quay lại dùng sprite hoặc dùng SVG runtime.
- Đổi bộ cho tài khoản: màn hình **Cài đặt → 10 bộ icon AI**; lựa chọn lưu theo tài khoản.
- Mọi icon điều hướng đi qua `AppIcon`/`MenuIcon` nên đổi bộ là đổi toàn ứng dụng.

### Dựng lại artwork

```bash
cd web/icon-artwork
npm install
node build.mjs        # SVG + PNG + 50 ảnh gốc + bảng kiểm định + manifest + báo cáo + zip
```

Chi tiết pipeline và 10 chất liệu: [`web/icon-artwork/README.md`](web/icon-artwork/README.md),
tiêu chí nghiệm thu: [`docs/AI_ICON_ARTWORK_ACCEPTANCE.md`](docs/AI_ICON_ARTWORK_ACCEPTANCE.md).

## Bảo mật và khóa bí mật

- Khóa bí mật (`service_role`, mật khẩu database, chuỗi kết nối Neon, khóa API) **không bao giờ** nằm trong code hay trong trình duyệt. Chỉ đặt trong GitHub Secrets, Supabase hoặc Cloudflare.
- CI có bước quét để chặn khóa bị lộ trong kho code.
- Tên các secret trên GitHub (chỉ tên, không có giá trị): `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `CLOUDFLARE_API_TOKEN`, `NEON_DATABASE_URL`, `AI_PROVIDERS`, `YOUTUBE_API_KEY`. Khi khôi phục thêm: `NEW_SUPABASE_DB_PASSWORD`, `RECOVERY_OWNER_PHONE`, `RECOVERY_OWNER_PASSWORD`.
- Một số khóa đặt trên Supabase, không ở GitHub (ví dụ `ZALO_APP_ID`, `ZALO_APP_SECRET`).

## Cấu hình và đổi máy chủ

- Giao diện đọc cấu hình từ các biến `VITE_*` (qua `web/src/config.ts`). Đây là giá trị công khai, xem mẫu ở `web/.env.example`.
- Đổi máy chủ Supabase cần sửa: `web/.env.production`, và mã project + vùng (`SUPABASE_PROJECT_REF`, `SUPABASE_REGION`) trong các workflow `ci.yml`, `gia-dau.yml`, `sao-luu-dem.yml`, `chan-doan-tep.yml`.

## Tài liệu và lộ trình

- [`docs/README.md`](docs/README.md): thiết kế Giai đoạn 1 (đã duyệt 14/11/2026) và tiến độ các giai đoạn.
- [`supabase/README.md`](supabase/README.md): quy tắc đặt tên và viết migration.
- [`CLAUDE.md`](CLAUDE.md): quy tắc bắt buộc (đa nhà xe, phân quyền, ghế và tiền, chất lượng).
