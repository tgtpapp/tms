-- SA05: pending reconciliation must use live GitHub evidence.
-- A dispatch request can be accepted while its workflow waits in a GitHub concurrency
-- group. Do not mark the DB row failed solely because requested_at is older than 30m.
drop function if exists public.platform_self_heal_runs_reconcile_stale(integer, integer);
create function public.platform_self_heal_runs_reconcile_stale(
  p_pending_stale_minutes integer default 30,
  p_running_stale_minutes integer default 90,
  p_active_pending_run_ids uuid[] default '{}'::uuid[],
  p_active_issue_numbers bigint[] default '{}'::bigint[]
)
returns table(run_id uuid, old_status text, new_status text, reason text, evidence jsonb)
language plpgsql security definer set search_path = '' as $$
declare
  v_run record;
  v_checked_ms bigint;
  v_requested_ms bigint;
  v_age bigint;
  v_stale bigint;
  v_reason text;
  v_threshold bigint;
begin
  if p_pending_stale_minutes < 1 or p_running_stale_minutes < 1 then
    raise exception 'Ngưỡng đối soát không hợp lệ' using errcode = '22023';
  end if;

  -- 1) queued/dispatching quá hạn chưa dispatch (dispatch là đồng bộ: quá hạn là chết).
  for v_run in
    select id, status, requested_at
    from public.platform_self_heal_runs
    where status in ('queued', 'dispatching')
      and requested_at < now() - make_interval(mins => p_pending_stale_minutes)
      and not (id = any(coalesce(p_active_pending_run_ids, '{}'::uuid[])))
      and not exists (
        select 1
        from unnest(coalesce(p_active_issue_numbers, '{}'::bigint[])) as active(issue_number)
        where active.issue_number = case
          when details ->> 'issue_number' ~ '^[0-9]+
    for update
  loop
    update public.platform_self_heal_runs
      set status = 'failure',
          details = details || jsonb_build_object(
            'reconcile_reason', 'stale_pending_no_dispatch',
            'reconciled_at', now(),
            'reconcile_threshold_minutes', p_pending_stale_minutes,
            'reconcile_evidence', jsonb_build_object(
              'requested_at', v_run.requested_at,
              'stale_minutes', floor(extract(epoch from (now() - v_run.requested_at)) / 60)
            ))
      where id = v_run.id and status = v_run.status;
    run_id := v_run.id; old_status := v_run.status; new_status := 'failure';
    reason := 'stale_pending_no_dispatch';
    evidence := jsonb_build_object('requested_at', v_run.requested_at,
      'stale_minutes', floor(extract(epoch from (now() - v_run.requested_at)) / 60));
    return next;
  end loop;

  -- 2) running mất tim đập của worker: `worker_last_checked_at` do worker_claim làm mới
  --    mỗi vòng; quá hạn ngưỡng = worker chắc chắn đã chết (timeout worker 45 phút).
  for v_run in
    select id, requested_at, coalesce(details ->> 'worker_last_checked_at', '') as last_checked
    from public.platform_self_heal_runs
    where status = 'running'
    order by requested_at asc
    for update
  loop
    v_requested_ms := (extract(epoch from v_run.requested_at) * 1000)::bigint;
    if coalesce(v_run.last_checked, '') = '' then
      v_checked_ms := null;
    else
      begin
        v_checked_ms := (extract(epoch from (v_run.last_checked::timestamptz)) * 1000)::bigint;
      exception when others then v_checked_ms := null;
      end;
    end if;
    v_reason := null;
    v_threshold := p_running_stale_minutes;
    if v_checked_ms is null then
      v_age := (extract(epoch from now()) * 1000)::bigint - v_requested_ms;
      if v_age > v_threshold * 60000 then
        v_reason := 'stale_worker_no_heartbeat';
        v_stale := floor(v_age / 60000);
      end if;
    else
      v_age := (extract(epoch from now()) * 1000)::bigint - v_checked_ms;
      if v_age > v_threshold * 60000 then
        v_reason := 'stale_worker_lost';
        v_stale := floor(v_age / 60000);
      end if;
    end if;
    if v_reason is not null then
      update public.platform_self_heal_runs
        set status = 'failure',
            details = details || jsonb_build_object(
              'reconcile_reason', v_reason,
              'reconciled_at', now(),
              'reconcile_threshold_minutes', v_threshold,
              'reconcile_evidence', jsonb_build_object(
                'requested_at', v_run.requested_at,
                'worker_last_checked_at', nullif(v_run.last_checked, ''),
                'stale_minutes', v_stale
              ))
        where id = v_run.id and status = 'running';
      run_id := v_run.id; old_status := 'running'; new_status := 'failure';
      reason := v_reason;
      evidence := jsonb_build_object('requested_at', v_run.requested_at,
        'worker_last_checked_at', nullif(v_run.last_checked, ''), 'stale_minutes', v_stale);
      return next;
    end if;
  end loop;
