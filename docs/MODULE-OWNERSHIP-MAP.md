# Bản đồ sở hữu module và Shared Core

> Nguồn chuẩn: `CLAUDE.md` mục 7A, 7B, 12, 19, 20; `docs/MODULE-REGISTRY.md`; đối chiếu mã nguồn `main`.
> Bản đồ này xác định **chủ sở hữu chức năng** và các đường dẫn đầu mối hiện có. Repo hiện chưa tách vật lý thành 20 thư mục module; một số màn hình, migration và thư viện đang trộn nhiều nghiệp vụ. Không được dùng glob rộng để suy ra quyền sở hữu.
> Quy tắc an toàn: đường dẫn chưa phân loại hoặc có nhiều chủ sở hữu phải vào scope `shared/unknown` và kích hoạt kiểm tra bảo thủ; tuyệt đối không bỏ qua kiểm tra vì chưa rõ owner.

## 1. Các ứng dụng và lớp nền

| Scope | Ứng dụng/lớp | Entrypoint hiện tại | Ranh giới |
|---|---|---|---|
| TMS tenant | Ứng dụng nghiệp vụ nhà xe | `web/index.html` → `web/src/main.tsx` → `web/src/App.tsx` → `TenantShell.tsx` | Dữ liệu vận hành theo tenant; tenant context + RLS/RBAC |
| Super Admin | Cổng quản trị nền tảng | `web/admin.html` → `web/src/admin.tsx` → `SuperAdminControlCenter.tsx` | Metadata nền tảng; không đọc/sửa dữ liệu nghiệp vụ tenant |
| Shared Database/Integration | Supabase schema, RPC, RLS, triggers, Edge contracts | `supabase/**` | Lớp dữ liệu dùng chung; phải đánh giá tác động từng app/module |
| Shared Core | Auth/config/runtime primitives/UI primitives/build/test tooling | Các đường dẫn ở mục 4 | Chỉ kích hoạt consumer được khai báo; unknown thì fallback an toàn |
| Shared CI | GitHub Actions, classifier, scripts kiểm thử/đóng gói/deploy | `.github/**`, cấu hình build/test gốc | Không thuộc Mxx hoặc SAxx |

**Phát hiện kiến trúc cần lưu ý:** `web/src/admin.tsx` là entrypoint Super Admin riêng, nhưng `web/src/App.tsx` cũng import `SuperAdminControlCenter` và có nhánh `platform`. Hai app có output build riêng trong Vite (`dist`, `dist-admin`) nhưng còn dùng chung package, TypeScript project, config, thư viện Supabase và một phần source. Vì vậy không thể chỉ lọc theo `web/src/**`; cần tách dependency/build ownership thực tế trước khi cho phép skip.

## 2. Bản đồ M01–M10 (TMS tenant)

