-- Bind the Vexere auto-apply wrapper to one verified tenant/service-date scope.
-- The browser supplies route_id/direction for every existing trip row; these extra
-- JSON keys are ignored by import_schedule but checked here before any mutation.
do $vexere_scope$
declare
  v_definition text;
  v_decl_old text := $old$  v_result jsonb;
begin$old$;
  v_decl_new text := $new$  v_result jsonb;
  v_source_day date;
  v_source_day_count integer;
begin$new$;
  v_anchor text := $anchor$  -- Insert master data inside this transaction. Any later error rolls all of it back.$anchor$;
  v_validation text := $validation$  if current_setting('app.vexere_auto_apply', true) = 'on' then
    if (select count(*) from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)))
         <> (select count(distinct nullif(e ->> 'trip_id', '')) from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e)
       or cardinality(coalesce(p_reopen_ids, '{}'::uuid[]))
         <> (select count(distinct r.id) from unnest(coalesce(p_reopen_ids, '{}'::uuid[])) r(id))
       or cardinality(coalesce(p_cancel_ids, '{}'::uuid[]))
         <> (select count(distinct c.id) from unnest(coalesce(p_cancel_ids, '{}'::uuid[])) c(id))
       or coalesce(p_reopen_ids, '{}'::uuid[]) && coalesce(p_cancel_ids, '{}'::uuid[])
       or exists (
         select 1 from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e
         where (e ->> 'trip_id')::uuid = any(coalesce(p_cancel_ids, '{}'::uuid[]))
       ) then
      raise exception 'Snapshot Vexere có trip_id trùng hoặc một chuyến vừa xếp vừa hủy'
        using errcode = '22023';
    end if;
    -- Vexere may create trips, but must map to existing tenant-owned route/vehicle/staff
    -- masters. It may not create or mutate master data through this RPC.
    if jsonb_array_length(coalesce(p_new_routes, '[]'::jsonb)) > 0
       or jsonb_array_length(coalesce(p_new_vehicles, '[]'::jsonb)) > 0
       or jsonb_array_length(coalesce(p_new_staff, '[]'::jsonb)) > 0 then
      raise exception 'Vexere phải ánh xạ danh mục tuyến/xe/lái hiện có; không tự tạo danh mục'
        using errcode = '22023';
    end if;

    if cardinality(coalesce(p_scope, '{}'::uuid[])) = 0
       or cardinality(coalesce(p_scope, '{}'::uuid[]))
          <> (select count(distinct r.id) from unnest(coalesce(p_scope, '{}'::uuid[])) r(id))
       or exists (
         select 1 from unnest(coalesce(p_scope, '{}'::uuid[])) r(id)
         where not exists (
           select 1 from public.routes route
           where route.id = r.id and route.tenant_id = v_tid
         )
       ) then
      raise exception 'Snapshot Vexere thiếu phạm vi tuyến hợp lệ hoặc chứa tuyến ngoài tenant'
        using errcode = 'P0002';
    end if;

    with source_days as (
      select t.service_date
      from public.trips t
      join jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e
        on t.id = (e ->> 'trip_id')::uuid
      where t.tenant_id = v_tid
      union all
      select t.service_date
      from public.trips t
      join unnest(coalesce(p_reopen_ids, '{}'::uuid[])) r(id) on t.id = r.id
      where t.tenant_id = v_tid
      union all
      select t.service_date
      from public.trips t
      join unnest(coalesce(p_cancel_ids, '{}'::uuid[])) c(id) on t.id = c.id
      where t.tenant_id = v_tid
      union all
      select (e ->> 'service_date')::date
      from jsonb_array_elements(coalesce(p_new_trips, '[]'::jsonb)) e
      where nullif(e ->> 'service_date', '') is not null
    )
    select min(service_date), count(distinct service_date)
      into v_source_day, v_source_day_count
    from source_days;

    if v_source_day is null or v_source_day_count <> 1 then
      raise exception 'Snapshot Vexere phải thuộc đúng một ngày dịch vụ đã xác minh'
        using errcode = '22023';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e
      where nullif(e ->> 'trip_id', '') is null
         or nullif(e ->> 'route_id', '') is null
         or nullif(e ->> 'direction', '') is null
         or not (
           exists (
             select 1 from public.trips t
             where t.id = (e ->> 'trip_id')::uuid
               and t.tenant_id = v_tid
               and t.service_date = v_source_day
               and t.route_id = (e ->> 'route_id')::uuid
               and t.direction = e ->> 'direction'
               and t.route_id = any(coalesce(p_scope, '{}'::uuid[]))
               and nullif(e ->> 'depart_at', '') is not null
               and nullif(e ->> 'arrive_at', '') is not null
               and (e ->> 'depart_at')::timestamptz < (e ->> 'arrive_at')::timestamptz
               and ((e ->> 'depart_at')::timestamptz at time zone app.tenant_tz(v_tid))::date = v_source_day
           )
           or exists (
             select 1
             from jsonb_array_elements(coalesce(p_new_trips, '[]'::jsonb)) n
             where (n ->> 'id')::uuid = (e ->> 'trip_id')::uuid
               and (n ->> 'service_date')::date = v_source_day
               and (n ->> 'route_id')::uuid = (e ->> 'route_id')::uuid
               and n ->> 'direction' = e ->> 'direction'
               and (n ->> 'route_id')::uuid = any(coalesce(p_scope, '{}'::uuid[]))
           )
         )
    ) then
      raise exception 'Dòng Vexere không khớp chính xác tenant/ngày/tuyến/chiều của chuyến TMS'
        using errcode = 'P0002';
    end if;

    if exists (
      select 1
      from unnest(coalesce(p_reopen_ids, '{}'::uuid[])) r(id)
      where not exists (
        select 1 from public.trips t
        where t.id = r.id and t.tenant_id = v_tid
          and t.service_date = v_source_day and t.status = 'huy'
          and t.route_id = any(coalesce(p_scope, '{}'::uuid[]))
      )
    ) then
      raise exception 'Chuyến mở lại Vexere không thuộc đúng tenant/ngày hoặc không ở trạng thái hủy'
        using errcode = 'P0002';
    end if;

    if exists (
      select 1
      from unnest(coalesce(p_reopen_ids, '{}'::uuid[])) r(id)
      where not exists (
        select 1 from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e
        where (e ->> 'trip_id')::uuid = r.id
      )
    ) then
      raise exception 'Mọi chuyến Vexere mở lại phải có dòng phân công nguồn, kể cả khi xe/lái là NULL'
        using errcode = '22023';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(coalesce(p_new_trips, '[]'::jsonb)) n
      where not exists (
        select 1 from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e
        where (e ->> 'trip_id')::uuid = (n ->> 'id')::uuid
      )
    ) then
      raise exception 'Mọi chuyến mới Vexere phải có dòng nguồn tương ứng trong p_rows'
        using errcode = '22023';
    end if;

    if exists (
      select 1
      from unnest(coalesce(p_cancel_ids, '{}'::uuid[])) c(id)
      where not exists (
        select 1 from public.trips t
        where t.id = c.id and t.tenant_id = v_tid
          and t.service_date = v_source_day and t.status = 'mo'
          and t.route_id = any(coalesce(p_scope, '{}'::uuid[]))
      )
    ) then
      raise exception 'Chuyến hủy Vexere không thuộc đúng tenant/ngày hoặc không ở trạng thái mở'
        using errcode = 'P0002';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(coalesce(p_new_trips, '[]'::jsonb)) e
      where (e ->> 'service_date')::date is distinct from v_source_day
         or not exists (
           select 1 from public.routes r
           where r.id = (e ->> 'route_id')::uuid and r.tenant_id = v_tid
             and r.id = any(coalesce(p_scope, '{}'::uuid[]))
         )
    ) then
      raise exception 'Chuyến mới Vexere sai ngày hoặc tuyến không thuộc nhà xe hiện tại'
        using errcode = 'P0002';
    end if;
  end if;

$validation$;
begin
  select pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic_full(jsonb,text,uuid[],uuid[],uuid[],text,jsonb,jsonb,jsonb,jsonb)'::regprocedure
  ) into v_definition;

  if position(v_decl_old in v_definition) = 0
     or position(v_anchor in v_definition) = 0
     or position('app.vexere_auto_apply' in v_definition) = 0 then
    raise exception 'Không tìm thấy điểm chèn an toàn trong import_schedule_atomic_full';
  end if;

  v_definition := replace(v_definition, v_decl_old, v_decl_new);
  v_definition := replace(v_definition, v_anchor, v_validation || v_anchor);
  execute v_definition;
end;
$vexere_scope$;

notify pgrst, 'reload schema';
