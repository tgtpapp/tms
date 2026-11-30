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

Kiểm thử database và Edge Function (cần Docker và Supabase CLI 3.2.0):

```bash
supabase start            # khởi động Supabase trên máy
supabase test db          # kiểm thử phân quyền, cách ly nhà xe
deno test supabase/tests/unit/
```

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
| `lenh` | Lưu lệnh vận chuyển đã đóng dấu, lái xe quét mã QR trên lệnh |
| `push` | Thông báo đẩy (Web Push) |
| `qr-login` | Đăng nhập máy tính bằng mã QR từ điện thoại |
| `support` | Báo sự cố từ màn hình đăng nhập |
| `tep` | Tệp của nhà xe (ảnh giấy tờ, chữ ký, logo…) |
| `youtube` | Tìm video cho mục Giải trí |
| `zalo` | Kết nối Zalo OA, gửi tin ZNS |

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
