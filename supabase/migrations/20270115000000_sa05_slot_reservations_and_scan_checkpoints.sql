-- =====================================================================
-- SA05 – Đặt chỗ nguyên tử (slot reservation) + checkpoint quét sâu.
-- Sửa gốc rễ: (A) race đếm-rồi-hành-động cho phép vượt max_concurrent_opencode_runs
-- và max_concurrent_branches khi nhiều request dispatch đồng thời; nhiệm vụ trùng;
-- Issue mồ côi; (B) Stop khẩn cấp cần một lever thu hồi slot tức thời; (D) quét sâu
-- timeout mất tiến độ phải quét lại từ đầu.
-- Cơ chế nguyên tử: slot_claim khóa hàng platform_self_heal_settings FOR UPDATE —
-- CÙNG Ổ KHÓA với platform_self_heal_worker_claim / platform_self_heal_stop —
-- nên Stop và claim không thể chen nhau (stop thắng hoặc claim thắng, không mờ ảo).
-- Unique partial index (kind, scope) WHERE released_at IS NULL chặn hai agent cùng
-- sửa một nhánh / cùng một nhiệm vụ. Chạy sau 20270114000000.
-- =====================================================================

create table if not exists public.platform_self_heal_slots (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('opencode', 'branch')),
  scope text not null,
  run_id uuid references public.platform_self_heal_runs(id) on delete set null,
  issue_number bigint,
  workflow_run_id bigint,
  claimed_at timestamptz not null default now(),
  released_at timestamptz,
  released_reason text
);
alter table public.platform_self_heal_slots enable row level security;
revoke all on public.platform_self_heal_slots from public, anon, authenticated;

-- Mỗi (kind, scope) chỉ có MỘT slot hoạt động: chặn nhiệm vụ trùng / hai agent một nhánh.
create unique index if not exists platform_self_heal_slots_active_scope_uidx
  on public.platform_self_heal_slots (kind, scope)
  where released_at is null;
create index if not exists platform_self_heal_slots_active_kind_idx
  on public.platform_self_heal_slots (kind, claimed_at)
  where released_at is null;

create table if not exists public.platform_self_heal_scan_checkpoints (
  run_id uuid primary key references public.platform_self_heal_runs(id) on delete cascade,
  commit_sha text not null,
  depth text not null check (depth in ('quick', 'deep')),
  status text not null default 'running' check (status in ('running', 'complete', 'partial', 'failed', 'cancelled')),
  planned_files integer not null default 0,
  processed_paths jsonb not null default '[]'::jsonb,
  failed_paths jsonb not null default '[]'::jsonb,
  findings jsonb not null default '[]'::jsonb,
  error text,
  updated_at timestamptz not null default now()
);
alter table public.platform_self_heal_scan_checkpoints enable row level security;
revoke all on public.platform_self_heal_scan_checkpoints from public, anon, authenticated;

create index if not exists platform_self_heal_scan_checkpoints_resume_idx
  on public.platform_self_heal_scan_checkpoints (commit_sha, depth, updated_at);

-- Claim slot nguyên tử. Trả về 'claimed' | 'duplicate' | 'at_capacity' | 'stopped'.
create or replace function public.platform_self_heal_slot_claim(
  p_kind text,
  p_scope text,
  p_max smallint,
  p_run_id uuid default null,
  p_issue_number bigint default null,
  p_ttl_minutes integer default 75
) returns text language plpgsql security definer set search_path = '' as $$
declare
  v_stop boolean;
  v_active integer;
begin
  if p_kind not in ('opencode', 'branch') or coalesce(p_scope, '') = '' or coalesce(p_max, 0) < 1 then
    raise exception 'Tham số slot không hợp lệ' using errcode = '22023';
  end if;
  -- Ổ khóa chung với stop/worker_claim: Stop bật trong lúc claim → claim thua ngay.
  select stop_requested into v_stop from public.platform_self_heal_settings where id = true for update;
  if not found or coalesce(v_stop, true) then return 'stopped'; end if;

  -- Nhả slot cùng scope đã chết (quá TTL) để run crash không chặn vĩnh viễn phạm vi này.
  update public.platform_self_heal_slots
    set released_at = now(), released_reason = 'stale_ttl'
    where kind = p_kind and scope = p_scope and released_at is null
      and claimed_at < now() - make_interval(mins => greatest(p_ttl_minutes, 1));

  -- Trùng nhiệm vụ/branch: kiểm tra TRƯỚC hạn mức để thông báo chính xác
  -- (cùng scope còn hoạt động là 'duplicate', dù hạn mức còn trống hay đã đầy).
  if exists (select 1 from public.platform_self_heal_slots
             where kind = p_kind and scope = p_scope and released_at is null
               and claimed_at >= now() - make_interval(mins => greatest(p_ttl_minutes, 1))) then
    return 'duplicate';
  end if;

  -- Hạn mức đồng thời: đếm slot hoạt động (trong TTL) của cùng kind.
  select count(*) into v_active
    from public.platform_self_heal_slots
    where kind = p_kind and released_at is null
      and claimed_at >= now() - make_interval(mins => greatest(p_ttl_minutes, 1));
  if v_active >= p_max then return 'at_capacity'; end if;

  begin
    insert into public.platform_self_heal_slots (kind, scope, run_id, issue_number)
    values (p_kind, p_scope, p_run_id, p_issue_number);
    return 'claimed';
  exception when unique_violation then
    -- Lưới an toàn race: hai claim cùng scope chen nhau giữa hai lần kiểm tra
    -- (chưa thể xảy ra khi toàn bộ claim chạy trong một lock settings row, nhưng
    -- vẫn giữ để index là ràng buộc cuối cùng) → 'duplicate'.
    return 'duplicate';
  end;
