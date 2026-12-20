# TMS Browser – Desktop Windows + Local Agent (đọc lịch VeXeRe, giai đoạn 1)

Ứng dụng Desktop (Electron) chạy trên máy văn phòng Windows. Ứng dụng khởi động Local Agent và một Chromium đi kèm (Playwright) để mở **Điều hành xe VeXeRe**, chọn ngày, xác minh ngày và đọc lịch. Giai đoạn 1 **chỉ đọc**; không ghi vào lịch TMS.

> **Bằng chứng CI (commit `220a4a1`):** workflow `TMS Browser – Windows build` (run 50467225935) **thành công** trên windows-latest: typecheck, test DOM với Chromium, đóng gói NSIS, artifact `TMS-Browser-Setup` (~260 MB). Artifact chưa được chạy trên máy Windows thật.
>
> **Trạng thái kiểm chứng:** xem mục 7. Bộ cài Windows được build trên GitHub Actions (xem `.github/workflows/tms-browser-windows.yml`). Chưa có người kiểm thử trên máy Windows văn phòng với tài khoản VeXeRe thật. Các bộ chọn DOM chưa được xác nhận trên VeXeRe thật.

Tiện ích Chrome `extension/vexere-tab-reader` và luồng `doc_lich_tab` / `lam_moi_tab` **không bị thay đổi**. Đây là đường song song, dự phòng.

## 1. Kiến trúc

```
Máy văn phòng Windows
├─ TMS Browser (Electron)          giao diện, khay hệ thống, hộp thoại chấp thuận, nhật ký
│   └─ Local Agent (cùng tiến trình Node)
│        ├─ API 127.0.0.1:47821    chỉ loopback; Origin + Bearer token + header X-TMS-Client
│        └─ Chromium đi kèm        hồ sơ riêng theo nhà xe → nhaxe.vexere.com/bus-management-ver2
TMS Web (https://thinhphat.pages.dev)
   1. POST /v1/session (tenantId)  → agent hiện hộp thoại "Cho phép?" trên máy văn phòng
   2. Nhận token ngắn hạn (15 phút), gắn với đúng origin đã chấp thuận
   3. POST /v1/command  Authorization: Bearer <token>
```

| File | Vai trò |
|---|---|
| `desktop/main.ts` | Cửa sổ, khay, hộp thoại chấp thuận (native), giám sát và tự khởi động lại agent (2s, 5s, 15s, 30s), khởi động cùng Windows theo lựa chọn bật/tắt của người dùng, single instance |
| `desktop/preload.ts` | Cầu nối có kiểm soát (contextIsolation + sandbox), chỉ phơi các hàm được liệt kê; cửa sổ chặn điều hướng/redirect ra ngoài renderer và popup; mọi IPC xác minh đúng main-frame tệp cục bộ; cửa sổ chính chặn điều hướng/redirect ra ngoài tệp renderer cục bộ và từ chối popup |
| `desktop/renderer/` | Giao diện: trạng thái, cấu hình nhà xe, VeXeRe, nhật ký, cài đặt |
| `desktop/chromium.ts` | Tìm Chromium đi kèm trong `resources/browsers` (không dùng Chrome người dùng cài) |
| `src/agent.ts` | API localhost, kiểm tra Origin, phiên, lệnh trong danh sách, hàng đợi tuần tự |
| `src/session.ts` | Token phiên ngắn hạn, cổng chấp thuận (một hộp thoại tại một thời điểm, giới hạn 5 yêu cầu/phút, hết 60 giây thì từ chối) |
| `src/vexereAdapter.ts` | Tìm tab đúng đường dẫn, chọn ngày, xác minh ngày trên giao diện, chờ bảng ổn định, kiểm tra lại ngày |
| `src/snapshot.ts`, `src/tableParser.ts`, `src/dates.ts` | Kiểm tra snapshot, ánh xạ cột tiếng Việt, xử lý ngày (UTC+7) |
| `src/logger.ts` | Nhật ký JSON, che cookie/token/khóa, xoay vòng 5 MB × 3 file |
| `src/config.ts` | Cấu hình máy (mã nhà xe, origin TMS, cổng), kiểm tra https và định dạng |