| Mã | Chủ sở hữu nghiệp vụ | Entrypoint/màn hình chính hiện có | Components/libs đầu mối | Test/DB evidence hiện có |
|---|---|---|---|---|
| **M01** | Nhân sự: nhân viên, tài xế/phụ xe, hồ sơ cá nhân, hợp đồng lao động, nghỉ phép, chấm công, lương/hồ sơ nhân sự | `screens/Staff.tsx`, `Driver.tsx`, `Labor.tsx`, `Timesheet.tsx` | `StaffContracts`, `StaffLeave`, `StaffOverview`, `StaffSignature`, `StaffAvatar`; `staffCv`, `staffRoles`, `laborContract`, `laborRules`, `laborText`, `timesheet`, `leavePaper`, `resignation` | `07_nhan_su`, `17_app_lai_xe`, `28_bhxh_luong_thang`, `29_hop_dong_lao_dong`, `32_bang_cham_cong`, `47_nghi_phep`, `44_phieu_luong_chu_ky` |
| **M02** | Phương tiện: danh mục xe, hồ sơ xe, giấy tờ, số km, đội xe, thuê/cho thuê xe | Route chính xác nhận trong `TenantShell`: `screens/Vehicles.tsx`, `VehicleKm.tsx`; `VehicleList.tsx` là file liên quan cần xác minh caller | `VehicleProfile`, `VehicleLeases`, `MyCarPapers`; `vehicleLease`, `vehicleDocArchive`, `vehicleDocPlan`, `kmImport` | `05_loai_xe_so_do_ghe`, `06_xe_giay_to`, `24_ly_lich_phuong_tien`, các test km/thuê xe liên quan |
| **M03** | Điều hành vận tải: tuyến/điểm dừng, lịch/chuyến, phân công xe/lái, lệnh vận chuyển, định vị, trung chuyển, an toàn ATGT | Route chính xác nhận trong `TenantShell`: `screens/Trips.tsx`, `Routes.tsx`, `LiveMap.tsx`, `Safety.tsx`; `Transfers.tsx` và `LenhUpload.tsx` là file liên quan, chưa xác nhận route đang hoạt động | `DispatchBoard`, `DispatchPapers`, `TransportOrder`, `TripTracking`, `RouteCards`, `ScheduleImport`; `tripAssignment`, `routes`, `tripColor`, `safety`, `geo`, `scheduleImport` | `04_tuyen_gia_ve`, `09_lich_chay_chuyen`, `10_lenh_van_chuyen`, `16_lich_chay_theo_tuyen`, `18_trung_chuyen`, `33_giam_sat_atgt`, `70_lenh_mo_tab_tu_xa` |
| **M04** | Kinh doanh: bán vé, kho ghế/giá, hàng hóa/gửi hàng, hợp đồng vận chuyển, đặt cọc, đổi/hủy/hoàn, giao dịch | Route chính xác nhận trong `TenantShell`: `screens/Sell.tsx`, `Parcels.tsx`, `Charters.tsx`; `Fares.tsx` là file liên quan, cần xác minh caller | `TicketPrint`, `ParcelSlip`, `CharterPrint`, `ContractEditor`, `SeatIcon`, `TransferQR`; `receipt`, `vietqr`, `seatNames`, `businessDraft` | `11_ban_ve_quay`, `19_gui_hang`, `20_hop_dong`, `43_ve_coc`, các test hoàn/đổi vé và idempotency |
| **M05** | Bảo dưỡng – nhiên liệu: sửa chữa, kế hoạch bảo dưỡng, phiếu nhiên liệu, định mức và chi phí vận hành | `screens/Repairs.tsx`, `Fuel.tsx` | `MaintPapers`, `RepairPrint`, `FuelReport`, `FuelReportAlert`, `FuelSlip`, `FuelPriceAlert`; `maintenance`, `maintForms`, `maintYear`, `fuel`, `fuelMarket`, `fuelPhoto` | `34_gia_dau`, `35_lai_xe_bao_do_dau`, `56_bao_duong_bien_ban` |
| **M06** | Văn bản – hồ sơ: soạn/quản lý văn bản, scan/OCR, lưu trữ hồ sơ, tệp và xuất/đọc tài liệu | `screens/Docs.tsx`, `Archive.tsx`, `Scan.tsx` | `Documents`, `DocViewer`, `FilePreview`, `ArchivePanel`, `WordEditor`; `documents`, `docTypes`, `docHeader`, `docSheet`, `docx`, `pdfMaker`, `pdfRender`, `pdfImages`, `dataArchive`, `fileStore` | `23_luu_tru_ho_so`, `27_van_ban`, `45_tep_tren_drive`, `62_giay_xac_nhan`, `63_xoa_van_ban`, `64_giam_doc_cccd_van_ban` |
| **M07** | Quản trị tenant: người dùng, vai trò, phân quyền, cấu hình nhà xe, chi nhánh/phòng vé, thiết bị và nhật ký tenant | `screens/Users.tsx`, `Roles.tsx`, `Settings.tsx`, `Branches.tsx`, `Audit.tsx`, `Account.tsx` | `PermMatrix`, `BranchCameras`, `MyDevices`, `DeviceGate`; `permissions`, `login`, `device`, `support` (phần quyền/tenant) | `01_phan_quyen_nha_xe`, `02_quyen_tuong_minh`, `30_phan_quyen_o`, `31_quyen_rieng_tung_nguoi`, `46_thiet_bi_dang_nhap`, `65_ma_quyen_cu`, `110_camera_phong_ve` |
| **M08** | Giới thiệu nhà xe: hồ sơ doanh nghiệp công khai, banner, thư viện ảnh, nội dung giới thiệu, infographic | Route chính xác nhận trong `TenantShell`: `screens/GioiThieu.tsx`; `CompanyInfo.tsx` là file liên quan cần xác minh caller | `BannerAiPanel`, `BannerDesigner`, `BannerCanvasStudio`, `BannerDesignLibrary`, `BannerSlider`, `CompanyPhotoLibrary`, `DailyAiHeroBanner`, `Infographic3DGenerator`; `brand`, `bannerDesign`, `bannerImage`, `bannerInfo`, `bannerPick`, `photoLibrary`, `dailyAiBanner`, `figures` | `72_gioi_thieu_so_lieu`, `106_ai_daily_banner_cache` |
| **M09** | AI Center tenant: Hỏi AI, AI Studio, AI Workforce/Command Center, tri thức, tác vụ, cộng tác, giọng nói/đa phương thức, giám sát AI | `screens/AICommandCenter.tsx`, `AIIntelligence.tsx`, `AIKnowledgeBase.tsx`, `AIOperations.tsx`, `AICollaborationPanel.tsx` | `AiChatDock`, `AskAiSheet`, `AiStudioScreen`, `GeminiLiveAssistant`, `VoiceAssistant`, `GeminiTenantSettings`; `aiChat`, `aiIntelligence`, `aiKnowledge`, `aiStudio`, `aiWorkforce`, `aiCollaborationLogic`, `liveAudio`, `voice` | `98_tms_ai_workforce`, `99_tms_ai_tenant_admin_permissions`, `99_tms_ai_workforce_behavior`, `100_tms_ai_phase_02_7` đến `105_platform_ai_model_registry`, `supabase/tests/unit/ai_*` |
| **M10** | Tích hợp: VeXeRe, tiện ích/trình duyệt, đồng bộ ngoài, Zalo, Fanpage, YouTube, Drive và adapters dịch vụ | `extension/vexere-tab-reader/**`; màn đồng bộ trong TMS | `VexereSeatSync`, `VexereTicketSync`, `ZaloSettings`, `FanpageSettings`, `DriveSettings`; `vexereSync`, `vexereTickets`, `zalo`, `fanpage`, `drive`, `messenger` | `vexereSync.test.ts`, `vexere-date-dom.spec.ts`, `vexere_atomic_day_concurrency.sh`, `101_vexere_lich_chuan`, `21_zalo`, `59–61_fanpage` |

