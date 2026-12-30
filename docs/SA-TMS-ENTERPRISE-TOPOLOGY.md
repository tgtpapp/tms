# Bản đồ trực hệ Quản lý doanh nghiệp TMS

> **Mục đích:** đặc tả bản đồ kiến trúc/trực hệ phục vụ màn hình Super Admin → Quản lý doanh nghiệp. Tài liệu phân biệt rõ thành phần đã có bằng chứng trong code với thành phần mới là định hướng; không biến sơ đồ mục tiêu thành tuyên bố hạ tầng Production đã triển khai.

- **Repository:** `tgtpapp/tms`
- **Phạm vi:** Super Admin, tenant/nhà xe, domain, ứng dụng TMS, hạ tầng và dịch vụ nền tảng.
- **Tài liệu liên quan:** `docs/SA-TMS-PLATFORM-ARCHITECTURE.md`, `docs/MODULE-OWNERSHIP-MAP.md`.
- **Trạng thái:** Đặc tả kiến trúc và yêu cầu hiển thị; chưa phải bằng chứng đã triển khai UI bản đồ trực hệ.

## 1. Bản đồ tổng thể

```mermaid
flowchart TB
  OWNER["Chủ đầu tư / Super Admin"]
  CONTROL["TMS Super Admin<br/>Control plane"]
  TENANT_MGMT["Quản lý doanh nghiệp<br/>Tenant • trạng thái • gói dịch vụ"]
  DOMAIN["Quản lý domain / hostname<br/>Ánh xạ domain → tenant"]
  INFRA["Danh mục hạ tầng<br/>Category → Provider → Component"]
  AUDIT["Audit log / lịch sử thao tác"]

  EDGE["Cloudflare Edge<br/>DNS • TLS • Pages"]
  APP["TMS Web Application<br/>React + Vite"]
  API["Supabase API / Edge Functions"]
  DB["Supabase PostgreSQL<br/>Tenant data + RLS/RBAC"]
  AUTH["Supabase Auth<br/>Định danh và phiên"]
  STORAGE["Supabase Storage"]
  AI["AI / Provider integrations"]
  BACKUP["Backup / hệ thống dự phòng<br/>Chỉ hiển thị trạng thái đã kiểm chứng"]

  subgraph TENANTS["Các doanh nghiệp thuê nền tảng"]
    A["Tenant A<br/>Nhà xe A • domain riêng"]
    B["Tenant B<br/>Nhà xe B • domain riêng"]
    N["Tenant N<br/>Nhà xe N • domain riêng"]
  end

  OWNER --> CONTROL
  CONTROL --> TENANT_MGMT
  CONTROL --> DOMAIN
  CONTROL --> INFRA
  CONTROL --> AUDIT
  DOMAIN --> EDGE
  EDGE --> APP
  A --> APP
  B --> APP
  N --> APP
  APP --> API
  API --> AUTH
  API --> DB
  API --> STORAGE
  API --> AI
  DB -. "backup/replication nếu đã cấu hình và xác minh" .-> BACKUP
  INFRA -. "metadata / health đã thu thập" .-> EDGE
  INFRA -. "metadata / health đã thu thập" .-> API
```

**Cách đọc:** Super Admin quản trị control plane; các nhà xe là tenant sử dụng ứng dụng TMS và được cô lập dữ liệu. Domain/hostname là lớp định tuyến đến tenant. Hạ tầng cung cấp các dịch vụ dùng chung. Các đường nét đứt là quan hệ cần hiển thị theo bằng chứng cấu hình/giám sát, không được mặc định là đã hoạt động.

## 2. Phân loại theo bằng chứng code hiện tại

| Thành phần | Bằng chứng trong repository | Trạng thái được phép thể hiện |
|---|---|---|
| Quản lý tenant | `web/src/screens/SuperAdminTenants.tsx`; RPC `platform_tenants_admin_list`, `platform_create_tenant`, `set_tenant_status` | Đã có luồng quản lý tenant trong UI |
| Gói dịch vụ | `setTenantSubscription` và RPC subscription trong `web/src/lib/superAdmin.ts` | Đã có luồng quản lý gói |
| Chủ nhà xe | `createTenantOwner` gọi Edge Function `admin-users` | Đã có luồng tạo chủ nhà xe |
| Danh mục hạ tầng | `SuperAdminInfrastructure.tsx`; `listInfrastructure()` → RPC `platform_infrastructure_list` | Đã có danh mục provider/component |
| Kiểm tra sức khỏe thành phần | `invokeInfra({ action: 'check_health' })` | Chỉ hiển thị kết quả và thời điểm kiểm tra thực tế |
| Frontend | `web/`, React + Vite; README mô tả Cloudflare Pages | Đã có ứng dụng frontend và hướng deploy Pages |
| Backend/data | Supabase RPC, PostgreSQL, Edge Functions, Auth, Storage được dùng trong code | Đã có tích hợp trong ứng dụng |
| Domain riêng từng tenant | Có quy tắc quản lý domain/tenant trong tài liệu nền tảng; cần đối chiếu API và dữ liệu triển khai trước khi khẳng định từng domain đang hoạt động | Chưa được suy ra từ việc tạo tenant |
| Pages project riêng từng tenant | Chưa thấy bằng chứng trong luồng tạo tenant đã đọc | Không được vẽ như tự động provision đã hoàn tất |
| SV2 replication/failover | Được mô tả là kiến trúc mục tiêu trong `docs/SA-TMS-PLATFORM-ARCHITECTURE.md` | Chỉ đánh dấu READY khi có telemetry và bằng chứng kiểm chứng |
| Backup/restore | Có định hướng trong tài liệu kiến trúc | Không báo PASS nếu chưa có restore drill thực tế |

