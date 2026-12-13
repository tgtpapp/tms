# TMS AI – Phase 02.7: AI Agent Workforce

Migration: `20261213180000_tms_ai_phase_02_7_workforce.sql`
Kiểm thử: `supabase/tests/database/100_tms_ai_phase_02_7.test.sql`

## 1. Quan hệ với Phase 02.4

Phase 02.7 **mở rộng**, không thay thế:

| Đối tượng 02.4 | Phase 02.7 làm gì |
| --- | --- |
| `ai_agents` | thêm 6 cột (`capabilities`, `template_code`, `revoked_at`, `revoked_by`, `revoked_reason`, `created_by`), thêm trạng thái `thu_hoi`. Không xoá cột nào. |
| `ai_tasks`, `ai_approvals`, `ai_activity_log` | không đổi |
| `ai_agent_set_status` | giữ chữ ký, thân hàm kiểm thu hồi **trước** khi ghi |
| `ai_task_assign`, `ai_task_cancel`, `ai_approval_decide` | không đổi |
| `scope text[]` | giữ nguyên, được ghi song song với `capabilities` để Command Center không vỡ |

## 2. Danh mục nghiệp vụ (12)

Mỗi nghiệp vụ khoá ngoại vào **mã quyền có thật** trong `public.permissions`. Không thêm quyền mới.

| Nghiệp vụ | Nhóm | Mã quyền | Chỉ đọc |
| --- | --- | --- | --- |
| `trip.read` | điều hành | `trip.view` | ✓ |
| `trip.plan` | điều hành | `trip.edit` | |
| `dispatch.read` | điều hành | `trip.view` | ✓ |
| `dispatch.assign` | điều hành | `trip.edit` | |
| `vehicle.read` | phương tiện | `vehicle.view` | ✓ |
| `vehicle.maintain` | phương tiện | `vehicle.edit` | |
| `cash.read` | tài chính | `report.view` | ✓ |
| `cash.reconcile` | tài chính | `report.view` | ✓ |
| `staff.read` | nhân sự | `staff.view` | ✓ |
| `staff.update` | nhân sự | `staff.edit` | |

| `report.build` | phân tích | `report.view` | ✓ |
| `audit.read` | phân tích | `audit.read` | ✓ |

Migration có khối kiểm: nếu bất kỳ `permission_code` nào không tồn tại, migration **đỏ ngay** thay vì tạo dữ liệu hỏng.

## 3. Bảy vị trí nghiệp vụ

| Mã | Vị trí | Nghiệp vụ mặc định |
| --- | --- | --- |
| `dieu_hanh_van_tai` | AI điều hành vận tải | `trip.read`, `dispatch.read`, `staff.read`, `report.build` |
| `dieu_phoi_xe_lai` | AI điều phối xe và lái xe | `dispatch.read`, `dispatch.assign`, `trip.read`, `staff.read` |
| `quan_ly_phuong_tien` | AI quản lý phương tiện | `vehicle.read`, `vehicle.maintain` |
| `ke_toan` | AI kế toán | `cash.read`, `cash.reconcile`, `report.build` |
| `nhan_su` | AI nhân sự | `staff.read`, `staff.update` |
| `cham_soc_khach_hang` | AI chăm sóc khách hàng | `trip.read` |
| `phan_tich_bao_cao` | AI phân tích và báo cáo quản trị | `report.build`, `trip.read`, `cash.read`, `vehicle.read`, `audit.read` |

## 4. RPC mới

| RPC | Quyền cần | Làm gì |
| --- | --- | --- |
| `ai_agent_create(code, name, template, capabilities?, description?)` | `ai.agent.edit` | Tạo nhân viên AI theo vị trí; kiểm người tạo có đủ quyền cho **từng** nghiệp vụ |
| `ai_agent_set_capabilities(agent, capabilities[])` | `ai.agent.edit` | Đổi nghiệp vụ trong phạm vi vị trí |
| `ai_agent_revoke(agent, reason)` | `ai.agent.edit` | Thu hồi quyền: dừng agent, xoá nghiệp vụ, hủy nhiệm vụ dở |
| `ai_agent_restore(agent, capabilities?)` | `ai.agent.edit` | Gỡ thu hồi → `tam_dung` |
| `ai_workforce_agent_contracts()` | `ai.use` hoặc admin | Đọc hợp đồng nhân viên AI kèm nghiệp vụ |

Hàm nội bộ: `app.ai_agent_can(agent, capability)` — kiểm cả phía agent và phía người gọi.

## 5. Ma trận chống nâng quyền

```
Người dùng ──có──> mã quyền nghiệp vụ (public.permissions)
                        ▲
                        │ khoá ngoại
                ai_capabilities.permission_code
                        ▲
                        │ phần tử mảng
                ai_agents.capabilities
```

Để một agent **thực sự dùng được** nghiệp vụ `X`:

1. `ai_agents.status = 'hoat_dong'` và `revoked_at is null`
2. `ai_agents.capabilities` chứa `X`
3. `ai_capabilities[X].permission_code` = `P`
4. **Người đang gọi** có `P` trong chính nhà xe đó (`app.is_tenant_admin() or app.has_permission(P)`)

