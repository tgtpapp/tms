# Backend Phase 02.4 — AI Workforce (nhân viên AI & điều hành)

Tài liệu triển khai và khôi phục cho migration `20261227090000_ai_workforce_phase_02_4.sql`.
**Chỉ backend**: bảng dữ liệu + RPC + RLS. Không giao diện, không nhà cung cấp AI mới,
không Edge Function, không đổi kiến trúc hiện hữu.

## 1. Phạm vi

| Hạng mục | Nội dung |
| --- | --- |
| Bảng mới | `ai_task_kinds`, `ai_agents`, `ai_tasks`, `ai_approvals`, `ai_activity_log` |
| RPC đọc | `ai_workforce_list_agents()`, `ai_workforce_list_tasks(p_status)`, `ai_workforce_list_approvals(p_status)`, `ai_workforce_list_activity(p_limit)` |
| RPC ghi | `ai_agent_create`, `ai_agent_set_status`, `ai_task_assign`, `ai_task_cancel`, `ai_approval_request`, `ai_approval_decide` |
| Mã quyền mới | `ai.agent.edit`, `ai.task.assign`, `ai.task.approve` (dùng lại `ai.use` đã có) |
| Trigger | `ai_agents_check_kinds`, `ai_agent_immutable_cols`, `ai_activity_log_immutable`, `ai_approvals_guard_status`, `touch_updated_at`, `write_audit` |
| Kiểm thử | `supabase/tests/database/74_ai_workforce_phase_02_4.test.sql` (pgTAP) |

Ngoài phạm vi (không làm ở Phase 02.4): giao diện, Edge Function, gọi nhà cung cấp AI,
Phase 02.5 / 02.6.

## 2. Nguyên tắc bảo mật đã áp dụng

1. **Mặc định từ chối.** Mỗi bảng: `revoke all ... from public, anon, authenticated`, sau đó
   chỉ `grant select` cho `authenticated`. `anon` không có quyền nào.
2. **Client không ghi thẳng bảng.** Mọi thay đổi trạng thái đi qua RPC `security definer`,
   kiểm tra quyền và nhà xe ngay trên server.
3. **Không tin dữ liệu client gửi.** Quyền chỉ suy ra từ `auth.uid()` →
   `public.user_roles` → `public.role_permissions` qua `app.has_permission(...)`. Không có
   tham số nào của RPC mang ý nghĩa "quyền".
4. **Chống chéo nhà xe ở tầng khoá ngoại.** `ai_tasks` và `ai_approvals` dùng FK tổ hợp
   `(tenant_id, agent_id)` / `(tenant_id, task_id)`, nên không thể trỏ sang bản ghi của nhà
   xe khác kể cả khi bỏ qua kiểm tra ở RPC.
5. **Nhật ký bất biến.** `ai_activity_log` chặn UPDATE/DELETE bằng trigger, không chỉ bằng
   grant.
6. **Trạng thái hệ thống không do client đặt.** `ai_approvals.status = 'het_han'` chỉ được
   đặt bởi hàm definer khi hủy nhiệm vụ (cờ `app.ai_system` chỉ sống trong giao dịch đó).

### Ma trận quyền

| Thao tác | Mã quyền | Ai được cấp mặc định |
| --- | --- | --- |
| Xem nhân viên / nhiệm vụ / phê duyệt / nhật ký | `ai.use` | owner, admin (đã cấp từ trước) |
| Tạo, bật / tạm dừng nhân viên AI | `ai.agent.edit` | owner, admin |
| Giao & hủy nhiệm vụ, tạo yêu cầu phê duyệt | `ai.task.assign` | owner, admin |
| Duyệt / từ chối yêu cầu | `ai.task.approve` | owner, admin |

Ba mã mới **chỉ** cấp cho `owner` và `admin`; không cấp cho nhóm nghiệp vụ nào khác. Quản
trị nhà xe có thể tự tạo vai trò tuỳ biến và gán `ai.agent.edit` + `ai.task.assign` mà
**không** gán `ai.task.approve` — các quyền tách rời để nguyên tắc "người tạo không tự duyệt"
khả thi.

> Quy ước hệ thống: mã quyền **không** kết thúc bằng `.manage` (kiểm bằng
> `supabase/tests/database/30_phan_quyen_o.test.sql`), nên dùng `.edit` / `.assign` / `.approve`.

## 3. Luồng trạng thái

```
ai_tasks:    cho_giao ──► dang_chay ──► xong
                 │             │
                 │             ├──► loi
                 └──► cho_duyet ┴──► huy   (hủy: bắt buộc lý do ≥ 3 ký tự)

ai_approvals: cho_duyet ──► da_duyet | tu_choi   (từ chối: bắt buộc lý do)
                  └──────► het_han               (hệ thống đặt khi nhiệm vụ bị hủy)
```

- Duyệt yêu cầu → nhiệm vụ liên quan sang `dang_chay`.
- Từ chối yêu cầu → nhiệm vụ sang `loi`, ghi lý do vào `ai_tasks.loi`.
- Hủy nhiệm vụ → mọi yêu cầu `cho_duyet` của nhiệm vụ đó thành `het_han`.

## 4. Triển khai

### 4.1 Trước khi chạy

- [ ] Kiểm tra CI xanh: job `Kiểm tra + kiểm thử` (bước `supabase test db` chạy toàn bộ
      pgTAP, gồm tệp 74).
- [ ] Sao lưu: `supabase db dump` hoặc snapshot trên dashboard.
- [ ] Xác nhận đang trỏ **đúng** project: đối chiếu `SUPABASE_DB_URL` / project ref.
- [ ] Thông báo cửa sổ triển khai; migration chỉ thêm bảng mới, không sửa bảng cũ.

