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


## 11. Yêu cầu trọng yếu: cấp phát nhà xe hoàn chỉnh, sẵn sàng sử dụng TMS

> **Yêu cầu đã được Chủ đầu tư xác nhận:** Chức năng cấp phát/khởi tạo nhà xe trong Super Admin phải được thiết kế sâu và đầy đủ. Sau khi SA thiết lập xong một nhà xe, nhà xe đó phải có thể đăng nhập và sử dụng đầy đủ các chức năng TMS được phép theo mô hình sản phẩm, gói dịch vụ và quyền người dùng. Không được coi việc chỉ tạo tenant hoặc tạo tài khoản chủ nhà xe là hoàn tất cấp phát.

### 11.1 Định nghĩa “thiết lập xong”

Một tenant chỉ được đánh dấu **READY / SẴN SÀNG SỬ DỤNG** khi tất cả bước bắt buộc đã hoàn tất và được kiểm tra:

1. **Tenant identity:** tạo tenant ID duy nhất, mã doanh nghiệp, tên, trạng thái, timezone/locale và thông tin cấu hình cơ bản; bảo đảm không trùng hoặc ghi đè tenant khác.
2. **Subscription và entitlement:** gán gói dịch vụ/giấy phép; xác định rõ module, tính năng và giới hạn được sử dụng. Phải có danh mục quyền cấp phát làm nguồn chuẩn, không dựa vào điều kiện rải rác ở frontend.
3. **Module/TMS capability provisioning:** đồng bộ entitlement với toàn bộ danh mục chức năng TMS hiện hành. Các chức năng tiêu chuẩn thuộc gói đã chọn phải sẵn sàng; chức năng add-on hoặc bị giới hạn phải có lý do và trạng thái rõ ràng. Không được âm thầm bỏ sót module.
4. **Owner/admin bootstrap:** tạo hoặc liên kết tài khoản chủ nhà xe, gán đúng tenant và vai trò quản trị tenant; gửi/kích hoạt quy trình đăng nhập an toàn, không lưu mật khẩu mặc định hoặc lộ token.
5. **Role and permission bootstrap:** tạo bộ vai trò/quyền mặc định phù hợp; bảo đảm chủ nhà xe có thể quản lý người dùng nội bộ nhưng không có quyền Super Admin.
6. **Database and tenant isolation:** bảo đảm các bản ghi/cấu hình nền tảng cần thiết tồn tại; kiểm tra RLS/RBAC và mọi truy vấn tenant-scoped. Không tạo dữ liệu mẫu giả trong Production.
7. **Application configuration:** thiết lập cấu hình mặc định cần thiết để TMS chạy được, gồm tenant context, feature flags/entitlements, các tham số nghiệp vụ bắt buộc và cấu hình tích hợp tùy chọn.
8. **Domain and access:** cấu hình hostname/domain nếu quy trình sản phẩm yêu cầu; xác minh mapping domain → tenant, TLS/route và luồng đăng nhập. Nếu dùng domain chung thì phải xác minh tenant resolution tương ứng.
9. **Storage and supporting services:** chuẩn bị quyền/vùng lưu trữ và các dịch vụ dùng chung cần thiết theo thiết kế; kiểm tra quyền truy cập, quota và đường dẫn theo tenant.
10. **Operational readiness:** chạy health/readiness checks cho các thành phần bắt buộc; kiểm tra migration/schema compatibility, RPC/Edge Functions và các dependency cần cho chức năng TMS.
11. **Audit and observability:** ghi nhận ai khởi tạo, tenant nào, gói/quyền nào, bước nào thành công/thất bại, thời gian và correlation ID; không ghi secret.
12. **User-facing verification:** thực hiện kiểm tra đăng nhập bằng tài khoản tenant và mở/đọc được các khu vực TMS thuộc entitlement; không chỉ dựa vào việc RPC tạo tenant trả về success.

### 11.2 Phân biệt đầy đủ chức năng và quyền sử dụng

