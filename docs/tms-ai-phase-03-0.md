# TMS AI – Phase 03.0: Autonomous Operations

Lưu ý triển khai hiện hành: giới hạn không tự bật `pg_cron`/dispatcher hoặc tự kích hoạt hành động nghiệp vụ vẫn có hiệu lực; ghi chú không triển khai Production bên dưới chỉ thuộc phạm vi nghiệm thu Phase 03.0 ban đầu, không chặn deploy ứng dụng/migration an toàn theo `CLAUDE.md` mục 10.


Migration: `20261227140000_tms_ai_phase_03_0_autonomous.sql`
Forward: `20261227154000_tms_ai_operations_service_guard.sql` (không sửa migration đã áp dụng).
Kiểm thử: `supabase/tests/database/103_tms_ai_phase_03_0.test.sql`

## 1. Nguyên tắc

Bộ giám sát phát hiện vấn đề **từ dữ liệu thật của TMS** và đề xuất xử lý. Migration này
**không có bất kỳ hành động ghi nào vào bảng nghiệp vụ** (xe, km, phiếu sửa chữa, giấy tờ…).

Hành động tự động **duy nhất** được phép là tạo nhiệm vụ AI và yêu cầu phê duyệt riêng — và chỉ khi
quy tắc đã bật `auto_action` bằng mã quyền riêng `ai.ops.approve`. Nhiệm vụ chờ (`cho_duyet`); sau khi một người khác có quyền duyệt thì mới về hàng đợi `cho_giao` để Worker xử lý. Từ chối → `huy`. Không tự ghi bảng nghiệp vụ.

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
| `ai_ops_settings` | Dừng khẩn cấp + lý do, giới hạn cảnh báo; lịch opt-in, dry-run, chu kỳ, timeout, retry và trạng thái lần chạy |
| `ai_ops_rules` | Quy tắc: detector, mức nghiêm trọng, ngưỡng, cooldown, `enabled`, `auto_action` |
| `ai_ops_alerts` | Cảnh báo: đối tượng, căn cứ (`evidence jsonb`), đề xuất, trạng thái, `dedup_key`, `task_id`, `approval_id` |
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

Giao diện gọi với `p_tenant = null` để DB tự lấy nhà xe từ JWT. RPC thủ công mặc định chạy thật (`p_dry_run = false`); chỉ truyền `true` khi muốn chạy thử, không tạo cảnh báo/lịch sử. Truyền `NULL` cho `p_dry_run` bị từ chối, không mặc định sang chạy thật. Vai `service_role` được xác minh từ vai PostgreSQL bên ngoài hàm, không từ JWT role claim; chỉ được chỉ định nhà xe hoạt động. Khi hành động tự động cần phê duyệt, chạy thủ công ghi đúng người yêu cầu; lịch AI không mạo danh người trong lịch sử và chỉ dùng người đã bật lịch làm người yêu cầu phê duyệt nếu có. Scheduler dùng `app.ai_ops_scheduler_tick()` nội bộ; không cho client hoặc `service_role` gọi trực tiếp.

Lịch mặc định **tắt**; nếu người có `ai.ops.approve` bật thì mặc định **dry-run = true**, chu kỳ 60 phút (5–1.440), timeout 30 giây (5–300), tối đa 3 lần thử (1–5). Cấu hình cần `ai_ops_scheduler_config`; trạng thái nền qua `ai_ops_scheduler_status`. Nếu `pg_cron` đã có, migration đăng ký một dispatcher `*/5 * * * *`; nếu chưa có, không tự bật extension và giao diện báo rõ. Dừng khẩn cấp chặn lịch và chạy thủ công; retry dùng backoff 5/10/20… giây (trần 300); timeout được ghi riêng trong cấu hình và lịch sử, khóa advisory toàn cục + từng nhà xe, `SKIP LOCKED` và kiểm tra lại dừng khẩn cấp trong từng lượt.

```sql
select public.ai_ops_run(p_tenant := '<tenant_id>', p_dry_run := false);
select public.ai_ops_scheduler_status();
-- Chỉ người có ai.ops.approve; mặc định dry-run, phải chọn false rõ ràng nếu muốn thật.
select public.ai_ops_scheduler_config(true, true, 60, 30, 3);
```

## 8. Rollback

```sql
begin;
drop function if exists public.ai_ops_scheduler_config(boolean, boolean, int, int, int);
drop function if exists public.ai_ops_scheduler_status();
drop function if exists app.ai_ops_scheduler_tick();
drop function if exists public.ai_ops_run(uuid, boolean);
drop function if exists app.ai_ops_run_internal(uuid, boolean, text, uuid);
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
- Lịch có cơ chế opt-in và cấu hình trong giao diện; dispatcher chỉ có nếu môi trường đã cài `pg_cron`. Không tự bật Agent, không tự triển khai `pg_cron` hoặc chạy Production.
- Không có hành động nào tự sửa dữ liệu nghiệp vụ — theo đúng chỉ đạo.