## 3. Nguyên tắc mô hình tenant và website

1. Tenant là ranh giới dữ liệu và phân quyền; không đồng nhất tenant với một Cloudflare Pages project.
2. Domain/hostname phải ánh xạ rõ ràng đến tenant ID/code đã xác thực. Không định tuyến tenant chỉ dựa vào dữ liệu do client tự gửi mà chưa được backend kiểm tra.
3. Một ứng dụng TMS dùng chung có thể phục vụ nhiều tenant qua hostname và tenant resolution; chỉ tạo Pages project riêng khi có yêu cầu kiến trúc, cấu hình triển khai và bằng chứng provisioning tương ứng.
4. Khi tạo tenant, không tự tuyên bố đã tạo DNS, hostname, SSL, Pages project, database riêng hay tài khoản chủ nếu các bước đó chưa được thực thi và xác minh.
5. Mọi thao tác quản trị tenant/domain phải có kiểm soát quyền, lý do thay đổi và audit log phù hợp.
6. Không hiển thị khóa API, token, mật khẩu hoặc bí mật trên sơ đồ/UI. Chỉ hiển thị metadata như đã cấu hình/chưa cấu hình, phạm vi và thời điểm cập nhật.

## 4. Yêu cầu bản đồ trực hệ trong giao diện Quản lý doanh nghiệp

Bản đồ phải là phần trực quan trong khu vực Super Admin, không thay thế danh sách và thao tác quản lý tenant hiện hữu.

### 4.1 Các lớp hiển thị

- **Lớp nền tảng:** Super Admin/control plane, frontend, API/Edge Functions, Supabase.
- **Lớp nhà cung cấp:** Cloudflare, Supabase, Neon hoặc provider khác; chỉ render provider có trong danh mục hạ tầng thực tế.
- **Lớp thành phần:** Pages/hosting, DNS/TLS nếu có dữ liệu, database, Auth, Storage, Edge Functions, AI, backup.
- **Lớp doanh nghiệp:** từng tenant, mã tenant, trạng thái, gói dịch vụ, domain đã xác minh và các liên kết dịch vụ có bằng chứng.
- **Lớp liên kết:** request flow, data flow, domain routing, dependency và replication. Mỗi cạnh phải có loại quan hệ và nguồn dữ liệu.

### 4.2 Tương tác

- Chọn node để mở panel chi tiết: tên, loại, ID, provider, endpoint đã làm sạch, trạng thái, lần kiểm tra cuối và liên kết tới màn hình quản trị liên quan.
- Chọn tenant để làm nổi bật domain và dependency của tenant đó; không hiển thị dữ liệu nghiệp vụ riêng tư.
- Lọc theo tenant, provider, loại dịch vụ, trạng thái và khu vực.
- Có chế độ **Tổng quan** và **Chi tiết**; hỗ trợ desktop, tablet và mobile.
- Có chú giải node/edge, trạng thái và nguồn dữ liệu; không dùng màu sắc làm tín hiệu duy nhất.
- Nút làm mới phải tải lại dữ liệu thật; hiển thị thời điểm cập nhật và lỗi từng nguồn.

### 4.3 Trạng thái và tính trung thực

Dùng tối thiểu các trạng thái:

- `HEALTHY`: nguồn giám sát vừa trả về trạng thái tốt.
- `DEGRADED`: nguồn trả về cảnh báo/suy giảm.
- `DOWN`: nguồn xác nhận không hoạt động.
- `PENDING`: chưa kiểm tra hoặc đang chờ.
- `UNKNOWN`: không có telemetry đủ tin cậy.
- `NOT_CONFIGURED`: chưa có cấu hình được xác nhận.
- `UNAVAILABLE`: không lấy được dữ liệu nguồn; phải kèm lý do.

Không suy ra `HEALTHY` chỉ vì RPC quản trị gọi thành công. Không dùng trạng thái cũ như trạng thái hiện tại nếu telemetry đã quá hạn. Không tự nối cạnh chỉ vì hai dịch vụ cùng xuất hiện trong danh mục; quan hệ phải đến từ cấu hình hoặc quy tắc kiến trúc được ghi rõ.