## 2. Bảo mật

- **Không có secret dài hạn trong trình duyệt TMS.** TMS chỉ nhận token phiên ngắn hạn (15 phút), chỉ lưu hash trong bộ nhớ agent, và token hết hiệu lực khi agent khởi động lại.
- **Người dùng trên máy phải chấp thuận.** Hộp thoại do Electron hiển thị, không do trang web điều khiển. Mặc định là Từ chối. Hết 60 giây không trả lời thì coi như từ chối.
- **Origin khớp chính xác** với danh sách cấu hình (ví dụ `https://thinhphat.pages.dev`). Token gắn với origin đã chấp thuận; origin khác không dùng được token.
- **CORS và CSRF:** mọi yêu cầu phải có header `X-TMS-Client: web`. Header này buộc trình duyệt gửi preflight, nên form hay yêu cầu đơn giản từ trang lạ không gửi được lệnh. Không có `Access-Control-Allow-Origin: *`.
- **Private Network Access (Chrome):** trang HTTPS gọi `http://127.0.0.1` cần Chrome/Edge trả `Access-Control-Allow-Private-Network: true`. Agent chỉ trả header này cho origin đã cấu hình. Chrome có thể hiện hộp thoại "truy cập thiết bị trong mạng nội bộ" lần đầu; người dùng cần chọn Cho phép. **Chưa kiểm chứng trên Chrome Windows thật.**
- **Cổng chỉ bind 127.0.0.1.** Không mở ra mạng.
- **Lệnh nằm trong danh sách:** `status`, `open_vexere`, `read_calendar`, `diagnose`. Tenant lấy từ cấu hình máy; payload gửi tenant khác bị từ chối.
- **Cách ly tenant:** hồ sơ Chromium riêng theo mã nhà xe; agent chỉ phục vụ một nhà xe cho mỗi máy.
- **Không lưu mật khẩu VeXeRe.** Người dùng đăng nhập trực tiếp trong cửa sổ Chromium.
- **Thu hồi:** nút "Thu hồi phiên TMS" hủy mọi token ngay.

## 3. Đọc lịch VeXeRe

- Không đoán ngày từ nội dung bảng. Không click theo tọa độ.
- Sau khi chọn ngày, đọc lại ô ngày. Khác ngày yêu cầu thì dừng với `VEXERE_DATE_MISMATCH`.
- Sau khi bảng ổn định (không còn loading, số dòng không đổi qua 2 lần kiểm tra), **kiểm tra lại ngày** trước khi đọc.
- Snapshot có `date`, `readAt`, `source` (host + path, không có query), `allRoutes`.
- Trang đăng nhập cùng host → `VEXERE_SESSION_EXPIRED`. Agent không nhập mật khẩu, không vượt CAPTCHA/MFA.
- Nếu VeXeRe đổi giao diện, lỗi báo đúng bộ phận không tìm thấy; nút "Kiểm tra kết nối" và "Xuất nhật ký chẩn đoán" giúp thu thập bằng chứng.

## 4. Cài đặt và chạy

### Người dùng văn phòng (bản cài)
1. Chạy `TMS-Browser-Setup-<phiên bản>.exe` (lấy từ artifact của workflow hoặc kênh phát hành nội bộ).
2. Mở TMS Browser, nhập **mã nhà xe** (UUID từ TMS), lưu cấu hình.
3. Bấm **Mở VeXeRe**, đăng nhập trong cửa sổ Chromium.
4. Mở TMS trong trình duyệt, bấm kết nối; trên TMS Browser chọn **Cho phép**.
5. Chọn ngày, bấm **Đọc lịch**. Kiểm tra dòng "Đã xác minh ngày …" trước khi dùng dữ liệu.

Gỡ cài đặt: Cài đặt Windows → Ứng dụng → TMS Browser → Gỡ. Nhật ký và hồ sơ trình duyệt nằm trong `%APPDATA%\TMS Browser\data` (xóa thủ công nếu cần).

