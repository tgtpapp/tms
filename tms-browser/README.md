# TMS Browser – Local Agent (đọc lịch VeXeRe, giai đoạn 1)

Dịch vụ cục bộ chạy trên máy văn phòng. Điều khiển một Chromium đi kèm (không dùng Chrome người dùng tự cài), đăng nhập VeXeRe trong hồ sơ riêng của từng nhà xe, chọn đúng ngày trên **Điều hành xe**, đọc lịch và trả snapshot có kiểm chứng.

> **Trạng thái:** giai đoạn 1 *chỉ đọc*. Đã có Local Agent, adapter VeXeRe và bộ kiểm thử. **Chưa có** ứng dụng Desktop Windows, bộ cài, tự cập nhật, và tích hợp màn hình TMS Web. Các phần này cần quyết định của chủ hệ thống (xem mục 7).

Tiện ích Chrome `extension/vexere-tab-reader` và luồng `doc_lich_tab` / `lam_moi_tab` **không bị thay đổi**. TMS Browser là đường song song, chưa thay thế.

## 1. Kiến trúc

```
TMS Web (origin được phép)
   │  lệnh có chữ ký HMAC (device, timestamp, nonce)
   ▼
Local Agent  ── 127.0.0.1:47821 (chỉ loopback) ──┐
   │  hàng đợi lệnh tuần tự, một tab VeXeRe      │
   ▼                                              │
VexereAdapter  (Playwright-core → Chromium)       │
   │  hồ sơ riêng: data/profiles/<tenantId>/      │
   ▼                                              │
nhaxe.vexere.com/bus-management-ver2  (đã đăng nhập bởi người dùng)
```

| File | Vai trò |
|---|---|
| `src/agent.ts` | HTTP API loopback, kiểm tra origin, xác thực, hàng đợi lệnh, khôi phục khi trình duyệt đóng |
| `src/security.ts` | HMAC-SHA256, chống phát lại (nonce), lệch đồng hồ ≤ 60 giây, che dữ liệu nhạy cảm khi ghi log |
| `src/browser.ts` | Khởi chạy Chromium theo từng nhà xe (hồ sơ riêng, quyền thư mục 0700) |
| `src/vexereAdapter.ts` | Tìm tab đúng đường dẫn, chọn ngày, xác minh ngày trên giao diện, chờ bảng ổn định, đọc và kiểm tra |
| `src/tableParser.ts` | Ánh xạ cột theo tiêu đề tiếng Việt (không theo vị trí); thiếu cột bắt buộc thì báo lỗi |
| `src/snapshot.ts` | Kiểm tra snapshot (đúng tenant, đúng ngày, không trùng mã, đủ chế độ Tất cả tuyến); đối chiếu với lịch TMS |
| `src/dates.ts` | Xử lý ngày, tháng/năm, múi giờ Việt Nam (UTC+7) |
| `src/errors.ts` | Mã lỗi thống nhất, mỗi mã có thông báo và hướng xử lý tiếng Việt |
| `src/pair.ts` | Ghép nối và thu hồi thiết bị (CLI) |

## 2. Nguyên tắc đọc lịch

- Không đoán ngày từ nội dung bảng. Không click theo tọa độ. Không đổi biến JavaScript thay cho thao tác giao diện.
- Sau khi chọn ngày, đọc lại ô ngày. Nếu khác ngày yêu cầu thì dừng với `VEXERE_DATE_MISMATCH`.
- Sau khi bảng ổn định (không còn loading, số dòng không đổi qua hai lần kiểm tra), **kiểm tra lại ngày** trước khi đọc, để không gắn dữ liệu cũ với ngày mới.
- Snapshot luôn mang `date`, `readAt`, `source` (host + path, **không** có query), `allRoutes`. Không trả snapshot trùng mã hoặc thiếu trường.
- Chỉ đọc tab có host và đường dẫn của VeXeRe. Không đọc tab khác.
- Nếu tab cùng host đang ở trang đăng nhập: báo `VEXERE_SESSION_EXPIRED`. Người dùng tự đăng nhập; agent không nhập mật khẩu, không vượt CAPTCHA/MFA.

## 3. Bảo mật

- Agent chỉ bind `127.0.0.1`; từ chối bind địa chỉ khác.
- Chỉ các origin trong `TMS_ALLOWED_ORIGINS` được gọi (so khớp chính xác). Origin lạ bị 403, không có `Access-Control-Allow-Origin: *`.
- Mỗi lệnh ký HMAC-SHA256 trên `method | path | timestamp | nonce | sha256(body)`. Sai chữ ký → 401.
- Chống phát lại bằng nonce; lệch đồng hồ > 60 giây bị từ chối.
- Tenant được lấy **từ thiết bị đã ghép nối**, không từ payload. Thiết bị tenant B không thể đọc phiên tenant A.
- Chữ ký được kiểm tra trước trạng thái thu hồi, để người không có secret không dò được deviceId.
- Thu hồi: `node dist/src/pair.js --revoke <deviceId>`.
- Cookie/token/mật khẩu/secret không xuất hiện trong log (`redactForLog`).
- Hồ sơ trình duyệt tách theo nhà xe, không chia sẻ cookie.
- **Hạn chế đã biết:** `devices.json` lưu secret ở dạng văn bản, quyền 0600 trên Linux. Trên Windows cần bảo vệ bằng DPAPI hoặc Credential Manager trước khi triển khai thật (chưa làm).

## 4. Cài đặt và chạy (dành cho người phát triển)

