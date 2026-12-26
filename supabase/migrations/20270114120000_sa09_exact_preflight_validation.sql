-- SA09: validate migration source/target and the exact preflight checklist at the database boundary.
-- This migration is additive; it does not execute or authorize live migration operations.

create or replace function public.platform_migration_create_job(
  p_scope text,
  p_source_ref text,
  p_dest_ref text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_job_id uuid;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;

  -- Explicit IS NULL checks are required: PL/pgSQL IF treats a NULL condition as not true.
  if p_scope is null
     or p_scope not in ('frontend','frontend_backend','database','storage','authentication','tenants','platform')
     or p_source_ref is null
     or nullif(btrim(p_source_ref, E' \t\n\r\f' || chr(11)), '') is null
     or p_dest_ref is null
     or nullif(btrim(p_dest_ref, E' \t\n\r\f' || chr(11)), '') is null then
    raise exception 'Phạm vi, nguồn hoặc đích di dời không hợp lệ' using errcode = '22023';
  end if;

  insert into app.migration_jobs(scope, source_ref, dest_ref, created_by, started_at)
  values (p_scope, btrim(p_source_ref, E' \t\n\r\f' || chr(11)), btrim(p_dest_ref, E' \t\n\r\f' || chr(11)), auth.uid(), now())
  returning id into v_job_id;

  insert into app.migration_steps(job_id, step_number, step_name)
  select v_job_id, x.n, x.label
  from (values
    (1,'Chọn nguồn và đích'),
    (2,'Kiểm tra trước khi di dời'),
    (3,'Lập kế hoạch di dời'),
    (4,'Backup và Dry Run'),
    (5,'Di dời'),
    (6,'Kiểm thử server mới'),
    (7,'Cutover'),
    (8,'Rollback')
  ) as x(n,label);

  return v_job_id;
end;
$$;

create or replace function public.platform_migration_update_step(
  p_job_id uuid,
  p_step_number integer,
  p_status text,
  p_detail jsonb default '{}'::jsonb,
  p_error_message text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_job app.migration_jobs%rowtype;
  v_step app.migration_steps%rowtype;
  v_checks jsonb;
  v_expected_names text[] := array[
    'Dịch vụ AI',
    'Dịch vụ phụ thuộc bên ngoài',
    'Hàm xử lý phía máy chủ',
    'Kho lưu trữ và tệp',
    'Môi trường chạy (Node.js / Deno / Python)',
    'Tác vụ nền và lịch chạy định kỳ',
    'Thư viện phụ thuộc (tên và phiên bản)',
    'Tiện ích mở rộng cơ sở dữ liệu',
    'Tên miền và TLS',
    'Biến môi trường',
    'Webhook và kết nối tích hợp',
    'Xác thực (Supabase Auth, …)',
    'Cấu trúc dữ liệu và chính sách phân quyền',
    'Phiên bản cơ sở dữ liệu'
  ];
  v_actual_names text[];
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if p_step_number is null or p_status is null
     or p_step_number not between 1 and 8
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

  -- No real provider adapters exist yet. Never let a checklist impersonate steps 4–8.
  if p_step_number between 4 and 8 then
    raise exception 'Bước 4–8 đang khóa: chưa có adapter nhà cung cấp và kiểm chứng thao tác thực tế' using errcode = '55000';
  end if;

  if v_step.status not in ('pending','running')
     or (v_step.status = 'running' and p_status = 'running') then
    raise exception 'Không thể sửa hoặc đặt lại bước đã kết thúc' using errcode = '55000';
  end if;
  if p_status in ('running','ok')
     and exists (
       select 1
       from app.migration_steps prior
       where prior.job_id = p_job_id
         and prior.step_number < p_step_number
         and prior.status <> 'ok'
     ) then
    raise exception 'Phải hoàn tất các bước trước theo đúng thứ tự' using errcode = '55000';
  end if;

  if p_status = 'ok' and p_step_number = 1 then
    if nullif(btrim(coalesce(v_job.source_ref, ''), E' \t\n\r\f' || chr(11)), '') is null
       or nullif(btrim(coalesce(v_job.dest_ref, ''), E' \t\n\r\f' || chr(11)), '') is null
       or nullif(btrim(coalesce(p_detail->>'source_ref', ''), E' \t\n\r\f' || chr(11)), '') is null
       or nullif(btrim(coalesce(p_detail->>'dest_ref', ''), E' \t\n\r\f' || chr(11)), '') is null
       or btrim(p_detail->>'source_ref', E' \t\n\r\f' || chr(11)) is distinct from btrim(v_job.source_ref, E' \t\n\r\f' || chr(11))
       or btrim(p_detail->>'dest_ref', E' \t\n\r\f' || chr(11)) is distinct from btrim(v_job.dest_ref, E' \t\n\r\f' || chr(11)) then
      raise exception 'Bước 1 phải xác nhận nguồn và đích không rỗng, đúng với Job' using errcode = '22023';
    end if;
  elsif p_status = 'ok' and p_step_number = 2 then
    v_checks := p_detail->'checks';
    if coalesce(jsonb_typeof(v_checks), '') <> 'array'
       or jsonb_array_length(v_checks) <> cardinality(v_expected_names) then
      raise exception 'Bước 2 phải có đúng 14 hạng mục kiểm tra cố định' using errcode = '22023';
    end if;

    -- Every entry must be an object with an exact approved name and JSON boolean true.
    if exists (
      select 1
      from jsonb_array_elements(v_checks) as item(value)
      where jsonb_typeof(item.value) is distinct from 'object'
         or jsonb_typeof(item.value->'name') is distinct from 'string'
         or jsonb_typeof(item.value->'verified') is distinct from 'boolean'
         or item.value->'verified' is distinct from 'true'::jsonb
         or not ((item.value->>'name') = any(v_expected_names))
    ) then
      raise exception 'Bước 2 chứa hạng mục ngoài danh mục hoặc chưa xác nhận đúng kiểu boolean' using errcode = '22023';
    end if;

    select array_agg(item.value->>'name' order by item.value->>'name')
      into v_actual_names
    from jsonb_array_elements(v_checks) as item(value);

    if v_actual_names is distinct from (
      select array_agg(name order by name) from unnest(v_expected_names) as expected(name)
    ) then
      raise exception 'Bước 2 phải có đủ 14 tên hạng mục cố định, không trùng hoặc thay thế' using errcode = '22023';
    end if;
  elsif p_status = 'ok' and p_step_number = 3 then
    if length(btrim(coalesce(p_detail->>'notes',''))) < 20 then
      raise exception 'Kế hoạch di dời phải có ghi chú tối thiểu 20 ký tự' using errcode = '22023';
    end if;
  end if;

  update app.migration_steps
  set status = p_status,
      detail = coalesce(p_detail, '{}'::jsonb),
      error_message = p_error_message,
      started_at = coalesce(started_at, now()),
      completed_at = case when p_status in ('ok','failed') then now() else null end
  where id = v_step.id;

  if p_status = 'failed' then
    update app.migration_jobs
    set status = 'failed', error_message = p_error_message
    where id = p_job_id;
  elsif p_step_number = 3 and p_status = 'ok' then
    update app.migration_jobs set status = 'planned' where id = p_job_id;
  end if;

  -- Audit is in the same transaction; audit failure rolls the state change back.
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

revoke all on function public.platform_migration_create_job(text,text,text) from public, anon;
revoke all on function public.platform_migration_update_step(uuid,integer,text,jsonb,text) from public, anon;
grant execute on function public.platform_migration_create_job(text,text,text) to authenticated;
grant execute on function public.platform_migration_update_step(uuid,integer,text,jsonb,text) to authenticated;

comment on function public.platform_migration_create_job(text,text,text) is
'SA09: authenticated platform admins only; source and destination must be non-empty at the database boundary.';
comment on function public.platform_migration_update_step(uuid,integer,text,jsonb,text) is
'SA09: steps 1-3 only, exact fixed 14-item checklist and strict source/destination validation; steps 4-8 remain locked until real adapters and independent controls exist.';
