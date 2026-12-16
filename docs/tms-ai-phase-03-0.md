# TMS AI – Phase 03.0: Autonomous Operations

Migration: `20261227140000_tms_ai_phase_03_0_autonomous.sql`
Kiểm thử: `supabase/tests/database/103_tms_ai_phase_03_0.test.sql`

## 1. Nguyên tắc

Bộ giám sát phát hiện vấn đề **từ dữ liệu thật của TMS** và đề xuất xử lý. Migration này
**không có bất kỳ hành động ghi nào vào bảng nghiệp vụ** (xe, km, phiếu sửa chữa, giấy tờ…).

Hành động tự động **duy nhất** được phép là tạo nhiệm vụ AI cho con người xử lý — và chỉ khi
quy tắc đã bật `auto_action` bằng mã quyền riêng `ai.ops.approve`.

## 2. Năm bộ phát hiện (đều đọc bảng thật)

| Detector | Nguồn dữ liệu thật | Ngưỡng nghĩa là |
| --- | --- | --- |
| `bao_duong_qua_han` | `vehicle_maintenance()` (từ `repair_orders` + `vehicle_km`) | Số km đã chạy kể từ lần bảo dưỡng cuối |
| `giay_to_sap_het_han` | `documents` + `document_types` + `vehicles` | Số ngày còn lại trước khi hết hạn |
| `xe_khong_chay` | `vehicles` + `vehicle_km` | Số ngày không phát sinh km |
| `chuyen_thieu_xe_lai` | `trips` (depart_at) + `trip_crew` (lai_xe_1) | Số ngày tới sẽ kiểm tra chuyến |
| `cong_viec_qua_han` | `ai_tasks` | Số giờ quá hạn |

Ngưỡng bảo dưỡng tính bằng **km** và cho phép cấu hình đến 1.000.000 km; các bộ phát hiện còn lại dùng ngày/giờ và giới hạn 3.650. Giá trị thực tế do nhà xe tự cấu hình theo quy trình bảo dưỡng và khai thác của mình.

> Lưu ý lược đồ: giờ chạy là `trips.depart_at` (không phải `start_at`), phân công lái nằm ở
> `trip_crew` (không phải cột trên `trips`).

## 3. Bảng

| Bảng | Vai trò |
| --- | --- |
| `ai_ops_settings` | Bật/tắt dừng khẩn cấp + lý do, giới hạn cảnh báo mỗi lần chạy |
| `ai_ops_rules` | Quy tắc: detector, mức nghiêm trọng, ngưỡng, cooldown, `enabled`, `auto_action` |
| `ai_ops_alerts` | Cảnh báo: đối tượng, căn cứ (`evidence jsonb`), đề xuất, trạng thái, `dedup_key` |
| `ai_ops_runs` | Lịch sử chạy: số quy tắc, số cảnh báo tạo, số bỏ qua, trạng thái, lỗi |

**Mặc định tắt:** `ai_ops_rules.enabled = false` và `auto_action = false`. Không có quy tắc nào
chạy cho tới khi người có thẩm quyền bật rõ ràng.

## 4. Chống thực thi trùng

Ba lớp:
1. Chỉ mục duy nhất một phần `(tenant_id, dedup_key)` với `dedup_key = 'rule:subject_kind:subject_id'` cho cảnh báo còn mở; cảnh báo đã xử lý vẫn được giữ.
2. Kiểm `cooldown_hours`: còn cảnh báo chưa xử lý trong cửa sổ ⇒ bỏ qua, tăng `alerts_suppressed`.
3. Bắt `unique_violation` khi hai lần chạy song song ⇒ bỏ qua, không tạo trùng.

## 5. Dừng khẩn cấp

`ai_ops_emergency_stop(true, lý_do)` — bật ở cấp nhà xe, chặn **mọi** quy tắc kể cả đã bật.
Ghi `ai_activity_log` mức `canh_bao`. Bắt buộc có lý do ≥ 3 ký tự. Tắt không cần lý do.

## 6. Quyền

| Mã | Dùng cho | Mặc định |
| --- | --- | --- |
| `ai.ops.edit` | Tạo/sửa quy tắc, ngưỡng | owner/admin |
| `ai.ops.run` | Chạy giám sát, xử lý cảnh báo | owner/admin |
| `ai.ops.approve` | Bật `auto_action`, dừng khẩn cấp | owner/admin |

`ai.use` **không** đủ để chạy hay cấu hình; đủ để đọc cảnh báo.

## 7. Triển khai

```bash
supabase db push --db-url "$SUPABASE_DB_URL"
```
```sql
select count(*) from public.ai_ops_rules;      -- 0 (không seed)
select count(*) from public.ai_ops_alerts;     -- 0
select * from public.ai_ops_settings;          -- rỗng cho tới lần cấu hình đầu
```

Giao diện gọi với `p_tenant = null` để DB tự lấy nhà xe từ JWT. RPC dành cho `service_role` có thể được gọi định kỳ sau khi được phê duyệt; **không có cron trong phiên bản này**:
```sql
select public.ai_ops_run(p_tenant := '<tenant_id>', p_dry_run := false);
```

## 8. Rollback

```sql
begin;
drop function if exists public.ai_ops_run(uuid, boolean);
drop function if exists public.ai_ops_alert_update(uuid, text);
drop function if exists public.ai_ops_rule_set_auto(uuid, boolean);
drop function if exists public.ai_ops_rule_upsert(text, text, text, text, int, int, boolean);
drop function if exists public.ai_ops_emergency_stop(boolean, text);
drop function if exists public.ai_ops_settings_get();
drop function if exists app.ai_ops_detect(uuid, text, int);
drop function if exists app.ai_ops_require(text);
drop function if exists app.ai_log_direct(uuid, text, text);
drop table if exists public.ai_ops_alerts;
drop table if exists public.ai_ops_runs;
drop table if exists public.ai_ops_rules;
drop table if exists public.ai_ops_settings;
drop function if exists app.ai_ops_alerts_guard();
drop function if exists app.ai_ops_runs_immutable();
delete from public.role_permissions where permission_code like 'ai.ops.%';
delete from public.permissions where code like 'ai.ops.%';
commit;
```
```bash
supabase migration repair --status reverted 20261227140000
```

## 9. Giới hạn

- Có tab **Giám sát** trong Command Center: cấu hình quy tắc, chạy thử, chạy thật, cảnh báo, lịch sử và dừng khẩn cấp; nút theo quyền riêng.
- Chưa có job định kỳ gọi `ai_ops_run` (cần quyết định vận hành + phê duyệt riêng); giao diện chạy thủ công.
- Không có hành động nào tự sửa dữ liệu nghiệp vụ — theo đúng chỉ đạo.