### Quy tắc phân loại giao thoa M01–M10

- Một file có thể được nhiều module tiêu thụ nhưng chỉ có một owner chính. Consumer được khai báo riêng; sửa file phải chạy owner + consumer có dependency thực tế.
- `Driver.tsx` là luồng giao nhau M01 (hồ sơ nhân sự/lái xe) và M03 (việc/chuyến của lái xe); không được mặc định mọi sửa đổi Driver kéo toàn bộ M01+M03 nếu thay đổi chỉ ở một phần độc lập.
- `VehicleKm.tsx` là màn phương tiện M02; phần tiêu thụ định mức nhiên liệu/chi phí có thể phụ thuộc M05, cần xem diff và query trước khi kích hoạt test M05.
- VeXeRe đồng bộ chuyến/ghế có owner M10; chỉ kích hoạt kiểm tra M03/M04 khi thay đổi tác động contract chuyến hoặc kho ghế/bán vé.
- OCR/soạn tài liệu là M06 về nghiệp vụ hồ sơ; AI provider/worker là dependency M09. Chỉ kiểm tra cả hai khi thay đổi hợp đồng AI↔tài liệu.
- Tích hợp Zalo/Drive/Fanpage là adapter M10; màn hình/công việc tiêu thụ adapter vẫn thuộc M04/M06/M08 tùy nghiệp vụ. Không gán toàn bộ consumer thành M10.

## 3. Bản đồ SA01–SA10 (Super Admin)