end; $$; then (details ->> 'issue_number')::bigint
          else null
        end
      )
    order by requested_at asc
    for update
  loop
    update public.platform_self_heal_runs
      set status = 'failure',
          details = details || jsonb_build_object(
            'reconcile_reason', 'stale_pending_no_dispatch',
            'reconciled_at', now(),
            'reconcile_threshold_minutes', p_pending_stale_minutes,
            'reconcile_evidence', jsonb_build_object(
              'requested_at', v_run.requested_at,
              'stale_minutes', floor(extract(epoch from (now() - v_run.requested_at)) / 60)
            ))
      where id = v_run.id and status = v_run.status;
    run_id := v_run.id; old_status := v_run.status; new_status := 'failure';
    reason := 'stale_pending_no_dispatch';
    evidence := jsonb_build_object('requested_at', v_run.requested_at,
      'stale_minutes', floor(extract(epoch from (now() - v_run.requested_at)) / 60));
    return next;
  end loop;

  -- 2) running mất tim đập của worker: `worker_last_checked_at` do worker_claim làm mới
  --    mỗi vòng; quá hạn ngưỡng = worker chắc chắn đã chết (timeout worker 45 phút).
  for v_run in
    select id, requested_at, coalesce(details ->> 'worker_last_checked_at', '') as last_checked
    from public.platform_self_heal_runs
    where status = 'running'
    order by requested_at asc
    for update
  loop
    v_requested_ms := (extract(epoch from v_run.requested_at) * 1000)::bigint;
    if coalesce(v_run.last_checked, '') = '' then
      v_checked_ms := null;
    else
      begin
        v_checked_ms := (extract(epoch from (v_run.last_checked::timestamptz)) * 1000)::bigint;
      exception when others then v_checked_ms := null;
      end;
    end if;
    v_reason := null;
    v_threshold := p_running_stale_minutes;
    if v_checked_ms is null then
      v_age := (extract(epoch from now()) * 1000)::bigint - v_requested_ms;
      if v_age > v_threshold * 60000 then
        v_reason := 'stale_worker_no_heartbeat';
        v_stale := floor(v_age / 60000);
      end if;
    else
      v_age := (extract(epoch from now()) * 1000)::bigint - v_checked_ms;
      if v_age > v_threshold * 60000 then
        v_reason := 'stale_worker_lost';
        v_stale := floor(v_age / 60000);
      end if;
    end if;
    if v_reason is not null then
      update public.platform_self_heal_runs
        set status = 'failure',
            details = details || jsonb_build_object(
              'reconcile_reason', v_reason,
              'reconciled_at', now(),
              'reconcile_threshold_minutes', v_threshold,
              'reconcile_evidence', jsonb_build_object(
                'requested_at', v_run.requested_at,
                'worker_last_checked_at', nullif(v_run.last_checked, ''),
                'stale_minutes', v_stale
              ))
        where id = v_run.id and status = 'running';
      run_id := v_run.id; old_status := 'running'; new_status := 'failure';
      reason := v_reason;
      evidence := jsonb_build_object('requested_at', v_run.requested_at,
        'worker_last_checked_at', nullif(v_run.last_checked, ''), 'stale_minutes', v_stale);
      return next;
    end if;
  end loop;
end; $$;
