-- =====================================================================
-- SA05 – Đối soát run tồn đọng (stale-run reconciliation) + heartbeat cron.
-- Bài toán gốc: 6 run `queued` kẹt từ 25–26/12/2026 (không bao giờ được dispatch,
-- không có workflow GitHub tương ứng) tồn tại vô thời hạn vì không có cơ chế đối
-- soát; và cron tick lỗi/không đánh thức được Edge Function không được ghi nhận.
-- Quy tắc (không bao giờ tự đánh dấu success; không xóa bản ghi; idempotent):
-- - queued/dispatching quá hạn (mặc định 30 phút) → `failure`, lý do
--   stale_pending_no_dispatch (dispatch là đồng bộ trong request);
-- - running mà `worker_last_checked_at` (được worker_claim làm mới mỗi vòng,
--   timeout worker tối đa 45 phút) quá hạn (mặc định 90 phút) → `failure`,
--   lý do stale_worker_lost / stale_worker_no_heartbeat;
-- - run còn tươi → KHÔNG đụng (chống đóng nhầm run đang chạy thật);
-- - mọi chuyển trạng thái ghi bằng chứng vào details (reconcile_*), giữ nguyên
--   lịch sử chi tiết cũ. Chạy sau 20270115000000.
-- =====================================================================

create table if not exists public.platform_self_heal_cron_heartbeats (
  id boolean primary key default true check (id),
  last_tick_at timestamptz not null default now(),
  last_result text not null default 'unknown',
  last_error text,
  updated_at timestamptz not null default now()
);
alter table public.platform_self_heal_cron_heartbeats enable row level security;
revoke all on public.platform_self_heal_cron_heartbeats from public, anon, authenticated;

create or replace function public.platform_self_heal_cron_heartbeat_record(
  p_result text,
  p_error text default null
) returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.platform_self_heal_cron_heartbeats (id, last_tick_at, last_result, last_error, updated_at)
  values (true, now(), left(coalesce(p_result, 'unknown'), 40), p_error, now())
  on conflict (id) do update set
    last_tick_at = now(),
    last_result = left(coalesce(p_result, 'unknown'), 40),
    last_error = p_error,
    updated_at = now();
end; $$;
revoke all on function public.platform_self_heal_cron_heartbeat_record(text, text) from public, anon, authenticated;
grant execute on function public.platform_self_heal_cron_heartbeat_record(text, text) to service_role;

create or replace function public.platform_self_heal_cron_heartbeat_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v record;
begin
  select last_tick_at, last_result, last_error into v
    from public.platform_self_heal_cron_heartbeats where id = true;
  if not found then
    return jsonb_build_object('last_tick_at', null, 'last_result', null, 'last_error', null);
  end if;
  return jsonb_build_object('last_tick_at', v.last_tick_at, 'last_result', v.last_result, 'last_error', v.last_error);
end; $$;
revoke all on function public.platform_self_heal_cron_heartbeat_get() from public, anon, authenticated;
grant execute on function public.platform_self_heal_cron_heartbeat_get() to service_role;

-- Đối soát run tồn đọng. Trả về các run đã chuyển trạng thái (rỗng = không còn
-- run nào cần đối soát → idempotent). Chỉ service_role (Edge Function cron gọi).
create or replace function public.platform_self_heal_runs_reconcile_stale(
  p_pending_stale_minutes integer default 30,
  p_running_stale_minutes integer default 90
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
revoke all on function public.platform_self_heal_runs_reconcile_stale(integer, integer) from public, anon, authenticated;
grant execute on function public.platform_self_heal_runs_reconcile_stale(integer, integer) to service_role;
