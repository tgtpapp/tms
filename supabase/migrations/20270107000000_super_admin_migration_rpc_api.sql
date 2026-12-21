-- Public, authenticated-only API for the private app-schema migration tables.
-- All entry points enforce platform-admin authorization inside the database.
create or replace function public.platform_migration_create_job(
  p_scope text,
  p_source_ref text,
  p_dest_ref text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_job_id uuid;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if p_scope not in ('frontend','frontend_backend','database','storage','authentication','tenants','platform')
     or nullif(trim(p_source_ref), '') is null or nullif(trim(p_dest_ref), '') is null then
    raise exception 'Phạm vi, nguồn hoặc đích di dời không hợp lệ' using errcode = '22023';
  end if;
  insert into app.migration_jobs(scope, source_ref, dest_ref, created_by, started_at)
  values (p_scope, trim(p_source_ref), trim(p_dest_ref), auth.uid(), now())
  returning id into v_job_id;
  insert into app.migration_steps(job_id, step_number, step_name)
  select v_job_id, x.n, x.label from (values
    (1,'Chọn nguồn và đích'),(2,'Kiểm tra trước khi di dời'),(3,'Lập kế hoạch di dời'),
    (4,'Backup và Dry Run'),(5,'Di dời'),(6,'Kiểm thử server mới'),(7,'Cutover'),(8,'Rollback')
  ) as x(n,label);
  return v_job_id;
end;
$$;

create or replace function public.platform_migration_list_jobs()
returns table(id uuid, scope text, source_ref text, dest_ref text, status text, error_message text,
  created_by uuid, created_at timestamptz, started_at timestamptz, completed_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query select j.id,j.scope,j.source_ref,j.dest_ref,j.status,j.error_message,j.created_by,
    j.created_at,j.started_at,j.completed_at from app.migration_jobs j order by j.created_at desc;
end;
$$;

create or replace function public.platform_migration_get_steps(p_job_id uuid)
returns table(step_number integer, step_name text, status text, detail jsonb, error_message text,
  started_at timestamptz, completed_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if not exists(select 1 from app.migration_jobs where id=p_job_id) then
    raise exception 'Không tìm thấy job di dời' using errcode = 'P0002';
  end if;
  return query select s.step_number,s.step_name,s.status,s.detail,s.error_message,s.started_at,s.completed_at
    from app.migration_steps s where s.job_id=p_job_id order by s.step_number;
end;
$$;

create or replace function public.platform_migration_get_tenants(p_job_id uuid)
returns table(id uuid, tenant_id uuid, status text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if not exists(select 1 from app.migration_jobs where id=p_job_id) then
    raise exception 'Không tìm thấy job di dời' using errcode = 'P0002';
  end if;
  return query select t.id,t.tenant_id,t.status from app.migration_job_tenants t
    where t.job_id=p_job_id order by t.tenant_id;
end;
$$;

create or replace function public.platform_migration_get_assets(p_job_id uuid)
returns table(id uuid, asset_type text, asset_name text, status text, detail jsonb)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if not exists(select 1 from app.migration_jobs where id=p_job_id) then
    raise exception 'Không tìm thấy job di dời' using errcode = 'P0002';
  end if;
  return query select a.id,a.asset_type,a.asset_name,a.status,a.detail from app.migration_job_assets a
    where a.job_id=p_job_id order by a.asset_type,a.asset_name;
end;
$$;

create or replace function public.platform_migration_add_tenant(p_job_id uuid, p_tenant_ref text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_tenant_id uuid; v_link_id uuid;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if not exists(select 1 from app.migration_jobs where id=p_job_id) then
    raise exception 'Không tìm thấy job di dời' using errcode = 'P0002';
  end if;
  if p_tenant_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    select id into v_tenant_id from public.tenants where id=p_tenant_ref::uuid;
  else
    select id into v_tenant_id from public.tenants where code=trim(p_tenant_ref);
  end if;
  if v_tenant_id is null then raise exception 'Không tìm thấy nhà xe' using errcode = 'P0002'; end if;
  insert into app.migration_job_tenants(job_id,tenant_id) values(p_job_id,v_tenant_id)
    returning id into v_link_id;
  return v_link_id;
end;
$$;

create or replace function public.platform_migration_add_asset(
  p_job_id uuid, p_asset_type text, p_asset_name text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if not exists(select 1 from app.migration_jobs where id=p_job_id) then
    raise exception 'Không tìm thấy job di dời' using errcode = 'P0002';
  end if;
  if p_asset_type not in ('database','storage','domain','tls','auth','edge_function','worker','cron','webhook','frontend_build')
     or nullif(trim(p_asset_name),'') is null then
    raise exception 'Loại hoặc tên tài sản không hợp lệ' using errcode = '22023';
  end if;
  insert into app.migration_job_assets(job_id,asset_type,asset_name)
  values(p_job_id,p_asset_type,trim(p_asset_name)) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.platform_migration_update_step(
  p_job_id uuid, p_step_number integer, p_status text,
  p_detail jsonb default '{}'::jsonb, p_error_message text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if p_step_number not between 1 and 8 or p_status not in ('pending','running','ok','failed','skipped') then
    raise exception 'Trạng thái bước không hợp lệ' using errcode = '22023';
  end if;
  if not exists(select 1 from app.migration_jobs where id=p_job_id) then
    raise exception 'Không tìm thấy job di dời' using errcode = 'P0002';
  end if;
  update app.migration_steps set status=p_status, detail=coalesce(p_detail,'{}'::jsonb),
    error_message=p_error_message,
    started_at=case when p_status='running' then coalesce(started_at,now()) else started_at end,
    completed_at=case when p_status in ('ok','failed','skipped') then now() else null end
    where job_id=p_job_id and step_number=p_step_number;
  if not found then raise exception 'Không tìm thấy bước di dời' using errcode = 'P0002'; end if;
  if p_status='failed' then
    update app.migration_jobs set status='failed',error_message=p_error_message where id=p_job_id;
  end if;
end;
$$;

revoke all on function public.platform_migration_create_job(text,text,text) from public,anon;
revoke all on function public.platform_migration_list_jobs() from public,anon;
revoke all on function public.platform_migration_get_steps(uuid) from public,anon;
revoke all on function public.platform_migration_get_tenants(uuid) from public,anon;
revoke all on function public.platform_migration_get_assets(uuid) from public,anon;
revoke all on function public.platform_migration_add_tenant(uuid,text) from public,anon;
revoke all on function public.platform_migration_add_asset(uuid,text,text) from public,anon;
revoke all on function public.platform_migration_update_step(uuid,integer,text,jsonb,text) from public,anon;
grant execute on function public.platform_migration_create_job(text,text,text) to authenticated;
grant execute on function public.platform_migration_list_jobs() to authenticated;
grant execute on function public.platform_migration_get_steps(uuid) to authenticated;
grant execute on function public.platform_migration_get_tenants(uuid) to authenticated;
grant execute on function public.platform_migration_get_assets(uuid) to authenticated;
grant execute on function public.platform_migration_add_tenant(uuid,text) to authenticated;
grant execute on function public.platform_migration_add_asset(uuid,text,text) to authenticated;
grant execute on function public.platform_migration_update_step(uuid,integer,text,jsonb,text) to authenticated;
