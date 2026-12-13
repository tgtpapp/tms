-- TMS AI Backend Phase 02.4 – schema, permission and tenant-boundary checks.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- All four tenant-owned tables must have RLS and explicit browser grants.
select ok((select relrowsecurity from pg_class where oid = 'public.ai_agents'::regclass), 'ai_agents bật RLS');
select ok((select relrowsecurity from pg_class where oid = 'public.ai_tasks'::regclass), 'ai_tasks bật RLS');
select ok((select relrowsecurity from pg_class where oid = 'public.ai_approvals'::regclass), 'ai_approvals bật RLS');
select ok((select relrowsecurity from pg_class where oid = 'public.ai_activity_log'::regclass), 'ai_activity_log bật RLS');

select ok(has_table_privilege('authenticated', 'public.ai_agents', 'SELECT')
  and has_table_privilege('authenticated', 'public.ai_tasks', 'SELECT')
  and has_table_privilege('authenticated', 'public.ai_approvals', 'SELECT')
  and has_table_privilege('authenticated', 'public.ai_activity_log', 'SELECT'),
  'authenticated chỉ được đọc dữ liệu AI Workforce');
select ok(not has_table_privilege('authenticated', 'public.ai_agents', 'INSERT')
  and not has_table_privilege('authenticated', 'public.ai_agents', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.ai_agents', 'DELETE')
  and not has_table_privilege('authenticated', 'public.ai_tasks', 'INSERT')
  and not has_table_privilege('authenticated', 'public.ai_tasks', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.ai_tasks', 'DELETE')
  and not has_table_privilege('authenticated', 'public.ai_approvals', 'INSERT')
  and not has_table_privilege('authenticated', 'public.ai_approvals', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.ai_approvals', 'DELETE')
  and not has_table_privilege('authenticated', 'public.ai_activity_log', 'INSERT')
  and not has_table_privilege('authenticated', 'public.ai_activity_log', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.ai_activity_log', 'DELETE'),
  'Trình duyệt không thể ghi trực tiếp vào bất kỳ bảng AI Workforce nào');
select ok(not has_table_privilege('anon', 'public.ai_agents', 'SELECT')
  and not has_table_privilege('anon', 'public.ai_tasks', 'SELECT')
  and not has_table_privilege('anon', 'public.ai_approvals', 'SELECT')
  and not has_table_privilege('anon', 'public.ai_activity_log', 'SELECT'),
  'anon không có quyền đọc AI Workforce');

-- New action permissions exist and are granted to tenant owner/admin roles only.
select ok((select count(*) = 3 from public.permissions
  where code in ('ai.agent.edit', 'ai.task.assign', 'ai.task.approve')),
  'Ba mã quyền AI Workforce được đăng ký');
select ok(not exists (
  select 1 from public.role_permissions rp
  join public.roles r on r.tenant_id = rp.tenant_id and r.id = rp.role_id
  where rp.permission_code in ('ai.agent.edit', 'ai.task.assign', 'ai.task.approve')
    and r.code not in ('owner', 'admin')
), 'Ba mã quyền quản trị không tự cấp cho vai trò nghiệp vụ khác');

-- Tenant RLS is explicit on every table and never grants cross-tenant visibility.
select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ai_agents'
  and policyname = 'ai_agents_select' and 'authenticated' = any(roles)
  and coalesce(qual, '') like '%current_tenant_id%' and coalesce(qual, '') like '%ai.use%'),
  'ai_agents chỉ đọc trong tenant hiện tại và có ai.use');
select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ai_tasks'
  and policyname = 'ai_tasks_select' and coalesce(qual, '') like '%current_tenant_id%'),
  'ai_tasks lọc tenant hiện tại');
select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ai_approvals'
  and policyname = 'ai_approvals_select' and coalesce(qual, '') like '%current_tenant_id%'),
  'ai_approvals lọc tenant hiện tại');
select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ai_activity_log'
  and policyname = 'ai_activity_log_select' and coalesce(qual, '') like '%current_tenant_id%'),
  'ai_activity_log lọc tenant hiện tại');

-- Composite FKs prevent records from linking to an agent/task belonging to another tenant.
select ok(exists (select 1 from pg_constraint where conrelid = 'public.ai_tasks'::regclass
  and contype = 'f' and pg_get_constraintdef(oid) like '%(tenant_id, agent_id)%'
  and pg_get_constraintdef(oid) like '%ai_agents%'),
  'ai_tasks có khóa ngoại kép tenant_id + agent_id');
select ok(exists (select 1 from pg_constraint where conrelid = 'public.ai_approvals'::regclass
  and contype = 'f' and pg_get_constraintdef(oid) like '%(tenant_id, agent_id)%'
  and pg_get_constraintdef(oid) like '%ai_agents%'),
  'ai_approvals có khóa ngoại kép tenant_id + agent_id');