- Mục tiêu là nhà xe được sử dụng **đầy đủ chức năng TMS thuộc phạm vi gói/quyền đã cấp**, không có nghĩa mọi tenant được miễn phí hoặc tự động có mọi add-on thương mại.
- Cần lập một **TMS capability/module catalog** từ module registry và route/permission thực tế trong code. Danh mục này phải là nguồn chuẩn để SA cấp phát, kiểm tra độ bao phủ và phát hiện module bị thiếu.
- Phân loại mỗi capability thành: CORE (nền tảng bắt buộc), INCLUDED (đã bao gồm trong gói), OPTIONAL ADD-ON (cần cấp riêng), RESTRICTED (bị giới hạn theo chính sách), INTERNAL SA (chỉ dành cho quản trị/vận hành nền tảng).
- Không được nhầm quyền truy cập module với vai trò người dùng: tenant có entitlement cho một module không đồng nghĩa mọi nhân viên trong tenant đều có quyền thực hiện mọi thao tác trong module đó.
- Các năng lực AI cấp theo tenant theo quyết định riêng; tenant chỉ nhìn thấy/sử dụng AI đã được cấp và đáp ứng điều kiện kết nối, quota, bảo mật. AI phát triển phần mềm là năng lực nội bộ SA theo thiết kế mặc định; không đưa vào gói TMS tenant nếu chưa có quyết định riêng.
- Chức năng Super Admin, công cụ nội bộ, secret/provider administration và thao tác cross-tenant tuyệt đối không được cấp cho tenant.

### 11.3 Quy trình cấp phát đề xuất

`DRAFT → VALIDATING → PROVISIONING → VERIFYING → READY`

Nhánh lỗi:

`PROVISIONING/VERIFYING → FAILED → RETRY hoặc ROLLBACK`

- Provisioning phải **idempotent**: retry không tạo trùng tenant, user, role, subscription, domain mapping hoặc dữ liệu khởi tạo.
- Mỗi bước phải có trạng thái riêng, thời gian, kết quả, lỗi có thể xử lý và khả năng retry có kiểm soát.
- Không đánh dấu READY khi một bước bắt buộc chưa hoàn tất, khi entitlement chưa đồng bộ với TMS hoặc khi tenant owner không thể đăng nhập.
- Nếu cấp phát một phần thất bại, hệ thống phải giữ trạng thái PARTIAL/FAILED rõ ràng; không để tenant xuất hiện như đã sẵn sàng.
- Rollback chỉ được xóa/hoàn tác tài nguyên do chính lần provisioning tạo ra; không xóa nhầm dữ liệu hoặc tài nguyên đã tồn tại trước đó.
- Các thao tác tạo tài khoản, cấp quyền, đổi gói, mở/tắt AI và domain phải có audit trail.

### 11.4 Ma trận kiểm thử bắt buộc

| Nhóm kiểm thử | Điều kiện PASS |
|---|---|
| Tenant bootstrap | Tenant và cấu hình cơ bản được tạo duy nhất, đúng trạng thái |
| Catalog coverage | Tất cả module/capability hiện hành được phân loại và có quyết định entitlement |
| Entitlement enforcement | Module được cấp truy cập được; module không được cấp bị chặn cả UI lẫn backend |
| Role separation | Owner/admin tenant không có quyền SA; nhân viên bị giới hạn đúng vai trò |
| Tenant isolation | Tenant A không đọc/ghi dữ liệu Tenant B qua UI, RPC, API, Storage hoặc background job |
| Login and onboarding | Owner đăng nhập được, vào đúng tenant và hoàn thành bước thiết lập ban đầu |
| Core workflows | Các luồng nghiệp vụ cốt lõi của từng module thuộc gói chạy được, không chỉ mở được màn hình |
| Dependency readiness | RPC, Edge Functions, schema, storage và dịch vụ bắt buộc hoạt động |
| Retry/idempotency | Chạy lại provisioning không phát sinh bản ghi/tài nguyên trùng |
| Failure/rollback | Lỗi giữa chừng được báo đúng, retry/rollback an toàn |
| Audit/observability | Có lịch sử từng bước, không lộ bí mật |
| Regression | Provision tenant mới không làm ảnh hưởng tenant đang hoạt động |

