-- SA09: enforce the migration sequence and require traceable evidence before risky steps.
create or replace function public.platform_migration_add_tenant(p_job_id uuid, p_tenant_ref text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant_id uuid;
  v_link_id uuid;
  v_scope text;
  v_job_status text;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;

  select scope,status into v_scope,v_job_status
  from app.migration_jobs where id=p_job_id for update;
  if not found then
    raise exception 'Không tìm thấy job di dời' using errcode = 'P0002';
  end if;
  if v_scope <> 'tenants' then
    raise exception 'Chỉ job có phạm vi nhà xe mới được thêm tenant' using errcode = '55000';
  end if;
  if v_job_status not in ('draft','checking') or exists (
    select 1 from app.migration_steps where job_id=p_job_id and step_number >= 2 and status <> 'pending'
  ) then
    raise exception 'Không thể thêm nhà xe sau khi đã bắt đầu kiểm tra hoặc di dời' using errcode = '55000';
  end if;
  if nullif(trim(coalesce(p_tenant_ref,'')),'') is null then
    raise exception 'Thiếu mã hoặc ID nhà xe' using errcode = '22023';
  end if;

  if p_tenant_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    select id into v_tenant_id from public.tenants where id=p_tenant_ref::uuid;
  else
    select id into v_tenant_id from public.tenants where code=lower(trim(p_tenant_ref));
  end if;
  if v_tenant_id is null then
    raise exception 'Không tìm thấy nhà xe' using errcode = 'P0002';
  end if;

  insert into app.migration_job_tenants(job_id,tenant_id)
  values(p_job_id,v_tenant_id)
  on conflict(job_id,tenant_id) do nothing
  returning id into v_link_id;

  if v_link_id is null then
    select id into v_link_id from app.migration_job_tenants
    where job_id=p_job_id and tenant_id=v_tenant_id;
  end if;

  -- Changing the tenant scope invalidates the prior scope confirmation.
  update app.migration_steps set status='pending',detail='{}'::jsonb,error_message=null,
    started_at=null,completed_at=null
  where job_id=p_job_id and step_number=1;

  return v_link_id;
end;
$$;

create or replace function public.platform_migration_update_step(
  p_job_id uuid,
  p_step_number integer,
  p_status text,
  p_detail jsonb default '{}'::jsonb,
  p_error_message text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_scope text;
  v_missing_prior integer;
  v_step7_status text;
  v_detail jsonb := coalesce(p_detail,'{}'::jsonb);
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if p_step_number is null or p_step_number not between 1 and 8 or p_status is null or p_status not in ('pending','running','ok','failed') then
    raise exception 'Trạng thái bước không hợp lệ; không được bỏ qua bước di dời' using errcode = '22023';
  end if;
  if p_status='failed' and nullif(trim(coalesce(p_error_message,'')),'') is null then
    raise exception 'Bắt buộc ghi rõ lỗi khi đánh dấu bước thất bại' using errcode = '22023';
  end if;

  select scope into v_scope from app.migration_jobs where id=p_job_id for update;
  if not found then
    raise exception 'Không tìm thấy job di dời' using errcode = 'P0002';
  end if;

  if p_status in ('running','ok','failed') and p_step_number between 2 and 7 then
    select count(*) into v_missing_prior
    from app.migration_steps
    where job_id=p_job_id and step_number < p_step_number and status <> 'ok';
    if v_missing_prior > 0 then
      raise exception 'Chỉ được thực hiện bước sau khi tất cả bước trước đã đạt' using errcode = '55000';
    end if;
  end if;

  if p_step_number=1 and p_status='ok' and v_scope='tenants'
     and not exists(select 1 from app.migration_job_tenants where job_id=p_job_id) then
    raise exception 'Phải chọn ít nhất một nhà xe trước khi xác nhận phạm vi di dời' using errcode = '55000';
  end if;

  if p_step_number=2 and p_status='ok' then
    if coalesce(jsonb_typeof(v_detail->'checks'),'') <> 'array' then
      raise exception 'Phải lưu đủ 14 hạng mục kiểm tra trước khi xác nhận bước 2' using errcode = '55000';
    end if;
    if jsonb_array_length(v_detail->'checks') < 14 then
      raise exception 'Phải lưu đủ 14 hạng mục kiểm tra trước khi xác nhận bước 2' using errcode = '55000';
    end if;
  end if;
  if p_step_number=3 and p_status='ok'
     and nullif(trim(coalesce(v_detail->>'notes','')),'') is null then
    raise exception 'Phải lưu kế hoạch di dời trước khi xác nhận bước 3' using errcode = '55000';
  end if;
  if p_step_number=4 and p_status='ok'
     and (nullif(trim(coalesce(v_detail->>'backup_reference','')),'') is null
       or nullif(trim(coalesce(v_detail->>'restore_verification_reference','')),'') is null
       or nullif(trim(coalesce(v_detail->>'dry_run_reference','')),'') is null) then
    raise exception 'Bước 4 cần mã tham chiếu backup, kiểm tra khôi phục và dry-run' using errcode = '55000';
  end if;
  if p_step_number=5 and p_status='ok'
     and nullif(trim(coalesce(v_detail->>'migration_reference','')),'') is null then
    raise exception 'Bước 5 cần mã tham chiếu hoặc biên bản di dời thực tế' using errcode = '55000';
  end if;
  if p_step_number=6 and p_status='ok'
     and nullif(trim(coalesce(v_detail->>'test_report_reference','')),'') is null then
    raise exception 'Bước 6 cần mã tham chiếu báo cáo kiểm thử máy chủ mới' using errcode = '55000';
  end if;

  if p_step_number=7 and p_status in ('running','ok','failed') then
    if nullif(trim(coalesce(v_detail->>'owner_approval_reference','')),'') is null then
      raise exception 'Cutover cần mã tham chiếu phê duyệt của chủ sở hữu' using errcode = '55000';
    end if;
    if p_status='ok' and nullif(trim(coalesce(v_detail->>'cutover_reference','')),'') is null then
      raise exception 'Cutover hoàn tất cần mã tham chiếu biên bản chuyển đổi' using errcode = '55000';
    end if;
  end if;

  if p_step_number=8 and p_status in ('running','ok','failed') then
    select status into v_step7_status from app.migration_steps
    where job_id=p_job_id and step_number=7;
    if coalesce(v_step7_status,'') not in ('running','ok','failed') then
      raise exception 'Chỉ được rollback sau khi đã bắt đầu hoặc thử cutover' using errcode = '55000';
    end if;
    if p_status='ok' and nullif(trim(coalesce(v_detail->>'rollback_reference','')),'') is null then
      raise exception 'Rollback hoàn tất cần mã tham chiếu biên bản khôi phục' using errcode = '55000';
    end if;
  end if;

  update app.migration_steps set status=p_status, detail=v_detail,
    error_message=p_error_message,
    started_at=case when p_status='running' then coalesce(started_at,now()) else started_at end,
    completed_at=case when p_status in ('ok','failed') then now() else null end
  where job_id=p_job_id and step_number=p_step_number;
  if not found then
    raise exception 'Không tìm thấy bước di dời' using errcode = 'P0002';
  end if;

  -- Reopening/failing an earlier step invalidates every later completion.
  if p_status in ('pending','failed') and p_step_number < 8 then
    update app.migration_steps set status='pending',detail='{}'::jsonb,error_message=null,
      started_at=null,completed_at=null
    where job_id=p_job_id and step_number > p_step_number;
  end if;

  update app.migration_jobs set
    status=case
      when p_status='failed' then 'failed'
      when p_status='pending' then 'draft'
      when p_step_number=4 and p_status='running' then 'backing_up'
      when p_step_number=5 and p_status='running' then 'migrating'
      when p_step_number=6 and p_status='running' then 'testing'
      when p_step_number=7 and p_status='running' then 'cutover'
      when p_step_number=7 and p_status='ok' then 'done'
      when p_step_number=8 and p_status='ok' then 'rolled_back'
      else status
    end,
    error_message=case when p_status='failed' then p_error_message when p_status='pending' then null else error_message end,
    completed_at=case
      when p_step_number=7 and p_status='ok' then now()
      when p_step_number=8 and p_status='ok' then now()
      when p_status='pending' then null
      else completed_at
    end
  where id=p_job_id;
end;
$$;