### Nhà phát triển
```bash
cd tms-browser
npm ci
npm run icons          # tạo build/icon.png và icon.ico
npm test               # build + 56 test (đơn vị và DOM; DOM cần TMS_CHROMIUM_PATH)
npm run build          # biên dịch dist/ (kèm giao diện)
npx electron .         # chạy thử (cần Electron đã cài đủ binary)
```

Biến môi trường (chế độ dòng lệnh `node dist/src/index.js`): `TMS_BROWSER_DATA_DIR`, `TMS_CHROMIUM_PATH`, `TMS_HEADLESS`. Chế độ này từ chối mọi yêu cầu phiên vì không có người chấp thuận.

## 5. Đóng gói Windows

- Workflow `.github/workflows/tms-browser-windows.yml` chạy trên `windows-latest`: cài dependency, typecheck, tải Chromium đi kèm, chạy test, đóng gói NSIS (`electron-builder --win nsis --x64`), đăng artifact `TMS-Browser-Setup` (lưu 14 ngày).
- Workflow **không** publish release, không dùng secret Production, không deploy.
- Bộ cài **chưa ký số**. Windows SmartScreen sẽ cảnh báo. Ký số cần chứng chỉ do chủ hệ thống cung cấp.

## 6. Kiểm thử

Trong sandbox Linux (đã chạy được): **56/56 test đạt**.
- Đơn vị: bảo mật và token phiên, cổng chấp thuận, cấu hình, ngày, ánh xạ cột, snapshot, nhật ký, tìm Chromium đi kèm, agent (luồng đầy đủ, từ chối, cách ly tenant, khởi động lại khi trình duyệt đóng, hàng đợi, HTTP, PNA, cổng bị chiếm).
- DOM (Chromium thật trên trang mô phỏng): chọn ngày/chuyển tháng, ngày sai, dữ liệu chậm, thiếu bảng, đổi cột, trùng chuyến, phiên hết hạn cả khi URL còn là lịch lẫn khi chuyển sang `/dang-nhap`, phân trang, bộ lọc tuyến, ngày không có chuyến; bổ sung tình huống VeXeRe thay toàn bộ node `<table>` khi hai ngày có nội dung giống hệt nhau. **Đây là trang mô phỏng, không phải VeXeRe thật.**
- Giao diện: đã chụp ảnh kiểm tra bố cục trên Chromium với API giả lập.
- CI Windows: test (56/56) và đóng gói NSIS đều xanh trên windows-latest. Lần chạy đầu thất bại do lỗi thật trên Windows (đường dẫn `file://` trong script build), đã sửa.

**Không thể chạy trong sandbox:** Electron (binary tải từ GitHub Releases, bị chặn), electron-builder/NSIS, Windows, Chrome Windows, VeXeRe thật.

## 7. Chưa kiểm chứng và giới hạn

1. **Người kiểm thử tại văn phòng** chưa chạy. Cần: cài mới trên Windows, kết nối TMS Web, mở đúng trang, chọn nhiều ngày (kể cả ngày cũ), đối chiếu từng ngày với màn hình VeXeRe.
2. **Bộ chọn DOM** chưa được xác nhận trên VeXeRe thật. Không coi là đã kiểm chứng cho đến khi người kiểm thử báo kết quả với bằng chứng.
3. **Chrome Private Network Access (PNA) và hộp thoại quyền mạng nội bộ** đã kiểm chứng trên Chromium 131 (Linux, sandbox) bằng trang HTTPS giả lập: origin cấu hình được phép, origin lạ và origin chưa cấu hình bị chặn (không có ACAO). **Chưa kiểm chứng** trên Chrome/Edge Windows phiên bản mới, nơi có thể hiện hộp hỏi quyền mạng cục bộ.
4. **Tích hợp TMS Web** đã có trong `web/` (menu Điều hành → Thao tác → TMS Browser (VeXeRe)): ghép nối, kiểm tra kết nối, mở VeXeRe, chọn ngày, đọc và xác minh ngày. Chưa kiểm thử end-to-end với TMS Web thật (cần đăng nhập Supabase và máy Windows văn phòng).
5. **Đồng bộ ghi vào TMS:** nút "Đồng bộ" bị khóa. Giai đoạn 1 chỉ đọc.
6. **Tự cập nhật** chưa làm: cần chữ ký số và quyết định kênh phát hành.
7. **Mất mạng giữa lúc đọc, Chromium treo thật, Agent bị tắt đột ngột** chưa kiểm thử.
8. **Secret của hồ sơ:** không có secret dài hạn, nên không cần DPAPI cho token. Hồ sơ Chromium và nhật ký chứa cookie phiên VeXeRe trên máy; cần ghi nhận rủi ro này với chủ hệ thống (ai có quyền truy cập máy).
9. **Hướng dẫn và checklist** nằm trong `docs/` (xem mục 8). Checklist ở trạng thái **Chưa đạt**: chưa có người thử.

