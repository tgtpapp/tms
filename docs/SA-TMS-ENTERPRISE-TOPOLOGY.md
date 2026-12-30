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


## 10. Định hướng tham khảo: 7 năng lực AI cho TMS

> **Phạm vi:** Đây là lớp định hướng công nghệ để học hỏi và đánh giá ý tưởng. Việc ghi vào bản đồ trực hệ không đồng nghĩa đã có module, đã tích hợp provider, đã cấp quyền hoặc được phê duyệt triển khai. Không mở rộng phạm vi sản phẩm chỉ vì các năng lực dưới đây được liệt kê.

### 10.1 AI Agent – Trợ lý điều hành

- Hiểu yêu cầu bằng ngôn ngữ tự nhiên và hỗ trợ người dùng tra cứu nghiệp vụ.
- Có thể gọi công cụ/API được cho phép để thực hiện tác vụ; phải kiểm tra quyền ở backend.
- Với thao tác nhạy cảm (thanh toán, công nợ, điều chỉnh vé, phân công hoặc thay đổi dữ liệu), yêu cầu xác nhận phù hợp và lưu audit.
- Phải trình bày nguồn dữ liệu, kết quả và những phần chưa chắc chắn; không tự bịa dữ liệu.

### 10.2 AI dự báo và phân tích

- Học hỏi ứng dụng dự báo doanh thu, nhu cầu hành khách, lượng vé, tải chuyến và xu hướng vận hành.
- Hiển thị khoảng thời gian, dữ liệu đầu vào, độ tin cậy và sai số khi có thể đo lường.
- Không trình bày dự báo như số liệu thực tế hoặc cam kết chắc chắn.

### 10.3 AI giám sát vận hành

- Nghiên cứu phát hiện bất thường từ GPS, trạng thái chuyến, thiết bị và dữ liệu camera khi có nguồn hợp lệ.
- Ưu tiên cảnh báo có giải thích, mức độ và bằng chứng; có cơ chế người vận hành xác minh.
- Không khẳng định có giám sát thời gian thực nếu chưa có thiết bị, luồng dữ liệu và telemetry tương ứng.

### 10.4 AI đọc hiểu chứng từ

- Tham khảo OCR/Document AI để trích xuất thông tin từ ảnh, PDF, Excel và biểu mẫu.
- Kết quả trích xuất phải có bước kiểm tra/đối chiếu, chỉ rõ trường không chắc chắn và giữ liên kết tới tài liệu nguồn.
- Không tự động ghi sổ hoặc phát hành chứng từ khi chưa qua quy trình kiểm soát nghiệp vụ hiện hành.

### 10.5 AI hỗ trợ tối ưu điều hành

- Nghiên cứu đề xuất phương án phân bổ xe, tài xế, lịch và chuyến dựa trên ràng buộc nghiệp vụ.
- Phải giải thích tiêu chí, ràng buộc và tác động của đề xuất; người có thẩm quyền quyết định.
- Không tự động điều phối khi chưa có dữ liệu đủ tin cậy và phê duyệt rõ ràng.

### 10.6 AI hỗ trợ phát triển phần mềm

- Tham khảo coding agent có khả năng đọc repository, lần theo luồng xử lý, đề xuất/sửa lỗi và chạy kiểm thử.
- Mọi thay đổi phải theo quy trình Git, review, CI và tiêu chí nghiệm thu của repository.
- Agent không được tự ý đưa secret vào prompt/log, bỏ qua kiểm thử hoặc triển khai Production ngoài quyền được cấp.

### 10.7 AI phân tích dữ liệu doanh nghiệp

- Hỗ trợ hỏi đáp dữ liệu doanh nghiệp bằng ngôn ngữ tự nhiên, tạo phân tích và giải thích chỉ số.
- Truy vấn phải tuân thủ tenant isolation, RLS/RBAC và quyền của người dùng hiện tại.
- Câu trả lời cần nêu kỳ dữ liệu, nguồn và thời điểm cập nhật; không để AI vượt quyền truy cập dữ liệu.

### 10.8 Cách thể hiện trên bản đồ trực hệ

- Có thể gom 7 năng lực vào một nhóm tham khảo **AI Capabilities**, liên kết tới các nguồn dữ liệu/dịch vụ AI thực tế chỉ khi đã xác minh.
- Phân biệt rõ EXISTING (đã có bằng chứng code và vận hành), PILOT (đang thử nghiệm có phạm vi), PLANNED (định hướng được phê duyệt), REFERENCE (ý tưởng tham khảo) và UNKNOWN (chưa đủ thông tin).
- Không hiển thị provider/model, kết nối, trạng thái hoạt động hoặc luồng dữ liệu AI như đã triển khai nếu chưa có bằng chứng.
- Không tạo module mới, thay đổi kiến trúc hoặc kích hoạt tích hợp chỉ bằng việc bổ sung mục tham khảo này.

### 10.9 Nguyên tắc lựa chọn công nghệ AI

1. Ưu tiên giá trị nghiệp vụ và khả năng giảm thao tác thực tế.
2. AI phải hiểu ngữ cảnh và dữ liệu TMS, không chỉ là chatbot chung.
3. Có kiểm chứng kết quả, khả năng truy vết nguồn và cơ chế xử lý khi AI sai.
4. Bảo vệ dữ liệu tenant, thông tin cá nhân, chứng từ và bí mật hệ thống.
5. Đánh giá chi phí, độ trễ, độ tin cậy, khả năng thay provider và mức độ phụ thuộc nhà cung cấp.
6. Chỉ triển khai khi có yêu cầu/phê duyệt riêng và tiêu chí nghiệm thu rõ ràng.