end; $$;
revoke all on function public.platform_self_heal_slot_claim(text, text, smallint, uuid, bigint, integer) from public, anon, authenticated;
grant execute on function public.platform_self_heal_slot_claim(text, text, smallint, uuid, bigint, integer) to service_role;

create or replace function public.platform_self_heal_slot_release(
  p_kind text,
  p_scope text,
  p_reason text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.platform_self_heal_slots
    set released_at = now(), released_reason = left(p_reason, 80)
    where kind = p_kind and scope = p_scope and released_at is null;
end; $$;
revoke all on function public.platform_self_heal_slot_release(text, text, text) from public, anon, authenticated;
grant execute on function public.platform_self_heal_slot_release(text, text, text) to service_role;

-- Stop khẩn cấp: thu hồi TOÀN BỘ slot hoạt động (lever tức thời, không chờ sweep).
create or replace function public.platform_self_heal_slot_release_all(
  p_reason text
) returns integer language plpgsql security definer set search_path = '' as $$
declare v_released integer;
begin
  update public.platform_self_heal_slots
    set released_at = now(), released_reason = left(p_reason, 80)
    where released_at is null;
  get diagnostics v_released = row_count;
  return v_released;
end; $$;
revoke all on function public.platform_self_heal_slot_release_all(text) from public, anon, authenticated;
grant execute on function public.platform_self_heal_slot_release_all(text) to service_role;

-- Dọn slot chết (TTL) — an toàn vì TTL > timeout workflow lớn nhất.
create or replace function public.platform_self_heal_slot_sweep(
  p_ttl_minutes integer default 75
) returns integer language plpgsql security definer set search_path = '' as $$
declare v_released integer;
begin
  update public.platform_self_heal_slots
    set released_at = now(), released_reason = 'stale_ttl'
    where released_at is null
      and claimed_at < now() - make_interval(mins => greatest(p_ttl_minutes, 1));
  get diagnostics v_released = row_count;
  return v_released;
end; $$;
revoke all on function public.platform_self_heal_slot_sweep(integer) from public, anon, authenticated;
grant execute on function public.platform_self_heal_slot_sweep(integer) to service_role;

create or replace function public.platform_self_heal_slot_active_count(p_kind text)
returns integer language plpgsql stable security definer set search_path = '' as $$
declare v_count integer;
begin
  select count(*) into v_count
    from public.platform_self_heal_slots
    where kind = p_kind and released_at is null;
  return v_count;
end; $$;
revoke all on function public.platform_self_heal_slot_active_count(text) from public, anon, authenticated;
grant execute on function public.platform_self_heal_slot_active_count(text) to service_role;

-- Checkpoint quét sâu: ghi/đọc tiến độ cho lượt quét (service role của Edge Function).
create or replace function public.platform_self_heal_scan_checkpoint_upsert(
  p_run_id uuid,
  p_commit_sha text,
  p_depth text,
  p_status text,
  p_planned_files integer,
  p_processed jsonb,
  p_failed jsonb,
  p_findings jsonb,
  p_error text default null
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('running', 'complete', 'partial', 'failed', 'cancelled') then
    raise exception 'Trạng thái checkpoint không hợp lệ' using errcode = '22023';
  end if;
  insert into public.platform_self_heal_scan_checkpoints
    (run_id, commit_sha, depth, status, planned_files, processed_paths, failed_paths, findings, error, updated_at)
  values (p_run_id, p_commit_sha, p_depth, p_status, p_planned_files, p_processed, p_failed, p_findings, p_error, now())
  on conflict (run_id) do update set
    commit_sha = excluded.commit_sha,
    depth = excluded.depth,
    status = excluded.status,
    planned_files = excluded.planned_files,
    processed_paths = excluded.processed_paths,
    failed_paths = excluded.failed_paths,
    findings = excluded.findings,
    error = excluded.error,
    updated_at = now();
end; $$;
revoke all on function public.platform_self_heal_scan_checkpoint_upsert(uuid, text, text, text, integer, jsonb, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.platform_self_heal_scan_checkpoint_upsert(uuid, text, text, text, integer, jsonb, jsonb, jsonb, text) to service_role;

-- Nhận checkpoint còn dở của lượt khác (cùng commit + depth, trong cửa sổ 24h) để resume.
create or replace function public.platform_self_heal_scan_checkpoint_adopt(
  p_run_id uuid,
  p_commit_sha text,
  p_depth text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_source record;
begin
  select * into v_source
    from public.platform_self_heal_scan_checkpoints
    where commit_sha = p_commit_sha and depth = p_depth
      and status in ('running', 'partial')
      and run_id <> p_run_id
      and updated_at > now() - interval '24 hours'
    order by updated_at desc
    limit 1;
  if not found then return null; end if;
  insert into public.platform_self_heal_scan_checkpoints
    (run_id, commit_sha, depth, status, planned_files, processed_paths, failed_paths, findings, error, updated_at)
  values (p_run_id, p_commit_sha, p_depth, 'running', v_source.planned_files,
          v_source.processed_paths, v_source.failed_paths, v_source.findings,
          format('adopted_from:%s', v_source.run_id), now())
  on conflict (run_id) do nothing;
  return jsonb_build_object(
    'adopted_from', v_source.run_id,
    'processed_paths', v_source.processed_paths,
    'failed_paths', v_source.failed_paths,
    'findings', v_source.findings,
    'planned_files', v_source.planned_files
  );
end; $$;
revoke all on function public.platform_self_heal_scan_checkpoint_adopt(uuid, text, text) from public, anon, authenticated;
grant execute on function public.platform_self_heal_scan_checkpoint_adopt(uuid, text, text) to service_role;
