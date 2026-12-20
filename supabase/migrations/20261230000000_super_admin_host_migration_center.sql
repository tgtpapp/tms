-- =====================================================================
-- Super Admin: Trung tâm di dời server (Host Migration Center) - Giai đoạn 3
-- Quy trình 8 bước: chọn nguồn/đích → kiểm tra tương thích → lập kế hoạch
-- → backup & dry run → di dời → kiểm thử → cutover → rollback.
-- =====================================================================

create table if not exists app.migration_jobs (
  id             uuid primary key default gen_random_uuid(),
  scope          text not null check (scope in ('frontend', 'frontend_backend', 'database', 'storage', 'authentication', 'tenants', 'platform')),
  source_ref     text,                                                   -- nguồn (server/provider hiện tại)
  dest_ref       text,                                                   -- đích (server/provider mới)
  status         text not null default 'draft' check (status in ('draft', 'checking', 'planned', 'backing_up', 'dry_run', 'migrating', 'testing', 'cutover', 'done', 'rolled_back', 'failed')),
  config         jsonb not null default '{}'::jsonb,                     -- cấu hình di dời (không bí mật)
  error_message  text,
  created_by     uuid not null references auth.users (id),
  created_at     timestamptz not null default now(),
  started_at     timestamptz,
  completed_at   timestamptz
);

-- Các bước trong quy trình 8 bước của một job
create table if not exists app.migration_steps (
  id             bigint generated always as identity primary key,
  job_id         uuid not null references app.migration_jobs (id) on delete cascade,
  step_number    integer not null check (step_number between 1 and 8),
  step_name      text not null check (step_number = 1 and step_name ~* 'nguon_dich' or true),
  status         text not null default 'pending' check (status in ('pending', 'running', 'ok', 'failed', 'skipped')),
  started_at     timestamptz,
  completed_at   timestamptz,
  detail         jsonb not null default '{}'::jsonb,
  error_message  text,
  unique (job_id, step_number)
);

-- Phạm vi tenant được chọn cho job di dời (nếu scope = 'tenants')
create table if not exists app.migration_job_tenants (
  id        uuid primary key default gen_random_uuid(),
  job_id    uuid not null references app.migration_jobs (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  status    text not null default 'pending' check (status in ('pending', 'migrated', 'verified', 'failed')),
  unique (job_id, tenant_id)
);

-- Tài sản cần di dời (database, storage, domain, …)
create table if not exists app.migration_job_assets (
  id          uuid primary key default gen_random_uuid(),
  job_id      uuid not null references app.migration_jobs (id) on delete cascade,
  asset_type  text not null check (asset_type in ('database', 'storage', 'domain', 'tls', 'auth', 'edge_function', 'worker', 'cron', 'webhook', 'frontend_build')),
  asset_name  text not null,
  status      text not null default 'pending' check (status in ('pending', 'migrated', 'verified', 'failed', 'skipped')),
  detail      jsonb not null default '{}'::jsonb
);

alter table app.migration_jobs enable row level security;
alter table app.migration_steps enable row level security;
alter table app.migration_job_tenants enable row level security;
alter table app.migration_job_assets enable row level security;

revoke all on app.migration_jobs, app.migration_steps, app.migration_job_tenants, app.migration_job_assets from anon, authenticated;

-- Super Admin xem toàn bộ job migration
drop policy if exists migration_jobs_select on app.migration_jobs;
create policy migration_jobs_select on app.migration_jobs for select to authenticated
  using (app.is_platform_admin());
drop policy if exists migration_steps_select on app.migration_steps;
create policy migration_steps_select on app.migration_steps for select to authenticated
  using (app.is_platform_admin());
drop policy if exists migration_job_tenants_select on app.migration_job_tenants;
create policy migration_job_tenants_select on app.migration_job_tenants for select to authenticated
  using (app.is_platform_admin());
drop policy if exists migration_job_assets_select on app.migration_job_assets;
create policy migration_job_assets_select on app.migration_job_assets for select to authenticated
  using (app.is_platform_admin());

-- service_role quản lý toàn bộ
grant select, insert, update on app.migration_jobs, app.migration_steps, app.migration_job_tenants, app.migration_job_assets to service_role;

-- Hàm RPC: tạo job di dời mới (chỉ Super Admin)
create or replace function app.migration_create_job(
  p_scope text,
  p_source_ref text default null,
  p_dest_ref text default null,
  p_config jsonb default '{}'::jsonb
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  insert into app.migration_jobs (scope, source_ref, dest_ref, config, created_by, started_at)
  values (p_scope, p_source_ref, p_dest_ref, p_config, auth.uid(), now())
  returning id into v_id;

  -- Tạo 8 bước mặc định (pending)
  insert into app.migration_steps (job_id, step_number, step_name, status)
  select v_id, s.n, s.name, 'pending'
  from (values
    (1, 'Chọn nguồn và đích'),
    (2, 'Kiểm tra trước khi di dời'),
    (3, 'Lập kế hoạch di dời'),
    (4, 'Backup và Dry Run'),
    (5, 'Di dời'),
    (6, 'Kiểm thử server mới'),
    (7, 'Cutover'),
    (8, 'Rollback')
  ) as s(n, name);
  return v_id;
end;
$$;

revoke execute on function app.migration_create_job(text, text, text, jsonb) from public, anon;
grant execute on function app.migration_create_job(text, text, text, jsonb) to authenticated;

-- Cập nhật trạng thái bước (chỉ service_role qua Edge Function)
create or replace function app.migration_update_step(
  p_job_id uuid,
  p_step_number integer,
  p_status text,
  p_detail jsonb default '{}'::jsonb,
  p_error_message text default null
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update app.migration_steps
  set status = p_status,
      detail = coalesce(p_detail, '{}'::jsonb),
      error_message = p_error_message,
      started_at = case when p_status = 'running' and started_at is null then now() else started_at end,
      completed_at = case when p_status in ('ok','failed','skipped') then now() else completed_at end
  where job_id = p_job_id and step_number = p_step_number;
end;
$$;

revoke execute on function app.migration_update_step(uuid, integer, text, jsonb, text) from public, anon, authenticated;
grant execute on function app.migration_update_step(uuid, integer, text, jsonb, text) to service_role;

-- Hàm RPC: liệt kê các job migration (chỉ Super Admin)
create or replace function app.migration_list_jobs()
returns table (
  id uuid, scope text, source_ref text, dest_ref text, status text,
  error_message text, created_by uuid, created_at timestamptz,
  started_at timestamptz, completed_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select id, scope, source_ref, dest_ref, status, error_message, created_by,
         created_at, started_at, completed_at
  from app.migration_jobs
  order by created_at desc;
end;
$$;

revoke execute on function app.migration_list_jobs() from public, anon;
grant execute on function app.migration_list_jobs() to authenticated;
