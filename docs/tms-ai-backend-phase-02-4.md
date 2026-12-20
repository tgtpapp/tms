# TMS AI – Backend Phase 02.4

Lưu ý triển khai hiện hành: các dòng bên dưới mô tả ranh giới nghiệm thu của Phase 02.4/PR ban đầu, không phải cổng chặn triển khai toàn ứng dụng. Migration additive, backward-compatible được kiểm tra và phát hành theo `CLAUDE.md` mục 10; chỉ thay đổi phá hủy/rủi ro cao mới cần phê duyệt riêng.


## Phạm vi

Migration `20261213120000_tms_ai_workforce.sql` tạo bốn bảng dữ liệu thật cho AI Workforce:

- `public.ai_agents`: hồ sơ nhân viên AI, trạng thái và phạm vi được phép.
- `public.ai_tasks`: hàng đợi nhiệm vụ, trạng thái, tiến độ, kết quả và lỗi.
- `public.ai_approvals`: yêu cầu cần con người quyết định.
- `public.ai_activity_log`: nhật ký bất biến theo thời gian.

Các RPC tương thích trực tiếp với frontend Phase 02.5:

- `ai_agent_set_status(p_agent uuid, p_status text)`
- `ai_task_assign(p_agent uuid, p_title text, p_scope text[])`
- `ai_task_cancel(p_task uuid, p_reason text)`
- `ai_approval_decide(p_id uuid, p_approve boolean, p_note text)`

## Kiểm soát an toàn

- Mọi bảng bật RLS. `anon` không có quyền; `authenticated` chỉ có SELECT.
- Mọi ghi từ trình duyệt phải qua RPC có `SECURITY DEFINER`, `search_path = ''`, xác thực `auth.uid()`, tenant hiện tại và quyền riêng theo thao tác (`ai.agent.edit`, `ai.task.assign`, `ai.task.approve`).
- RLS đọc yêu cầu `ai.use` và tenant hiện tại.
- `ai_activity_log` là append-only: trigger chặn UPDATE/DELETE kể cả đối với `service_role`.
- Khóa ngoại kép `(tenant_id, id)` ngăn liên kết agent/task chéo nhà xe.
- Người gửi yêu cầu phê duyệt không thể tự phê duyệt.
- `service_role` chỉ dành cho worker/server đáng tin cậy; tuyệt đối không đưa khóa này vào trình duyệt.
- Migration chỉ tạo cấu trúc và RPC. Nó không tạo agent mẫu, không thực thi task, không tự phê duyệt, không chọn/thêm AI provider và không chạy trên production.

### Ma trận quyền

- Đọc dữ liệu Workforce: `ai.use`.
- Bật/tạm dừng nhân viên AI: `ai.agent.edit`.
- Giao/hủy nhiệm vụ: `ai.task.assign`.
- Phê duyệt/từ chối: `ai.task.approve`.

Ba quyền thao tác được đăng ký trong migration và chỉ cấp mặc định cho vai trò `owner` / `admin`; guard nội bộ không cho client gọi trực tiếp.

## Kiểm thử

Chạy bộ pgTAP cùng database test của repository:

```sh
supabase test db
```

File kiểm thử: `supabase/tests/database/98_tms_ai_workforce.test.sql`.

## Triển khai có kiểm soát

1. Review migration và test trong PR.
2. Áp dụng vào local/CI trước; kiểm tra migration history và pgTAP.
3. Chỉ triển khai môi trường staging sau khi được phê duyệt riêng.
4. Production cần một quyết định triển khai riêng; PR này không tự deploy.

## Rollback

Rollback chỉ an toàn trước khi bắt đầu lưu dữ liệu AI thật. Nếu đã có dữ liệu, phải export/backup và có phê duyệt trước khi xóa.

```sql
begin;
drop function if exists public.ai_approval_decide(uuid, boolean, text);
drop function if exists public.ai_task_cancel(uuid, text);
drop function if exists public.ai_task_assign(uuid, text, text[]);
drop function if exists public.ai_agent_set_status(uuid, text);
drop function if exists app.ai_require_permission(text);
drop function if exists app.ai_activity_log_immutable();
drop table if exists public.ai_activity_log;
drop table if exists public.ai_approvals;
drop table if exists public.ai_tasks;
drop table if exists public.ai_agents;
delete from public.role_permissions where permission_code in ('ai.agent.edit', 'ai.task.assign', 'ai.task.approve');
delete from public.permissions where code in ('ai.agent.edit', 'ai.task.assign', 'ai.task.approve');
commit;
```
