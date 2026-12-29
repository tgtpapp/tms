# Kiến trúc tổng thể: Super Admin → TMS tenants → SV1/SV2

**Trạng thái:** Tài liệu kiến trúc chính thức; mô tả ranh giới và luồng vận hành mục tiêu. Sơ đồ không phải bằng chứng rằng replication, failover hoặc restore Production đã được kích hoạt/nghiệm thu.

## 1. Sơ đồ tổng thể

~~~mermaid
flowchart TB
  OWNER["Chủ đầu tư / Quản trị nền tảng"]
  SA["Super Admin (SA)\ntmsadmin.pages.dev\nControl plane"]
  REG["Danh mục tenant & domain\nTạo / kích hoạt / khóa / gán domain"]
  AUTH["Dịch vụ định danh Super Admin trung tâm\nMột danh tính có thẩm quyền dùng xuyên SV"]
  TENANTA["Tenant A\nTMS app + domain riêng"]
  TENANTB["Tenant B\nTMS app + domain riêng"]
  TENANTN["Tenant N\nTMS app + domain riêng"]
  ROUTER["Lớp định tuyến / cấu hình kết nối\nChỉ định write-primary đang hoạt động"]
  SV1["SV1 – Supabase\nPrimary khi được xác nhận"]
  SV2["SV2 – Supabase\nStandby / secondary khi được xác nhận"]
  BACKUP["Backup độc lập\nGoogle Drive / Neon theo cấu hình"]
  OBS["Giám sát & đối soát\nHealth • version • schema/config drift\nreplication lag • backup/restore"]
  OWNER --> SA
  SA --> REG
  SA --> AUTH
  REG --> TENANTA
  REG --> TENANTB
  REG --> TENANTN
  TENANTA --> ROUTER
  TENANTB --> ROUTER
  TENANTN --> ROUTER
  ROUTER --> SV1
  ROUTER -. "chuyển primary chỉ sau đủ gate" .-> SV2
  SV1 -. "replication/CDC có xác nhận; nếu đã cấu hình" .-> SV2
  SV1 --> BACKUP
  SV2 --> BACKUP
  SV1 --> OBS
  SV2 --> OBS
  OBS --> SA
~~~

## 2. Ranh giới trách nhiệm

- **Super Admin (SA):** ứng dụng quản trị trung tâm của nền tảng; quản lý vòng đời tenant, tên miền, gói/quyền nền tảng, trạng thái dịch vụ và điều phối vận hành.
- **TMS tenant:** ứng dụng nghiệp vụ riêng của từng nhà xe. Mỗi tenant chỉ truy cập dữ liệu thuộc tenant của mình theo RBAC/RLS; không được đọc hoặc sửa dữ liệu tenant khác.
- **SA không phải tenant:** không dùng giao diện SA như một ứng dụng nghiệp vụ nhà xe; không mặc định SA được đọc nội dung dữ liệu nghiệp vụ của tenant. SA chỉ nhận metadata và trạng thái cần thiết cho quản trị nền tảng, trừ luồng hỗ trợ được phân quyền và kiểm toán rõ ràng.
- **Hai ứng dụng tách biệt:** build, Preview, E2E và deploy của SA và TMS tenant độc lập. Lỗi riêng một ứng dụng không tự động làm ứng dụng kia thất bại; Shared gate chỉ áp dụng khi có dependency dùng chung thực sự.
- **Danh tính Super Admin:** một danh tính trung tâm có thẩm quyền dùng xuyên SV1, SV2 và máy chủ tương lai; không tạo các tài khoản Super Admin độc lập theo từng server. Cơ chế dữ liệu/failover của tenant vẫn phải được tách biệt và kiểm soát.

## 3. Quy tắc SV1/SV2