### 11.5 Tiêu chí nghiệm thu cấp phát

- [ ] Có một quy trình cấp phát tập trung trong SA, không phải chuỗi thao tác thủ công rời rạc.
- [ ] Có catalog đối chiếu 100% module/capability TMS hiện hành với entitlement và trạng thái cấp phát.
- [ ] Nhà xe mới sau khi đạt READY đăng nhập được và sử dụng được mọi chức năng thuộc phạm vi đã cấp.
- [ ] Không có module thuộc gói bị thiếu quyền, thiếu cấu hình hoặc lỗi dependency.
- [ ] UI và backend enforcement nhất quán; không thể vượt quyền bằng cách gọi trực tiếp API/RPC.
- [ ] Tenant isolation được kiểm thử bằng ít nhất hai tenant độc lập.
- [ ] Retry, xử lý lỗi giữa chừng và rollback an toàn.
- [ ] Có audit log và readiness evidence cho từng lần cấp phát.
- [ ] Không tuyên bố hoàn tất chỉ vì tenant row hoặc owner account đã được tạo.
- [ ] Chỉ đưa trạng thái READY sau khi kiểm thử thực tế bằng tài khoản tenant đạt PASS.

**Lưu ý triển khai:** Mục này là yêu cầu kiến trúc và tiêu chí nghiệm thu đã được xác nhận; không phải tuyên bố rằng toàn bộ provisioning flow đã tồn tại hoặc đã hoạt động trong Production. Trước khi code, phải kiểm kê module/route/permission/RPC/schema hiện tại, đối chiếu với catalog và thiết kế tương thích để không tạo hệ thống cấp quyền thứ hai hoặc phá vỡ tenant hiện hữu.


### 11.6 Hiện thực hóa bước đầu trong repository

- `web/src/screens/SuperAdminTenants.tsx`: biểu mẫu cấp phát kết hợp thông tin tenant và tài khoản Chủ nhà xe; sau khi tenant được tạo, hệ thống tiếp tục tạo tài khoản Chủ. Nếu bước tạo Chủ lỗi, giữ lại tenant ID để khôi phục, đối chiếu trạng thái trước khi cho thử lại và tránh tạo tài khoản trùng.
- `supabase/functions/platform-tenant-provisioning/index.ts`: Edge Function chỉ đọc, chỉ Super Admin được gọi; xác minh phiên qua `my_account_context`, sau đó kiểm tra readiness bằng service role ở phía server. Response chỉ chứa metadata và số lượng tổng hợp, không trả thông tin cá nhân, dữ liệu nghiệp vụ hoặc secrets.
- Readiness hiện kiểm tra: tenant active; gói dịch vụ còn hạn; đủ 9 vai trò mặc định; toàn bộ permission catalog; độ bao phủ quyền của role owner/admin; đủ 12 cấu hình nghiệp vụ mặc định; đủ 6 storage bucket riêng tư; và tài khoản Chủ đã xác minh/nhận role.
- `READY` chỉ được trả khi toàn bộ kiểm tra bắt buộc PASS. Chờ SMS, thiếu quyền, thiếu cấu hình, bucket hoặc gói hết hạn đều trả `BLOCKED` cùng từng nguyên nhân.
- `web/e2e/admin/super-admin-smoke.spec.ts`: kiểm thử luồng tenant → owner → readiness. `supabase/tests/database/96_super_admin_tenant_platform.test.sql`: bổ sung kiểm thử đủ vai trò, permission coverage và cấu hình mặc định.
- Edge Function được khai báo trong `supabase/config.toml`, deploy inventory của CI và ownership SA01. Việc code có trong main không tự chứng minh Production đã deploy hoặc đã nghiệm thu; phải chờ CI/deploy và kiểm tra readiness trên tenant thực tế.
- AI provider/API key và các năng lực AI được cấp riêng theo tenant là tích hợp tùy chọn, không làm tenant TMS cơ bản bị đánh dấu BLOCKED khi chưa đăng ký dùng AI.