| Mã | Chủ sở hữu | Code hiện có | Ghi chú ranh giới |
|---|---|---|---|
| **SA01** | Quản lý Tenant/domain, trạng thái và vòng đời nhà xe | `screens/SuperAdminTenants.tsx`, `lib/superAdmin.ts`, RPC `platform_tenants_admin_list` và luồng domain/tenant | Chỉ metadata tenant; không đọc dữ liệu vận hành |
| **SA02** | Gói dịch vụ/thuê bao Trial–Basic–Premium, thời hạn/hạn mức | Hiện nằm trong `SuperAdminTenants.tsx` và các hàm `setTenantSubscription`/RPC subscription | Chung component với SA01 nhưng phải có owner SA02 riêng |
| **SA03** | Tài khoản quản trị nền tảng và đăng nhập | `screens/AdminLogin.tsx`, `screens/SuperAdminAccounts.tsx`, `lib/superAdmin.ts`, `lib/login.ts` phần platform auth | Không gộp với user/role tenant M07 |
| **SA04** | AI Platform: model/provider, năng lực, Free Tier/fallback và secret scope | `screens/SuperAdminAiModels.tsx`, `lib/superAdmin.ts`, `lib/platformLocale.ts`, Edge Function platform infrastructure phần provider credentials | Không dùng key/model config tenant để suy ra cấu hình platform; không hiển thị plaintext secret |
| **SA05** | AI Self-Healing/Code Agent: điều phối, giới hạn, dừng, lịch sử | `screens/SuperAdminSelfHealing.tsx`, Edge Function `platform-self-heal`, các workflow agent có liên quan | Không tự merge/deploy Production; không đọc/sửa dữ liệu nghiệp vụ tenant |
| **SA06** | Giám sát/cảnh báo sức khỏe nền tảng | `screens/SuperAdminOverview.tsx`, Edge Function `platform-health`, các luồng push/telemetry cấp nền tảng | Chỉ số metadata và health; không hiển thị nội dung riêng tư tenant |
| **SA07** | Hạ tầng/database/storage/auth/provider và health check | `screens/SuperAdminInfrastructure.tsx`, Edge Function `platform-infrastructure` | Không thay đổi môi trường Production nếu chưa được phê duyệt |
| **SA08** | Bảo mật nền tảng: platform RBAC, OTP/MFA, login lockout, audit, secret vault | `AdminLogin.tsx`, `SuperAdminAccounts.tsx`, `SuperAdminAudit.tsx`; platform-auth/admin-users và migrations platform RBAC/audit/OTP | Là cross-cutting security scope; không đồng nhất với M07 tenant RBAC |
| **SA09** | Tích hợp nền tảng và di dời server | `screens/SuperAdminMigration.tsx`, Edge Function `platform-migration`, migration adapter và `lib/superAdmin.ts` | Backup/dry-run/cutover/rollback; hành động thật cần approval theo CLAUDE |
| **SA10** | Dashboard/báo cáo metadata nền tảng | `screens/SuperAdminOverview.tsx`, `lib/superAdmin.ts`, `platform-health` | Cùng màn hình SA06; phân loại theo phần health vs tenant/platform metrics |

**App boundary:** `web/admin.html` + `web/src/admin.tsx` là entrypoint riêng. `SuperAdminControlCenter.tsx` là điều hướng dùng bởi cổng này. Không gán các file này vào M07 hoặc M09 tenant chỉ vì có tên Admin/AI.

## 4. Shared Core và Shared Database/Integration

### 4.1 Shared Core frontend/runtime

