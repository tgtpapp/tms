-- SA05: distinguish a scheduler tick that did not dispatch work from a successful repair.
-- Keep skipped runs transient: they are not repairs and must never enter repair history.

alter table public.platform_self_heal_runs
  drop constraint if exists platform_self_heal_runs_status_check;

alter table public.platform_self_heal_runs
  add constraint platform_self_heal_runs_status_check
  check (status in ('queued','dispatching','running','success','failure','cancelled','skipped'));

create or replace function public.platform_self_heal_mark_run_terminal()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status in ('success','failure','cancelled','skipped') then
    new.completed_at := coalesce(new.completed_at, now());
  else
    new.completed_at := null;
  end if;
  return new;
end;
$$;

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
    where r.status in ('success','failure','cancelled','skipped')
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
