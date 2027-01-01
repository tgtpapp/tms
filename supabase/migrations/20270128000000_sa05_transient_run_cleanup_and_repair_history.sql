-- SA05: transient execution rows; retain only verified completed repairs.
-- Active rows remain available for checkpoint/resume. Terminal rows are compacted
-- into repair history (only when a successful code-repair worker is evidenced),
-- then deleted by a one-minute cleanup job.

alter table public.platform_self_heal_runs
  add column if not exists completed_at timestamptz;

create table if not exists public.platform_self_heal_repair_history (
  id bigserial primary key,
  source_run_id uuid not null unique,
  requested_at timestamptz not null,
  completed_at timestamptz not null,
  mode text not null check (mode in ('scheduled','manual')),
  repair_items jsonb not null check (jsonb_typeof(repair_items) = 'array'),
  created_at timestamptz not null default now()
);
create index if not exists platform_self_heal_repair_history_completed_idx
  on public.platform_self_heal_repair_history (completed_at desc);
alter table public.platform_self_heal_repair_history enable row level security;
revoke all on public.platform_self_heal_repair_history from public, anon, authenticated;

create or replace function public.platform_self_heal_mark_run_terminal()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status in ('success','failure','cancelled') then
    new.completed_at := coalesce(new.completed_at, now());
  else
    new.completed_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists platform_self_heal_mark_run_terminal_trg on public.platform_self_heal_runs;
create trigger platform_self_heal_mark_run_terminal_trg
before update of status on public.platform_self_heal_runs
for each row execute function public.platform_self_heal_mark_run_terminal();

create or replace function public.platform_self_heal_repair_history_list(
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id bigint,
  source_run_id uuid,
  requested_at timestamptz,
  completed_at timestamptz,
  mode text,
  repair_items jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if p_limit < 1 or p_limit > 100 or p_offset < 0 then
    raise exception 'Tham số phân trang không hợp lệ' using errcode = '22023';
  end if;
  return query
    select h.id,h.source_run_id,h.requested_at,h.completed_at,h.mode,h.repair_items
    from public.platform_self_heal_repair_history h
    order by h.completed_at desc
    limit p_limit offset p_offset;
end;
$$;
revoke execute on function public.platform_self_heal_repair_history_list(integer,integer) from public, anon;
grant execute on function public.platform_self_heal_repair_history_list(integer,integer) to authenticated;

create or replace function public.platform_self_heal_runs_cleanup_terminal(
  p_batch_size integer default 200
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run record;
  v_items jsonb;
  v_deleted integer := 0;
begin
  if p_batch_size < 1 or p_batch_size > 1000 then
    raise exception 'Batch size không hợp lệ' using errcode = '22023';
  end if;

  for v_run in
    select r.id,r.requested_at,r.completed_at,r.mode,r.status,r.details
    from public.platform_self_heal_runs r
    where r.status in ('success','failure','cancelled')
      and r.completed_at is not null
      and r.completed_at <= now() - interval '1 minute'
    order by r.completed_at
    limit p_batch_size
    for update skip locked
  loop
    v_items := null;
    if jsonb_typeof(v_run.details -> 'worker_runs') = 'array' then
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'worker_id', w.item -> 'id',
        'title', w.item -> 'title',
        'branch', w.item -> 'branch',
        'status', w.item -> 'status',
        'conclusion', w.item -> 'conclusion',
        'workflow_url', w.item -> 'url',
        'pull_request_url', w.item -> 'pull_request_url',
        'commit_sha', w.item -> 'head_sha'
      )))
      into v_items
      from jsonb_array_elements(v_run.details -> 'worker_runs') as w(item)
      where coalesce(w.item ->> 'conclusion','') = 'success'
        and coalesce(w.item ->> 'branch','') <> '';
    end if;

    -- OpenCode module tasks finish when a verified Draft PR is found. Preserve
    -- this compact outcome too; it is not a branch-worker CI run.
    if v_run.status = 'success'
       and v_run.details ->> 'module_task_status' = 'draft_pr_ready'
       and coalesce(v_run.details ->> 'draft_pr_url','') <> '' then
      v_items := coalesce(v_items, '[]'::jsonb) || jsonb_build_array(
        jsonb_strip_nulls(jsonb_build_object(
          'result_type', 'opencode_draft_pr',
          'title', coalesce(v_run.details ->> 'module_code','OpenCode task'),
          'status', 'draft_pr_ready',
          'issue_url', v_run.details -> 'issue_url',
          'workflow_url', v_run.details -> 'workflow_run_url',
          'pull_request_url', v_run.details -> 'draft_pr_url',
          'task_id', v_run.details -> 'task_id'
        ))
      );
    end if;

    if coalesce(jsonb_array_length(v_items),0) > 0 then
      insert into public.platform_self_heal_repair_history
        (source_run_id,requested_at,completed_at,mode,repair_items)
      values
        (v_run.id,v_run.requested_at,v_run.completed_at,v_run.mode,v_items)
      on conflict (source_run_id) do nothing;
    end if;

    delete from public.platform_self_heal_runs where id = v_run.id;
    v_deleted := v_deleted + 1;
  end loop;
  return v_deleted;
end;
$$;
revoke all on function public.platform_self_heal_runs_cleanup_terminal(integer) from public, anon, authenticated;
grant execute on function public.platform_self_heal_runs_cleanup_terminal(integer) to service_role;

-- The Super Admin live panel now lists active execution state only.
create or replace function public.platform_self_heal_runs_list()
returns table(id uuid,requested_at timestamptz,status text,mode text,details jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
    select r.id,r.requested_at,r.status,r.mode,r.details
    from public.platform_self_heal_runs r
    where r.status in ('queued','dispatching','running')
    order by r.requested_at desc
    limit 30;
end;
$$;
revoke execute on function public.platform_self_heal_runs_list() from public, anon;
grant execute on function public.platform_self_heal_runs_list() to authenticated;

-- Run creation is operational state, not an audit event. Avoid one permanent
-- audit_logs row per scan/dispatch; settings changes and emergency stops remain audited.
create or replace function public.platform_self_heal_run_now()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if exists(select 1 from public.platform_self_heal_settings where id=true and stop_requested=true) then
    raise exception 'Đang bật dừng khẩn cấp. Hãy lưu lại cấu hình và bật lại trước khi chạy.' using errcode = '55000';
  end if;
  insert into public.platform_self_heal_runs(requested_by,mode,status)
  values(auth.uid(),'manual','queued')
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.platform_self_heal_run_now() from public, anon;
grant execute on function public.platform_self_heal_run_now() to authenticated;

-- Keep terminal rows only for a short hand-off window; active checkpoints are untouched.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'platform-self-heal-cleanup-terminal';
    perform cron.schedule(
      'platform-self-heal-cleanup-terminal',
      '* * * * *',
      'select public.platform_self_heal_runs_cleanup_terminal(200)'
    );
  else
    raise notice 'SA05 cleanup job not scheduled: pg_cron is unavailable.';
  end if;
end;
$$;

-- Existing terminal rows predate completed_at; mark them terminal now so this
-- migration's initial cleanup compacts verified repairs and removes transient logs.
update public.platform_self_heal_runs
set completed_at = now() - interval '2 minutes'
where status in ('success','failure','cancelled')
  and completed_at is null;

-- Remove legacy audit duplicates created for every manual scan request.
-- Configuration changes and Emergency Stop audit events are deliberately retained.
delete from public.audit_logs
where entity = 'platform_self_heal_run'
  and action = 'request';

-- Compact already-finished rows on migration so legacy run logs do not keep accumulating.
select public.platform_self_heal_runs_cleanup_terminal(1000);