| Nhóm | Đường dẫn đầu mối | Consumer |
|---|---|---|
| App config/env | `web/src/config.ts`, `web/.env.example`, `web/.env.production` (không ghi giá trị bí mật vào map) | Cả hai app; config thay đổi có thể ảnh hưởng cả hai |
| Supabase client/context | `web/src/lib/supabase.ts`, `web/src/lib/login.ts`, `web/src/lib/permissions.ts` | TMS + Super Admin; test auth/context phải tách app và role |
| Tenant/platform bootstrap | `web/src/App.tsx`, `web/src/admin.tsx`, `web/src/screens/TenantShell.tsx`, `web/src/screens/AdminLogin.tsx` | Entrypoint và auth flow; thay đổi phải xác định app consumer |
| Shared UI primitives | `components/Modal.tsx`, `Centered.tsx`, `StaffAvatar.tsx`, `NotifyBell.tsx`, `ScreenGuard.tsx`, `lib/toast.tsx`, `lib/confirm.tsx`, `lib/overlay.tsx` | Chỉ consumer thực tế qua import graph |
| Tenant runtime utilities | `lib/offline.ts`, `device.ts`, `fileStore.ts`, `sanitize.ts`, `egress.ts`, `safeState.ts`, `safeActivity.ts`, `pwa.ts`, `version.ts` | Chủ yếu TMS tenant; không tự suy ra Super Admin consumer |
| Design/build shared | `web/src/styles.css`, `styles.premium.css`, `web/src/theme*`, `web/vite.config.ts`, `web/tsconfig.json`, `web/package.json`, `web/package-lock.json` | Có thể ảnh hưởng một hoặc hai app; phải xác minh entrypoint/build graph |
| Shared browser tooling | `web/playwright.config.ts`, `web/e2e/**`, `web/tests/**` | Test file phải gắn app/module theo fixture và URL, không coi toàn bộ E2E là một scope |

### 4.2 Shared Database/Integration

- `supabase/config.toml`, toàn bộ `supabase/migrations/**`, seed/schema/type generation, RLS/policy/trigger/RPC: lớp DB dùng chung. Migration hiện là 316 file dạng chuỗi thời gian; nhiều migration chứa hơn một module hoặc sửa policy chung. Không thể phân loại an toàn chỉ bằng grep tên file. Cần manifest migration → object (table/function/policy/trigger) → module/app trước khi selective DB test.
- `supabase/functions/_shared/**`: thư viện dùng chung của Edge Functions. Phải khai báo function consumer theo import graph; thay đổi file shared chỉ chạy test consumer bị ảnh hưởng.
- Edge Functions theo owner/chức năng ban đầu:
  - M09: `ai-chat`, `ai-studio`, `ai-task-worker`, `gemini-live-token`.
  - M08 (có dependency AI/M09): `banner-ai`, `company-photo-ai`, `creative-image`, `daily-ai-banner`.
  - M06 (có dependency AI/M09 khi OCR/soạn thảo): `doc-reader`, `doc-writer`, `tep`.
  - M03: `lenh`.
  - M10 adapters: `drive`, `fanpage`, `youtube`, `zalo`.
  - Shared tenant runtime/integration cần phân rã caller: `app-install`, `push`, `qr-login`, `support`; không gán các function này cho toàn bộ module.
  - Super Admin: `platform-auth` (SA03/SA08), `admin-users` (SA03/SA08; phải xác minh các action platform và tenant), `platform-health` (SA06/SA10), `platform-infrastructure` (SA04/SA07/SA08), `platform-migration` (SA09), `platform-self-heal` (SA05).
  - Owner ở đây là phân loại chức năng ban đầu, không thay thế xác minh import, action, JWT, role và caller trước khi bật filter.
- Mọi `supabase/tests/database/**` và `supabase/tests/concurrency/**` đều thuộc Shared Database; test có tên nghiệp vụ rõ được gắn thêm owner M01–M10 hoặc SA01–SA10. CI chạy đúng pgTAP file/concurrency script thay đổi; migration/config/unknown thì chạy full DB suite.
- `supabase/tests/unit/**` thuộc Shared Edge; CI chạy đúng Deno unit test thay đổi. `supabase/tests/e2e/**` thuộc Shared E2E; CI chạy đúng Deno E2E script, không kéo Playwright.
- `web/e2e/**` và `web/playwright.config.ts` thuộc Shared E2E; CI chỉ chạy spec thay đổi, còn fixture/config không ánh xạ spec cụ thể thì chạy toàn bộ Playwright.
- Concurrency test VeXeRe thuộc M10; chỉ kích hoạt thêm M03/M04 khi thay đổi contract chuyến/ghế thực sự.

### 4.3 Shared CI/build/deploy