## 5. Nguồn dữ liệu dự kiến

| Dữ liệu | Nguồn ưu tiên | Ghi chú |
|---|---|---|
| Tenant và trạng thái | RPC `platform_tenants_admin_list` | Chỉ metadata tenant |
| Hạ tầng/provider/component | RPC `platform_infrastructure_list` | Dữ liệu hiện đã được dùng bởi `listInfrastructure()` |
| Health component | Kết quả `platform-infrastructure` / `check_health` | Phải kèm `last_checked` |
| Dung lượng | RPC `platform_storage_stats` | Dữ liệu tổng hợp nền tảng |
| Health nền tảng | RPC `platform_health_stats` | Phân biệt telemetry với suy luận từ kết nối |
| Audit | RPC `platform_audit_logs_list` | Không đưa bí mật vào node/tooltip |
| Domain → tenant | Nguồn quản lý domain chính thức trong database/API | Cần xác minh schema/API hiện hành trước khi tích hợp |
| Cloudflare DNS/Pages/TLS | Adapter Cloudflare và dữ liệu API đã xác thực | Không giả lập trạng thái khi thiếu token/quyền |
| SV2/replication/backup | Telemetry chuyên biệt và restore/replication checks | Không gắn READY nếu chưa có bằng chứng |

## 6. Quy tắc bảo mật

- Mọi truy vấn dữ liệu quản trị phải được backend/RPC xác minh quyền Super Admin.
- Tenant isolation tiếp tục do backend, RLS và RBAC thực thi; bản đồ chỉ là lớp quan sát, không phải cơ chế bảo mật.
- Không truy vấn hoặc hiển thị dữ liệu nghiệp vụ của tenant để dựng bản đồ.
- Không gửi provider secret/API token xuống frontend; không đưa secret vào log, audit detail, URL hoặc sơ đồ.
- Endpoint hiển thị phải được làm sạch; loại bỏ query string có thể chứa token hoặc thông tin nhạy cảm.
- Các hành động thay đổi cấu hình (tạo domain, sửa DNS, deploy, failover) phải tách khỏi thao tác xem bản đồ, có xác nhận, audit và gate riêng.

## 7. Kế hoạch triển khai

1. Rà soát schema/RPC quản lý domain và dữ liệu mapping tenant hiện hành.
2. Rà soát adapter Cloudflare và các provider để xác định chính xác dữ liệu nào có thể lấy tự động.
3. Chuẩn hóa DTO node/edge, nguồn dữ liệu, trạng thái, timestamp và lỗi từng nguồn.
4. Tạo component bản đồ trực hệ độc lập; không làm hỏng danh sách tenant và màn hình Quản lý hạ tầng.
5. Kết nối dữ liệu thật theo từng lớp; phần chưa có nguồn phải hiển thị `UNKNOWN`/`NOT_CONFIGURED`, không dùng mock làm trạng thái Production.
6. Bổ sung test cho tenant isolation, mapping domain, stale telemetry, lỗi provider, responsive và quyền Super Admin.
7. Chỉ nghiệm thu khi đối chiếu được từng node/edge với nguồn dữ liệu và test tương ứng.

## 8. Tiêu chí nghiệm thu

- [ ] Sơ đồ thể hiện đúng ranh giới Super Admin, ứng dụng TMS, tenant và provider.
- [ ] Mỗi tenant được nhận diện duy nhất; không trộn lẫn dữ liệu tenant.
- [ ] Domain/hostname chỉ hiển thị là đã gán/đang hoạt động khi có dữ liệu xác thực.
- [ ] Cloudflare Pages project không bị mặc định coi là một project riêng cho mỗi tenant.
- [ ] Mọi node/edge có nguồn dữ liệu hoặc được đánh dấu rõ là quan hệ kiến trúc mục tiêu.
- [ ] Trạng thái có timestamp, freshness và xử lý lỗi/UNKNOWN.
- [ ] Không lộ bí mật hoặc dữ liệu nghiệp vụ riêng tư.
- [ ] Bản đồ dùng được trên desktop/tablet/mobile và có khả năng lọc, chọn node, xem chi tiết.
- [ ] Các thao tác thay đổi hạ tầng không được kích hoạt chỉ bằng thao tác xem sơ đồ.
- [ ] Build, typecheck và test liên quan PASS trước khi nghiệm thu.

## 9. Những điều tài liệu này không xác nhận

Tài liệu này **không xác nhận** đã provision domain/Pages cho từng nhà xe, đã bật DNS/TLS tự động, đã có replication dữ liệu SV1→SV2, đã kiểm thử failover, hoặc đã restore backup thành công. Các kết luận đó chỉ được cập nhật khi có bằng chứng từ code, cấu hình và lần kiểm thử/deploy thực tế.