Thiếu bất kỳ điều kiện nào → `app.ai_agent_can()` trả `false`.

## 6. Triển khai

```bash
# 1) Kiểm CI xanh (job "Kiểm tra + kiểm thử", bước supabase test db)
# 2) Sao lưu
supabase db dump -f backup-truoc-02-7.sql
# 3) Xem trước
supabase db diff --linked
# 4) Đẩy migration
supabase db push --db-url "$SUPABASE_DB_URL"
# 5) Kiểm chứng
```

```sql
-- Danh mục đã nạp
select count(*) from public.ai_capabilities;          -- ≥ 12
select count(*) from public.ai_role_templates;        -- 7
-- Không nghiệp vụ nào trỏ tới quyền không tồn tại
select c.code from public.ai_capabilities c
 where not exists (select 1 from public.permissions p where p.code = c.permission_code);
-- Cột mới đã có
select column_name from information_schema.columns
 where table_name = 'ai_agents' and column_name in
       ('capabilities','template_code','revoked_at','revoked_by','revoked_reason','created_by');
```

Migration **không** tạo agent mẫu, **không** tạo nhiệm vụ, **không** chạy trên production.

## 7. Rollback

An toàn: Phase 02.7 không xoá dữ liệu của Phase 02.4.

```sql
begin;

-- 1) RPC mới
drop function if exists public.ai_workforce_agent_contracts();
drop function if exists public.ai_agent_restore(uuid, text[]);
drop function if exists public.ai_agent_revoke(uuid, text);
drop function if exists public.ai_agent_set_capabilities(uuid, text[]);
drop function if exists public.ai_agent_create(text, text, text, text[], text);

-- 2) Phục hồi ai_agent_set_status bản Phase 02.4 (không kiểm thu hồi)
create or replace function public.ai_agent_set_status(p_agent uuid, p_status text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_tenant uuid := app.ai_require_permission('ai.agent.edit'); v_name text;
begin
  if p_agent is null or p_status is null or p_status not in ('hoat_dong', 'tam_dung') then
    raise exception 'Dữ liệu trạng thái nhân viên AI không hợp lệ' using errcode = '22023';
  end if;
  update public.ai_agents set status = p_status
   where tenant_id = v_tenant and id = p_agent
   returning name into v_name;
  if not found then
    raise exception 'Không tìm thấy nhân viên AI trong nhà xe hiện tại' using errcode = 'P0002';
  end if;
  insert into public.ai_activity_log (tenant_id, agent_id, level, message, actor_id)
  values (v_tenant, p_agent, 'info',
          case when p_status = 'hoat_dong' then 'Đã kích hoạt nhân viên AI: ' else 'Đã tạm dừng nhân viên AI: ' end || v_name,
          auth.uid());
end;
$$;
revoke execute on function public.ai_agent_set_status(uuid, text) from public, anon;
grant execute on function public.ai_agent_set_status(uuid, text) to authenticated, service_role;

-- 3) Trigger + hàm nội bộ
drop trigger if exists ai_agents_check_capabilities on public.ai_agents;
drop function if exists app.ai_agents_check_capabilities();
drop function if exists app.ai_agent_can(uuid, text);

-- 4) Cột mới (kiểm tra không còn agent ở trạng thái thu_hoi trước)
select count(*) from public.ai_agents where status = 'thu_hoi';  -- phải = 0, nếu không hãy xử lý trước
alter table public.ai_agents drop constraint if exists ai_agents_status_check;
alter table public.ai_agents add constraint ai_agents_status_check
  check (status in ('hoat_dong', 'tam_dung', 'nhap'));
alter table public.ai_agents
  drop column if exists capabilities,
  drop column if exists template_code,
  drop column if exists revoked_at,
  drop column if exists revoked_by,
  drop column if exists revoked_reason,
  drop column if exists created_by;

-- 5) Bảng danh mục
drop table if exists public.ai_role_templates;
drop table if exists public.ai_capabilities;

commit;
```

Sau rollback, đánh dấu lịch sử migration:

```bash
supabase migration repair --status reverted 20261213180000
```

## 8. Giới hạn đã biết

- **Chưa có giao diện.** Màn hình tạo nhân viên AI cần cập nhật `AICommandCenter.tsx`, để PR frontend riêng.
- **BLOCKED (02.7.6):** báo cáo tiến độ / kết quả do agent tự thực thi phụ thuộc Worker Phase 02.6 chưa tồn tại. Phase 02.7 đã chuẩn bị schema (`ai_tasks.progress/result/error`), quyền (`service_role`) và luồng ghi, nhưng không tự ghi kết quả.
- Chưa khai báo capability gửi/trả lời khách hàng: quyền cũ `ticket.sell` đã bị migration phân quyền thay bằng `sell.*`; không có quyền nghiệp vụ chuyên biệt để ánh xạ an toàn. Vị trí chăm sóc khách hàng hiện chỉ được tra cứu chuyến (`trip.read`), không được gửi phản hồi.
- `ai_agents.created_by` **không** có khoá ngoại tới `auth.users`: agent do hệ thống/migration tạo có `created_by = null` là hợp lệ.