select ok(exists (select 1 from pg_constraint where conrelid = 'public.ai_approvals'::regclass
  and contype = 'f' and pg_get_constraintdef(oid) like '%(tenant_id, task_id)%'
  and pg_get_constraintdef(oid) like '%ai_tasks%'),
  'ai_approvals có khóa ngoại kép tenant_id + task_id');

-- No browser role can invoke RPC anonymously. Authenticated can invoke guarded RPCs only.
select ok(not has_function_privilege('anon', 'public.ai_agent_set_status(uuid,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.ai_task_assign(uuid,text,text[])', 'EXECUTE')
  and not has_function_privilege('anon', 'public.ai_task_cancel(uuid,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.ai_approval_decide(uuid,boolean,text)', 'EXECUTE'),
  'anon không gọi được các RPC ghi AI Workforce');
select ok(has_function_privilege('authenticated', 'public.ai_agent_set_status(uuid,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.ai_task_assign(uuid,text,text[])', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.ai_task_cancel(uuid,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.ai_approval_decide(uuid,boolean,text)', 'EXECUTE'),
  'authenticated gọi được RPC có guard phía máy chủ');

-- SECURITY DEFINER routines must be hardened and each RPC must enforce its own permission.
select ok(exists (select 1 from pg_proc where oid = 'app.ai_require_permission(text)'::regprocedure
  and prosecdef and coalesce(array_to_string(proconfig, ','), '') like '%search_path=""%'),
  'Guard dùng SECURITY DEFINER và search_path rỗng');
select ok(position('auth.uid()' in pg_get_functiondef('app.ai_require_permission(text)'::regprocedure)) > 0
  and position('app.current_tenant_id()' in pg_get_functiondef('app.ai_require_permission(text)'::regprocedure)) > 0
  and position('app.has_permission' in pg_get_functiondef('app.ai_require_permission(text)'::regprocedure)) > 0,
  'Guard lấy danh tính từ phiên và kiểm tra quyền được truyền bởi RPC');
select ok(position('app.ai_require_permission' in pg_get_functiondef('public.ai_agent_set_status(uuid,text)'::regprocedure)) > 0
  and position('ai.agent.edit' in pg_get_functiondef('public.ai_agent_set_status(uuid,text)'::regprocedure)) > 0
  and position('app.ai_require_permission' in pg_get_functiondef('public.ai_task_assign(uuid,text,text[])'::regprocedure)) > 0
  and position('ai.task.assign' in pg_get_functiondef('public.ai_task_assign(uuid,text,text[])'::regprocedure)) > 0
  and position('app.ai_require_permission' in pg_get_functiondef('public.ai_task_cancel(uuid,text)'::regprocedure)) > 0
  and position('ai.task.assign' in pg_get_functiondef('public.ai_task_cancel(uuid,text)'::regprocedure)) > 0
  and position('app.ai_require_permission' in pg_get_functiondef('public.ai_approval_decide(uuid,boolean,text)'::regprocedure)) > 0
  and position('ai.task.approve' in pg_get_functiondef('public.ai_approval_decide(uuid,boolean,text)'::regprocedure)) > 0,
  'Mỗi RPC gọi guard với mã quyền riêng');
select ok(not has_function_privilege('authenticated', 'app.ai_require_permission(text)', 'EXECUTE'),
  'Client không thể gọi trực tiếp hàm guard nội bộ');
select ok(exists (select 1 from pg_trigger where tgrelid = 'public.ai_activity_log'::regclass
  and tgname = 'ai_activity_log_immutable' and not tgisinternal),
  'Nhật ký có trigger chặn UPDATE/DELETE kể cả service_role');
select ok(position('requested_by' in pg_get_functiondef('public.ai_approval_decide(uuid,boolean,text)'::regprocedure)) > 0
  and position('auth.uid()' in pg_get_functiondef('public.ai_approval_decide(uuid,boolean,text)'::regprocedure)) > 0,
  'Người gửi yêu cầu không thể tự phê duyệt');

-- RPCs use the exact signatures consumed by Phase 02.5.
select ok(to_regprocedure('public.ai_agent_set_status(uuid,text)') is not null
  and to_regprocedure('public.ai_task_assign(uuid,text,text[])') is not null
  and to_regprocedure('public.ai_task_cancel(uuid,text)') is not null
  and to_regprocedure('public.ai_approval_decide(uuid,boolean,text)') is not null,
  'Chữ ký RPC khớp hợp đồng frontend Phase 02.5');

select * from finish();
rollback;
