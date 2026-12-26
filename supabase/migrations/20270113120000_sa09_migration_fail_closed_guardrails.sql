-- SA09: fail-closed migration workflow guardrails.
-- Historical migrations remain immutable; this migration hardens the exposed RPCs.
create or replace function public.platform_migration_update_step(
  p_job_id uuid, p_step_number integer, p_status text,
  p_detail jsonb default '{}'::jsonb, p_error_message text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_job app.migration_jobs%rowtype;
  v_step app.migration_steps%rowtype;
  v_checks jsonb;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if p_step_number not between 1 and 8
     or p_status not in ('running','ok','failed') then
    raise exception 'Chỉ cho phép chuyển trạng thái pending → running/ok/failed; không được bỏ qua hoặc reset bước' using errcode = '22023';
  end if;

  select j.* into v_job
  from app.migration_jobs j
  where j.id = p_job_id
  for update;
  if not found then
    raise exception 'Không tìm thấy job di dời' using errcode = 'P0002';
  end if;

  select s.* into v_step
  from app.migration_steps s
  where s.job_id = p_job_id and s.step_number = p_step_number
  for update;
  if not found then
    raise exception 'Không tìm thấy bước di dời' using errcode = 'P0002';
  end if;

  -- This repository has no executable backup/migration/test/cutover/rollback adapters.
  -- Do not let the checklist impersonate real infrastructure operations.
  if p_step_number between 4 and 8 then
    raise exception 'Bước 4–8 đang khóa: chưa có adapter nhà cung cấp và kiểm chứng thao tác thực tế' using errcode = '55000';
  end if;

  if v_step.status not in ('pending','running')
     or (v_step.status = 'running' and p_status = 'running') then
    raise exception 'Không thể sửa hoặc đặt lại bước đã kết thúc' using errcode = '55000';
  end if;
  if p_status in ('running','ok')
     and exists (
       select 1 from app.migration_steps prior
       where prior.job_id = p_job_id
         and prior.step_number < p_step_number
         and prior.status <> 'ok'
     ) then
    raise exception 'Phải hoàn tất các bước trước theo đúng thứ tự' using errcode = '55000';
  end if;

  if p_status = 'ok' and p_step_number = 1 then
    if nullif(trim(coalesce(p_detail->>'source_ref','')), '') is distinct from v_job.source_ref
       or nullif(trim(coalesce(p_detail->>'dest_ref','')), '') is distinct from v_job.dest_ref then
      raise exception 'Bước 1 phải xác nhận đúng máy chủ nguồn và đích của Job' using errcode = '22023';
    end if;
  elsif p_status = 'ok' and p_step_number = 2 then
    v_checks := p_detail->'checks';
    if coalesce(jsonb_typeof(v_checks), '') <> 'array' then
      raise exception 'Bước 2 cần danh sách kiểm tra dạng mảng' using errcode = '22023';
    end if;
    if jsonb_array_length(v_checks) <> 14
       or (select count(distinct checks.value->>'name')
           from jsonb_array_elements(v_checks) as checks(value)) <> 14
       or exists (
         select 1
         from jsonb_array_elements(v_checks) as checks(value)
         where coalesce(checks.value->>'name','') = ''
            or coalesce(checks.value->>'verified','false') <> 'true'
       ) then
      raise exception 'Bước 2 cần đủ 14 hạng mục kiểm tra có xác nhận' using errcode = '22023';
    end if;
  elsif p_status = 'ok' and p_step_number = 3 then
    if length(trim(coalesce(p_detail->>'notes',''))) < 20 then
      raise exception 'Kế hoạch di dời phải có ghi chú tối thiểu 20 ký tự' using errcode = '22023';
    end if;
  end if;

  update app.migration_steps
  set status = p_status,
      detail = coalesce(p_detail, '{}'::jsonb),
      error_message = p_error_message,
      started_at = case when p_status = 'running' then coalesce(started_at, now()) else coalesce(started_at, now()) end,
      completed_at = case when p_status in ('ok','failed') then now() else null end
  where id = v_step.id;

  if p_status = 'failed' then
    update app.migration_jobs
    set status = 'failed', error_message = p_error_message
    where id = p_job_id;
  elsif p_step_number = 3 and p_status = 'ok' then
    update app.migration_jobs set status = 'planned' where id = p_job_id;
  end if;

  -- Audit is part of this transaction: a failed audit rolls back the state change.
  perform public.platform_write_audit(
    'update',
    'migration_step',
    p_job_id::text || ':' || p_step_number::text,
    jsonb_build_object(
      'job_id', p_job_id,
      'step_number', p_step_number,
      'old_status', v_step.status,
      'new_status', p_status,
      'evidence_keys', coalesce((select jsonb_agg(keys.key) from jsonb_object_keys(coalesce(p_detail,'{}'::jsonb)) as keys(key)), '[]'::jsonb),
      'error_present', p_error_message is not null
    )
  );
end;
$$;

create or replace function public.platform_migration_add_tenant(p_job_id uuid, p_tenant_ref text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant_id uuid;
  v_link_id uuid;
  v_job app.migration_jobs%rowtype;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  select j.* into v_job from app.migration_jobs j where j.id = p_job_id for update;
  if not found then raise exception 'Không tìm thấy job di dời' using errcode = 'P0002'; end if;
  if v_job.scope <> 'tenants' or v_job.status <> 'draft'
     or exists (select 1 from app.migration_steps s where s.job_id=p_job_id and s.step_number=2 and s.status <> 'pending') then
    raise exception 'Phạm vi tenant đã khóa hoặc Job không thuộc phạm vi tenant' using errcode = '55000';
  end if;
  if p_tenant_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    select t.id into v_tenant_id from public.tenants t where t.id = p_tenant_ref::uuid;
  else
    select t.id into v_tenant_id from public.tenants t where t.code = trim(p_tenant_ref);
  end if;
  if v_tenant_id is null then raise exception 'Không tìm thấy nhà xe' using errcode = 'P0002'; end if;
  insert into app.migration_job_tenants(job_id,tenant_id) values(p_job_id,v_tenant_id)
  returning id into v_link_id;
  perform public.platform_write_audit('create','migration_job_tenant',v_link_id::text,
    jsonb_build_object('job_id',p_job_id,'tenant_id',v_tenant_id));
  return v_link_id;
end;
$$;

create or replace function public.platform_migration_add_asset(
  p_job_id uuid, p_asset_type text, p_asset_name text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_job app.migration_jobs%rowtype;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  select j.* into v_job from app.migration_jobs j where j.id = p_job_id for update;
  if not found then raise exception 'Không tìm thấy job di dời' using errcode = 'P0002'; end if;
  if v_job.status <> 'draft'
     or exists (select 1 from app.migration_steps s where s.job_id=p_job_id and s.step_number=2 and s.status <> 'pending') then
    raise exception 'Danh sách tài sản đã khóa sau khi bắt đầu kiểm tra' using errcode = '55000';
  end if;
  if p_asset_type not in ('database','storage','domain','tls','auth','edge_function','worker','cron','webhook','frontend_build')
     or nullif(trim(p_asset_name),'') is null then
    raise exception 'Loại hoặc tên tài sản không hợp lệ' using errcode = '22023';
  end if;
  insert into app.migration_job_assets(job_id,asset_type,asset_name)
  values(p_job_id,p_asset_type,trim(p_asset_name))
  returning id into v_id;
  perform public.platform_write_audit('create','migration_job_asset',v_id::text,
    jsonb_build_object('job_id',p_job_id,'asset_type',p_asset_type,'asset_name',trim(p_asset_name)));
  return v_id;
end;
$$;

revoke all on function public.platform_migration_update_step(uuid,integer,text,jsonb,text) from public, anon;
revoke all on function public.platform_migration_add_tenant(uuid,text) from public, anon;
revoke all on function public.platform_migration_add_asset(uuid,text,text) from public, anon;
grant execute on function public.platform_migration_update_step(uuid,integer,text,jsonb,text) to authenticated;
grant execute on function public.platform_migration_add_tenant(uuid,text) to authenticated;
grant execute on function public.platform_migration_add_asset(uuid,text,text) to authenticated;

comment on function public.platform_migration_update_step(uuid,integer,text,jsonb,text) is
'SA09 fail-closed workflow: steps 1-3 only, ordered transitions, structured evidence, transactional audit; steps 4-8 blocked until real provider adapters and independent cutover controls exist.';