## 8. Tài liệu và tích hợp TMS Web

- `docs/HUONG-DAN-CAI-DAT.md`: cài đặt, kết nối TMS Web, mở VeXeRe, đọc lịch, xuất nhật ký chẩn đoán (cho nhân viên văn phòng).
- `docs/CHECKLIST-NGHIEM-THU.md`: checklist nghiệm thu trên máy Windows văn phòng với VeXeRe thật. Mỗi bước ghi Đạt / Không đạt / Chưa thử kèm kết quả thực tế.

**Tích hợp web** (`web/src/lib/tmsBrowserAgent.ts`, `web/src/components/TmsBrowserPanel.tsx`):
- Client chỉ gọi `http://127.0.0.1:47821` (hàm `normalizeAgentUrl` từ chối mọi địa chỉ khác). Token phiên chỉ giữ trong bộ nhớ, không lưu localStorage, không gửi `credentials`.
- CSP `connect-src` trong `web/vite.config.ts` chỉ thêm đúng origin loopback này; không tắt CSP, không tắt cơ chế bảo vệ trình duyệt.
- `upgrade-insecure-requests` không nâng cấp `http://127.0.0.1` (đã kiểm chứng trong Chromium).
- Cấu hình: `VITE_TMS_BROWSER=0` để tắt nút; `VITE_TMS_BROWSER_AGENT_URL` chỉ nhận `http://127.0.0.1:<cổng>` hợp lệ. CSP production lấy đúng origin loopback từ biến này (chỉ IP 127.0.0.1 và cổng 1024–65535); cổng lưu trong TMS Browser trên máy phải trùng với cổng đã dùng khi build/deploy TMS Web. Mặc định là `47821`.
- Giai đoạn 1 chỉ đọc: màn hình không ghi lịch TMS.

**Origin TMS được phép** trên máy (`allowedOrigins`) mặc định là `https://thinhphat.pages.dev`, **chưa xác nhận** là địa chỉ production. Khi thử trên môi trường khác, phải thêm origin đó vào cấu hình máy; không thêm origin lạ.


## 9. Đăng nhập và quản lý phiên VeXeRe

- Đường dẫn Điều hành xe cố định: `https://nhaxe.vexere.com/bus-management-ver2`.
- TMS Browser mở trang này trong hồ sơ Chromium riêng của nhà xe. Nhân viên tự đăng nhập trực tiếp trên trang VeXeRe; ứng dụng **không có ô nhập mật khẩu, không thu thập và không lưu mật khẩu**.
- Cookie/phiên đăng nhập được VeXeRe lưu trong hồ sơ Chromium cục bộ để người dùng không phải đăng nhập lại mỗi lần mở. Người có quyền truy cập tài khoản Windows có thể có khả năng truy cập hồ sơ này; cần khóa máy và phân quyền Windows phù hợp.
- Màn hình Desktop hiển thị đường dẫn VeXeRe, trạng thái phiên sau khi kiểm tra, và hướng dẫn đăng nhập lại khi phát hiện trang đăng nhập. Việc đọc được lịch mới xác nhận phiên có quyền truy cập chức năng Điều hành.
- Nhận diện phiên dựa trên URL đăng nhập hoặc biểu mẫu có ô mật khẩu hiển thị; không đọc giá trị username/password. Bộ nhận diện này cần được xác minh trên giao diện VeXeRe thật trước nghiệm thu.