1. Tại một thời điểm chỉ có **một write-primary**. Server còn lại là secondary/standby; không cho hai server cùng nhận ghi nghiệp vụ độc lập.
2. Đồng bộ phải bao gồm dữ liệu phát sinh (replication/CDC/outbox có xác nhận), không chỉ đồng bộ schema. Phải theo dõi lag, lỗi, retry, idempotency và đối soát.
3. Phải kiểm tra parity của migration/schema, functions, triggers, RLS/policies, grants, extensions, buckets và cấu hình liên quan. Drift ảnh hưởng bảo mật/toàn vẹn sẽ chặn failover.
4. Mốc sử dụng **95%** chỉ kích hoạt đánh giá/cảnh báo chuyển đổi, **không tự động đủ điều kiện để chuyển**. Chỉ cutover sau khi xác minh server đích khỏe, parity đạt, dữ liệu bắt kịp, backup/restore đã kiểm chứng, fencing server cũ và có khả năng rollback.
5. Trước khi chuyển primary phải khóa/fence quyền ghi của server cũ và xác minh lease/epoch hoặc cơ chế chống split-brain tương đương.
6. Không xóa hoặc làm sạch dữ liệu server cũ sau cutover cho đến khi backup khôi phục được, đối soát hoàn tất và có phê duyệt riêng.
7. Bootstrap schema trên SV2 **không đồng nghĩa** đã chuyển tenant data, Auth users, Storage objects, Edge Function secrets hoặc đã sẵn sàng failover. Các phần này cần quy trình và xác minh riêng.
8. Các bước đọc/kiểm tra/mô phỏng mặc định read-only. Không tự ý chạy migration Production, bật replication ghi, chuyển primary, sửa secrets/quyền hoặc xóa dữ liệu khi chưa có phê duyệt cần thiết.

## 4. Luồng vận hành chuẩn

1. SA tạo/cập nhật tenant và gán domain theo quyền được cấp.
2. Người dùng truy cập domain tenant; ứng dụng TMS xác định tenant và chỉ tải dữ liệu đúng tenant.
3. Lớp kết nối định tuyến request tới write-primary đã được xác nhận; đọc từ secondary chỉ khi cơ chế nhất quán nghiệp vụ cho phép.
4. Giám sát gửi về SA metadata vận hành: sức khỏe, dung lượng, phiên bản, parity, replication lag và trạng thái backup/restore; không gửi dữ liệu nghiệp vụ nhạy cảm không cần thiết.
5. Khi chạm ngưỡng 95% hoặc có sự cố, SA mở quy trình đánh giá failover. Chỉ cutover khi tất cả gate bắt buộc PASS; nếu thiếu bằng chứng thì giữ nguyên primary và báo BLOCKED.
6. Sau cutover, xác minh định tuyến, quyền ghi duy nhất, đăng nhập, RLS/tenant isolation, RPC và các luồng nghiệp vụ trọng yếu; duy trì server cũ ở trạng thái an toàn để rollback theo kế hoạch.

## 5. Các trạng thái phải hiển thị trong SA

- Vai trò từng server: **SV chính / SV phụ**; server nào đang write-primary phải được xác nhận từ trạng thái vận hành, không suy đoán theo tên.
- Health và dung lượng; thời điểm cập nhật cuối.
- Phiên bản ứng dụng/schema/migration và trạng thái parity.
- Replication lag, giao dịch chưa xác nhận và lỗi đồng bộ.
- Backup gần nhất, tính toàn vẹn và lần restore drill thành công gần nhất.
- Trạng thái failover: NOT_READY, READY, IN_PROGRESS, BLOCKED, COMPLETED, ROLLED_BACK; kèm lý do và bằng chứng.
- Lịch sử thao tác có người thực hiện, thời điểm, phê duyệt và kết quả.

## 6. Tiêu chí nghiệm thu sơ đồ và triển khai

- [ ] SA và từng TMS tenant có ranh giới ứng dụng/domain rõ ràng.
- [ ] Tenant isolation được kiểm tra bằng RLS/RBAC và test truy cập chéo tenant.
- [ ] Danh tính Super Admin trung tâm không bị nhân bản thành tài khoản độc lập theo server.
- [ ] Chỉ một write-primary; có fencing/chống split-brain.
- [ ] Có replication dữ liệu và đối soát, không chỉ schema parity.
- [ ] Backup độc lập có kiểm thử khôi phục thực tế.
- [ ] Ngưỡng 95% chỉ khởi tạo đánh giá; không bypass các gate failover.
- [ ] Có kiểm thử failover/failback và rollback an toàn trong môi trường phù hợp.
- [ ] SA hiển thị trạng thái/bằng chứng thực tế; không gắn nhãn READY khi còn thiếu gate.

**Lưu ý nghiệm thu:** Hoàn thành tài liệu này chỉ xác nhận sơ đồ và quy tắc kiến trúc được ghi nhận. Không xác nhận SV1/SV2 đã đồng bộ dữ liệu, đã bật replication, backup đã restore thành công hoặc failover Production đã sẵn sàng.