- `.github/workflows/**`, `.github/scripts/**`, `.github/tests/**`, reusable actions, classifier và gate là **Shared CI**. `web/tests/unit/edgeFunctionDeploy.test.ts` cũng thuộc Shared CI vì nó đối chiếu inventory deploy Edge Function.
- `web/package.json`, lockfile, `web/tsconfig.json` và `web/vite.config.ts` thuộc Shared Core/Build: thay đổi các file này kích hoạt hai app build và full typecheck. `web/playwright.config.ts` thuộc Shared E2E, chỉ kích hoạt E2E integration.
- `web/vite.config.ts` tạo hai output riêng (`dist` và `dist-admin`) nhưng dùng chung Vite config/plugin và package. Build isolation phải được xác nhận bằng lệnh riêng; không lấy PASS của một build làm PASS build kia. PR module source chạy typecheck file thay đổi + import graph; Shared Core chạy đúng graph hoặc full typecheck khi build config/dependency đổi.
- Production deploy của Cloudflare Pages/Supabase là release gate; không đưa vào selective PR checks như một job có thể skip tùy ý. Giữ nguyên phê duyệt và bảo vệ Production hiện hành.

## 5. Nguyên tắc dùng bản đồ để phân loại CI

1. Một file có owner duy nhất: chỉ bật owner + consumer được khai báo.
2. File Shared Core: bật đúng consumer theo import/dependency manifest; không mặc định `web/src/**` là Shared.
3. File Shared Database: xác định DB object bị chạm và các module/app gọi object đó; nếu chưa rõ, chạy Shared DB/Security suite bảo thủ.
4. File CI/build config: chạy kiểm tra classifier/workflow + các build thực sự bị config tác động; không tự động chạy toàn bộ E2E nghiệp vụ.
5. File chưa map, glob mơ hồ, rename/move hoặc diff không xác định: đánh dấu `unknown=true`, chạy fallback bảo thủ; không được skip.
6. Kết quả từng scope: `PASS / FAIL / NOT RUN / TEST INVALID`; giữ độc lập TMS tenant, Super Admin và Shared DB/Integration.
7. Full pipeline bắt buộc trên push `main`, release/tag và ứng viên Production theo `CLAUDE.md` mục 12. Ở các sự kiện này, full gate chủ động bật toàn bộ backend regression: Deno check tất cả Edge Functions, Deno unit, pgTAP, concurrency, Super Admin Deno E2E, Playwright tenant E2E, extension, typecheck và build cả hai app. Cờ full-test này không tự mở cổng deploy Production; deploy vẫn dựa trên diff thực tế và điều kiện phê duyệt hiện hành.
8. Bản đồ chỉ là baseline; mọi PR thay đổi ownership/path/test/RPC/function phải cập nhật bản đồ và classifier tests cùng commit.

## 6. Các giới hạn còn lại cần theo dõi

- Chưa có thư mục vật lý riêng cho M01–M10; chưa có manifest file-level hoàn chỉnh cho toàn bộ 288 frontend source files.
- Chưa có manifest SA01–SA10 riêng; SA02 nằm trong component SA01, SA06/SA10 cùng Overview, SA08 là cross-cutting.
- 316 migration chưa được phân rã thành object ownership; một migration có thể chạm nhiều module.
- `supabase/functions/_shared/**` chưa có consumer graph được kiểm thử tự động.
- Unit tests hiện là một danh sách tập trung trong `web/package.json`; chưa có script test theo module. Playwright config/spec chưa khai báo app/module ownership thống nhất.
- `web/src/App.tsx` còn nhúng nhánh platform và import Super Admin control center; cần tách/loại coupling theo kế hoạch kiến trúc riêng trước khi tuyên bố build source độc lập tuyệt đối.
- Shared UI/library cần import graph tự động để biết chính xác consumer; không được suy đoán theo tên thư mục `components`, `lib`, `hooks`.

**Kết luận:** Bản đồ này đủ để làm khung ownership và chỉ ra các vùng đã xác nhận; chưa đủ điều kiện bật selective skip cho mọi path. Cho đến khi các khoảng trống ở mục 6 được đóng, classifier phải đưa các file chưa map vào fallback an toàn, không chạy lan tràn vô điều kiện và cũng không bỏ sót kiểm thử.
