-- =====================================================================
-- TMS AI Coding Agent: tác vụ lập trình trực tiếp cấp nền tảng.
-- Chỉ Super Admin được tạo/đọc tác vụ; tenant không có quyền bảng hay RPC.
-- Khóa tuần tự một workspace, chống trùng theo idempotency key, rate-limit
-- và lưu đầy đủ trạng thái/Issue/branch/Draft PR/checks/lỗi để theo dõi bền vững.
-- Không lưu token hay secret; nội dung yêu cầu được che bí mật trước khi lưu.
-- =====================================================================

create table public.platform_coding_tasks (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users(id) on delete restrict,
  idempotency_key text not null check (idempotency_key ~ '^[A-Za-z0-9._:-]{8,120}$'),
  source_request_id uuid unique references public.platform_code_requests(id) on delete set null,
  workspace_key text not null default 'tms' check (workspace_key = 'tms'),
  request_text text not null check (length(trim(request_text)) between 3 and 6000),
  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'failed', 'timed_out', 'cancelled')),
  summary text check (summary is null or length(summary) <= 4000),
  error text check (error is null or length(error) <= 4000),
  branch text check (branch is null or length(branch) <= 200),
  github_issue_number integer unique check (github_issue_number is null or github_issue_number > 0),
  github_issue_url text,
  github_run_id bigint unique,
  run_url text,
  pr_number integer check (pr_number is null or pr_number > 0),
  pr_url text,
  pr_draft boolean,
  checks jsonb not null default '{}'::jsonb check (length(checks::text) <= 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  dispatched_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  unique (created_by, idempotency_key)
);

-- Chỉ một tác vụ đang chờ/đang chạy trên cùng workspace để hai coding agent
-- không thể sửa cùng lúc. Race condition vẫn bị chặn bởi unique index này.
create unique index platform_coding_tasks_one_active_idx
  on public.platform_coding_tasks (workspace_key)
  where status in ('queued', 'running');

create index platform_coding_tasks_created_idx
  on public.platform_coding_tasks (created_at desc);

alter table public.platform_coding_tasks enable row level security;
revoke all on public.platform_coding_tasks from public, anon, authenticated;
grant select, insert, update, delete on public.platform_coding_tasks to service_role;

-- Tạo tác vụ từ Super Admin. Kiểm tra quyền trong database, không tin frontend.
-- Trả về deduplicated = true nếu cùng idempotency key/source request đã tồn tại.
create function public.platform_coding_task_create(
  p_request_text text,
  p_idempotency_key text default null,
  p_source_request_id uuid default null
)
returns table (task_id uuid, task_status text, deduplicated boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_key text := nullif(trim(coalesce(p_idempotency_key, '')), '');
  v_text text;
  v_existing public.platform_coding_tasks%rowtype;
  v_id uuid;
  v_recent integer;
begin
  if v_actor is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được gửi tác vụ AI Code Agent' using errcode = '42501';
  end if;

  if v_key is null then
    v_key := gen_random_uuid()::text;
  end if;
  if length(v_key) < 8 or length(v_key) > 120 or v_key !~ '^[A-Za-z0-9._:-]+$' then
    raise exception 'Mã chống trùng không hợp lệ' using errcode = '22023';
  end if;

  select * into v_existing
  from public.platform_coding_tasks t
  where t.created_by = v_actor and t.idempotency_key = v_key;
  if found then
    return query select v_existing.id, v_existing.status, true;
    return;
  end if;

  if p_source_request_id is not null then
    select * into v_existing
    from public.platform_coding_tasks t
    where t.source_request_id = p_source_request_id;
    if found then
      return query select v_existing.id, v_existing.status, true;
      return;
    end if;

    select r.request_text into v_text
    from public.platform_code_requests r
    where r.id = p_source_request_id and r.status = 'approved';
    if not found then
      raise exception 'Yêu cầu hỗ trợ chưa được duyệt hoặc không tồn tại' using errcode = 'P0002';
    end if;
  else
    v_text := p_request_text;
  end if;

  v_text := trim(coalesce(v_text, ''));
  if length(v_text) < 3 or length(v_text) > 6000 then
    raise exception 'Nội dung yêu cầu phải từ 3 đến 6000 ký tự' using errcode = '22023';
  end if;

  -- Tối đa 5 tác vụ mới / 10 phút / Super Admin; lượt gửi trùng cùng key không bị tính.
  select count(*) into v_recent
  from public.platform_coding_tasks t
  where t.created_by = v_actor and t.created_at > now() - interval '10 minutes';
  if v_recent >= 5 then
    raise exception 'Bạn gửi quá nhiều tác vụ trong thời gian ngắn; vui lòng thử lại sau ít phút' using errcode = '54000';
  end if;

  if exists (
    select 1 from public.platform_coding_tasks t
    where t.workspace_key = 'tms' and t.status in ('queued', 'running')
  ) then
    raise exception 'Đang có tác vụ AI Code Agent khác xử lý trên workspace; vui lòng chờ hoàn tất' using errcode = '55P03';
  end if;

  begin
    insert into public.platform_coding_tasks (
      created_by, idempotency_key, source_request_id, workspace_key, request_text
    )
    values (
      v_actor, v_key, p_source_request_id, 'tms', app.support_code_agent_redact(v_text)
    )
    returning id into v_id;
  exception when unique_violation then
    select * into v_existing
    from public.platform_coding_tasks t
    where (t.created_by = v_actor and t.idempotency_key = v_key)
       or (p_source_request_id is not null and t.source_request_id = p_source_request_id)
    limit 1;
    if found then
      return query select v_existing.id, v_existing.status, true;
      return;
    end if;
    raise exception 'Đang có tác vụ AI Code Agent khác xử lý trên workspace; vui lòng chờ hoàn tất' using errcode = '55P03';
  end;

  insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
  values (
    null,
    v_actor,
    'create',
    'platform_coding_task',
    v_id::text,
    jsonb_build_object('status', 'queued', 'source_request_id', p_source_request_id)
  );

  return query select v_id, 'queued'::text, false;
end;
$$;
revoke execute on function public.platform_coding_task_create(text, text, uuid) from public, anon, authenticated;
grant execute on function public.platform_coding_task_create(text, text, uuid) to authenticated;

-- Danh sách tác vụ cấp nền tảng, chỉ Super Admin. Không trả người tạo/key nội bộ.
create function public.platform_coding_task_list()
returns table (
  id uuid,
  source_request_id uuid,
  request_text text,
  status text,
  summary text,
  error text,
  branch text,
  github_issue_number integer,
  github_issue_url text,
  github_run_id bigint,
  run_url text,
  pr_number integer,
  pr_url text,
  pr_draft boolean,
  checks jsonb,
  created_at timestamptz,
  updated_at timestamptz,
  dispatched_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được xem tác vụ AI Code Agent' using errcode = '42501';
  end if;
  return query
    select t.id, t.source_request_id, t.request_text, t.status, t.summary, t.error, t.branch,
           t.github_issue_number, t.github_issue_url, t.github_run_id, t.run_url,
           t.pr_number, t.pr_url, t.pr_draft, t.checks,
           t.created_at, t.updated_at, t.dispatched_at, t.started_at, t.finished_at
    from public.platform_coding_tasks t
    order by t.created_at desc
    limit 100;
end;
$$;
revoke execute on function public.platform_coding_task_list() from public, anon, authenticated;
grant execute on function public.platform_coding_task_list() to authenticated;
