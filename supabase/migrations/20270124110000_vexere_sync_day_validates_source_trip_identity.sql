-- The extension sync RPC must independently verify the exact source trip identity.
-- Do not rely only on the browser's route/time matching before applying assignments.
do $vexere_sync_identity$
declare
  v_definition text;
  v_anchor text := $anchor$  if (select count(*) from jsonb_array_elements(v_rows))$anchor$;
  v_validation text := $validation$  if exists (
    select 1
    from unnest(v_reopen) r(id)
    where not exists (
      select 1
      from jsonb_array_elements(v_rows) e
      where (e ->> 'trip_id')::uuid = r.id
    )
  ) then
    raise exception 'Mọi chuyến mở lại theo Vexere phải có dòng snapshot đầy đủ, kể cả xe/lái NULL'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(v_rows) e
    where nullif(e ->> 'route_id', '') is null
       or nullif(e ->> 'direction', '') is null
       or e ->> 'direction' not in ('di', 've')
       or nullif(e ->> 'depart_at', '') is null
       or nullif(e ->> 'arrive_at', '') is null
       or not exists (
         select 1
         from public.trips t
         where t.id = (e ->> 'trip_id')::uuid
           and t.tenant_id = v_tid
           and t.service_date = p_service_date
           and t.route_id = (e ->> 'route_id')::uuid
           and t.direction = e ->> 'direction'
           and (t.status = 'mo' or t.id = any(v_reopen))
           and (e ->> 'depart_at')::timestamptz < (e ->> 'arrive_at')::timestamptz
           and ((e ->> 'depart_at')::timestamptz at time zone app.tenant_tz(v_tid))::date = p_service_date
       )
  ) then
    raise exception 'Danh tính chuyến Vexere không khớp tenant/ngày/tuyến/chiều/giờ TMS'
      using errcode = 'P0002';
  end if;

$validation$;
begin
  select pg_catalog.pg_get_functiondef(
    'public.sync_vexere_day(date,uuid[],jsonb,jsonb,uuid[])'::regprocedure
  ) into v_definition;

  if position(v_anchor in v_definition) = 0
     or position('app.vexere_auto_apply' in v_definition) = 0 then
    raise exception 'Không tìm thấy điểm chèn xác minh identity trong sync_vexere_day';
  end if;

  v_definition := replace(v_definition, v_anchor, v_validation || v_anchor);
  execute v_definition;
end;
$vexere_sync_identity$;

notify pgrst, 'reload schema';