### 4.2 Các bước

```bash
# 1) Xem trước thay đổi
supabase db diff --linked

# 2) Đẩy migration (dùng đúng DB đích, KHÔNG chạy trên production khi chưa được duyệt)
supabase db push --db-url "$SUPABASE_DB_URL"

# 3) Kiểm chứng sau triển khai
psql "$SUPABASE_DB_URL" -c "\d public.ai_agents"
psql "$SUPABASE_DB_URL" -c "select code, module, name from public.permissions where code like 'ai.%';"
psql "$SUPABASE_DB_URL" -c "select r.code, rp.permission_code
  from public.role_permissions rp join public.roles r on r.tenant_id = rp.tenant_id and r.id = rp.role_id
  where rp.permission_code in ('ai.agent.edit','ai.task.assign','ai.task.approve') order by 1,2;"
```

### 4.3 Sau khi chạy — kiểm chứng nhanh bằng SQL

```sql
-- RLS phải bật trên cả 5 bảng
select relname, relrowsecurity from pg_class
 where relname like 'ai\_%' and relkind = 'r';

-- authenticated chỉ có SELECT, không có quyền ghi
select grantee, table_name, string_agg(privilege_type, ',' order by privilege_type) as quyen
  from information_schema.role_table_grants
 where table_name like 'ai\_%' and grantee in ('authenticated','anon')
 group by 1,2 order by 1,2;

-- Không có bản ghi AI nào tồn tại trước khi người dùng tạo (migration không seed dữ liệu nhà xe)
select count(*) from public.ai_agents;
```

Kỳ vọng: `relrowsecurity = true` cho 5 bảng; `authenticated` chỉ có `SELECT`;
`anon` không xuất hiện; `count(*) = 0`.

## 5. Khôi phục (rollback)

Migration chỉ **thêm** đối tượng mới; không bảng/cột/hàm hiện hữu nào bị sửa hay xoá. Vì vậy
rollback an toàn là **gỡ đối tượng mới**; ứng dụng cũ không phụ thuộc chúng.

> ⚠️ Lệnh dưới **xoá dữ liệu** trong các bảng AI. Chạy `pg_dump` các bảng `ai_*` trước nếu cần
> giữ lịch sử.

```sql
begin;

-- 1) RPC
drop function if exists public.ai_workforce_list_agents();
drop function if exists public.ai_workforce_list_tasks(text);
drop function if exists public.ai_workforce_list_approvals(text);
drop function if exists public.ai_workforce_list_activity(int);
drop function if exists public.ai_agent_create(text, text, text, text[]);
drop function if exists public.ai_agent_set_status(uuid, text);
drop function if exists public.ai_task_assign(uuid, text, text, text, smallint, timestamptz);
drop function if exists public.ai_task_cancel(uuid, text);
drop function if exists public.ai_approval_decide(uuid, boolean, text);
drop function if exists public.ai_approval_request(text, text, uuid, smallint, timestamptz);

-- 2) Bảng (thứ tự con → cha)
drop table if exists public.ai_activity_log;
drop table if exists public.ai_approvals;
drop table if exists public.ai_tasks;
drop table if exists public.ai_agents;
drop table if exists public.ai_task_kinds;

-- 3) Hàm phụ trợ
drop function if exists app.ai_approvals_guard_status();
drop function if exists app.ai_activity_log_immutable();
drop function if exists app.ai_agent_immutable_cols();
drop function if exists app.ai_agents_check_kinds();
drop function if exists app.ai_log(uuid, text, text, text, uuid, uuid, uuid);

-- 4) Mã quyền mới (giữ lại ai.use / ai.data.view / ai.analyze vì chúng có trước phase này)
delete from public.role_permissions
 where permission_code in ('ai.agent.edit', 'ai.task.assign', 'ai.task.approve');
delete from public.permissions
 where code in ('ai.agent.edit', 'ai.task.assign', 'ai.task.approve');

commit;
```

Sau rollback, gỡ tệp migration nếu muốn trạng thái lịch sử khớp:

```bash
supabase migration repair --status reverted 20261227090000
```

## 6. Kiểm thử

| Loại | Tệp / lệnh | Nội dung |
| --- | --- | --- |
| pgTAP | `supabase/tests/database/74_ai_workforce_phase_02_4.test.sql` | Cấu trúc bảng, RLS bật, mặc định từ chối, ma trận quyền, chéo nhà xe 2 chiều, anon/không JWT, bất biến nhật ký, không tự nâng quyền |

Hai nhà xe A/B với 6 loại tài khoản: super admin, chủ A, quản trị A, nhân viên chỉ `ai.use`,
nhân viên có `ai.agent.edit` + `ai.task.assign` nhưng **không** `ai.task.approve`, chủ B. Test khẳng định:

- Client không đọc được dữ liệu nhà xe khác ở **cả** tầng RPC **và** tầng bảng.
- Bốn thao tác ghi chéo nhà xe (đổi trạng thái, hủy, duyệt, giao việc) đều bị `P0002`.
- Người không có quyền ghi nhận `42501`; anon không gọi được RPC nào.
- Nhật ký không sửa/xoá được **kể cả** với `service_role` (trigger bất biến).

## 7. Ghi chú vận hành

- `ai_activity_log` tăng trưởng theo thao tác; `ai_workforce_list_activity` giới hạn
  `1..200` dòng mỗi lần nên giao diện không tải cả bảng. Khi cần, thêm job lưu trữ riêng
  (ngoài phạm vi Phase 02.4).
- Không có secrets nào trong migration hay trong nhật ký AI.
- Migration không bật/tắt bất kỳ nhà cung cấp AI nào và không liên quan Classic UI.