Yêu cầu: Node.js ≥ 20. Khi chạy trên Linux không có thư viện hệ thống đầy đủ, xem mục 6.

```bash
cd tms-browser
npm install
export TMS_ALLOWED_ORIGINS=https://thinhphat.pages.dev
export TMS_BROWSER_DATA_DIR=./data
# Ghép nối một nhà xe (secret chỉ in một lần):
node dist/src/pair.js <tenantUUID> 
npm run build
node dist/src/index.js
```

Biến môi trường:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `TMS_ALLOWED_ORIGINS` | (bắt buộc) | Danh sách origin TMS, cách nhau bằng dấu phẩy, phải là https (trừ localhost) |
| `TMS_AGENT_PORT` | `47821` | Cổng loopback |
| `TMS_BROWSER_DATA_DIR` | `./data` | Thư mục chứa `devices.json` và hồ sơ trình duyệt |
| `TMS_CHROMIUM_PATH` | Chromium đi kèm | Đường dẫn Chromium (dùng khi đóng gói hoặc kiểm thử) |
| `TMS_HEADLESS` | `1` | Đặt `0` để thấy cửa sổ khi người dùng cần đăng nhập VeXeRe |

## 5. Kiểm thử

```bash
npm test   # build + toàn bộ test (đơn vị và DOM)
```

Kết quả đo được trong sandbox (2026-12-19): **49/49 đạt**.

- **Đơn vị (37 test):** chữ ký, phát lại, lệch giờ, thu hồi, origin, che log; ngày, múi giờ, năm nhuận; ánh xạ cột và bỏ dòng tổng; validate và diff snapshot; agent với trình duyệt giả (cách ly tenant, khởi động lại khi Chromium đóng, xử lý tuần tự, từ chối origin lạ, health chỉ loopback).
- **DOM (12 test, Chromium thật, trang mô phỏng):** chọn 19/12/2026 và đọc đủ chuyến; chuyển tháng tới (5/1/2027) và lùi nhiều bước (10/9/2026); không có bộ chọn ngày; giao diện hiển thị ngày khác; dữ liệu tải chậm; thiếu bảng; đổi cấu trúc cột; trùng chuyến; phiên hết hạn; chưa mở VeXeRe; nhà xe khác không dùng được phiên; ngày không có chuyến.

**Đây là trang mô phỏng, không phải VeXeRe thật.** Các bộ chọn trong `vexereAdapter.ts` dựa trên thuộc tính ngữ nghĩa (aria-label, type=date, role=dialog/gridcell, thead). Chúng **chưa được kiểm chứng** trên giao diện VeXeRe thật, vì sandbox không truy cập được `nhaxe.vexere.com` và không có tài khoản VeXeRe.

Chưa kiểm thử: mất mạng giữa lúc đọc (chưa có môi trường mô phỏng mạng), Chromium treo thật (chỉ mô phỏng đóng), Local Agent bị tắt đột ngột giữa lệnh, chạy trên Windows.

## 6. Môi trường sandbox (ghi chú cho người chạy test)

Chromium tải từ CDN Playwright bị chặn trong sandbox. Để chạy DOM test, dùng bản đóng gói qua npm (`@sparticuz/chromium`) và trỏ thư viện hệ thống:

```bash
export TMS_CHROMIUM_PATH=/tmp/chromium
export LD_LIBRARY_PATH=/tmp/al2x/lib:/tmp/al2x/lib64:/tmp/al2023x/lib:/tmp/al2023x/lib64
npm test
```

Nếu không đặt `TMS_CHROMIUM_PATH`, các test DOM được bỏ qua (skip) và ghi rõ trong kết quả.

## 7. Phần chưa làm và cần quyết định

1. **Ứng dụng Desktop Windows và bộ cài.** Chưa làm. Đây là khối lớn cần chọn công nghệ (Electron + Playwright hoặc Node + đóng gói). Không thể build bộ cài Windows trong sandbox Linux này.
2. **Tự cập nhật có kiểm soát.** Chưa làm. Cần kênh phát hành và chữ ký số.
3. **Tích hợp TMS Web.** Chưa làm. Cần quyết định kênh lệnh: (a) TMS gọi thẳng `localhost` (yêu cầu máy văn phòng nhận kết nối từ trình duyệt, cần kiểm tra Private Network Access); hoặc (b) hàng đợi qua Supabase như tiện ích Chrome hiện tại (không mở cổng, nhưng cần migration mới, và CLAUDE.md yêu cầu chủ đầu tư duyệt thay đổi phân quyền). Migration và bảng thiết bị **chưa được tạo** vì chưa có phê duyệt.
4. **Đồng bộ ghi vào TMS.** Giai đoạn này chỉ đọc. `diffAgainstTms` tạo bản xem trước; việc ghi phải đi qua RPC có sẵn sau khi người có quyền xác nhận.
5. **Bảo vệ secret trên Windows** (DPAPI).
6. **Hướng dẫn cài đặt, khôi phục, gỡ cài đặt cho người dùng cuối** và quy trình phát hành phiên bản: chưa viết, vì phụ thuộc bộ cài.
7. **Kiểm thử trên VeXeRe thật:** cần máy văn phòng và tài khoản thật. Người vận hành thực hiện và báo kết quả.
8. **Chưa đưa vào CI.** Không thêm workflow để tránh thay đổi cấu hình CI/deploy khi chưa được duyệt.

## 8. Luồng cũ

Tiện ích Chrome `extension/vexere-tab-reader` không được sửa trong thay đổi này. Chạy `cd web && npm run test:extension:vexere` để xác nhận vẫn đạt (xem báo cáo cuối).
