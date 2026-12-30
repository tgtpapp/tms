-- Vexere sync must be bounded by the exact route + direction pairs read from the source snapshot.
-- The older RPC only checked tenant/date on cancel/reopen IDs; that allowed an authenticated
-- caller to target the opposite direction of a route that happened to be present in the snapshot.
-- Keep the unscoped implementation internal and expose only this validated wrapper to tenants.

revoke all on function public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[])
  from public, anon, authenticated;
grant execute on function public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[])
  to service_role;

create or replace function public.sync_vexere_day_scoped(
  p_service_date date,
  p_reopen_ids uuid[],
  p_adds jsonb,
  p_rows jsonb,
  p_cancel_ids uuid[],
  p_scope jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_tid uuid := app.current_tenant_id();
  v_reopen uuid[] := coalesce(p_reopen_ids, '{}'::uuid[]);
  v_cancel uuid[] := coalesce(p_cancel_ids, '{}'::uuid[]);
  v_adds jsonb := coalesce(p_adds, '[]'::jsonb);
  v_rows jsonb := coalesce(p_rows, '[]'::jsonb);
  v_scope_count integer;
  v_result jsonb;
begin
  if v_tid is null or not app.can_issue_order() then
    raise exception 'Không có quyền đồng bộ lịch' using errcode = '42501';
  end if;
  if p_service_date is null then
    raise exception 'Thiếu ngày cần đồng bộ' using errcode = '22023';
  end if;
  if jsonb_typeof(p_scope) is distinct from 'array' then
    raise exception 'Snapshot Vexere thiếu phạm vi tuyến/chiều đã xác minh' using errcode = '22023';
  end if;
  if jsonb_array_length(p_scope) = 0 or jsonb_array_length(p_scope) > 500 then
    raise exception 'Phạm vi tuyến/chiều Vexere rỗng hoặc vượt giới hạn' using errcode = '22023';
  end if;
  if jsonb_typeof(v_adds) is distinct from 'array'
     or jsonb_typeof(v_rows) is distinct from 'array' then
    raise exception 'Dữ liệu đồng bộ phải là mảng JSON' using errcode = '22023';
  end if;
  if jsonb_array_length(v_adds) > 500 or jsonb_array_length(v_rows) > 500
     or cardinality(v_reopen) > 500 or cardinality(v_cancel) > 500 then
    raise exception 'Dữ liệu đồng bộ vượt quá 500 chuyến' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_scope) s
    where jsonb_typeof(s) is distinct from 'object'
       or nullif(s ->> 'route_id', '') is null
       or (s ->> 'direction') not in ('di', 've')
  ) then
    raise exception 'Phạm vi Vexere phải có route_id và direction hợp lệ cho từng tuyến' using errcode = '22023';
  end if;

  select count(*)::integer into v_scope_count
  from jsonb_array_elements(p_scope);
  if v_scope_count <> (
    select count(*)::integer
    from (
      select distinct (s ->> 'route_id')::uuid as route_id, s ->> 'direction' as direction
      from jsonb_array_elements(p_scope) s
    ) scoped_pairs
  ) then
    raise exception 'Phạm vi Vexere có cặp tuyến/chiều bị trùng' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_scope) s
    where not exists (
      select 1 from public.routes r
      where r.id = (s ->> 'route_id')::uuid and r.tenant_id = v_tid
    )
  ) then
    raise exception 'Phạm vi Vexere chứa tuyến không thuộc nhà xe hiện tại' using errcode = 'P0002';
  end if;

  -- Acquire the same tenant/day lock before locking rows, preserving lock order with the
  -- internal sync implementation and closing the scope-check/update race.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_tid::text || ':' || p_service_date::text, 0)
  );
  perform 1
  from public.trips t
  where t.tenant_id = v_tid
    and t.service_date = p_service_date
    and (t.id = any(v_reopen) or t.id = any(v_cancel)
         or t.id in (select (e ->> 'trip_id')::uuid from jsonb_array_elements(v_rows) e))
  order by t.id
  for update;

  if exists (
    select 1
    from jsonb_array_elements(v_rows) e
    where nullif(e ->> 'trip_id', '') is null
       or nullif(e ->> 'route_id', '') is null
       or nullif(e ->> 'direction', '') is null
       or not exists (
         select 1 from jsonb_array_elements(p_scope) s
         where (s ->> 'route_id')::uuid = (e ->> 'route_id')::uuid
           and s ->> 'direction' = e ->> 'direction'
       )
  ) then
    raise exception 'Dòng phân công Vexere nằm ngoài phạm vi tuyến/chiều đã xác minh' using errcode = 'P0002';
  end if;

  -- Validate source payload shape before checking authorization scope. Missing or invalid
  -- route/direction/time is a malformed request (22023), not an out-of-scope trip (P0002).
  if exists (
    select 1
    from jsonb_array_elements(v_adds) e
    where nullif(e ->> 'route_id', '') is null
       or (e ->> 'route_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}

  if exists (
    select 1
    from unnest(v_reopen) x(id)
    where not exists (
      select 1
      from public.trips t
      where t.id = x.id and t.tenant_id = v_tid and t.service_date = p_service_date
        and exists (
          select 1 from jsonb_array_elements(p_scope) s
          where (s ->> 'route_id')::uuid = t.route_id
            and s ->> 'direction' = t.direction
        )
    )
  ) then
    raise exception 'Chuyến mở lại nằm ngoài phạm vi tuyến/chiều Vexere đã xác minh' using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from unnest(v_cancel) x(id)
    where not exists (
      select 1
      from public.trips t
      where t.id = x.id and t.tenant_id = v_tid and t.service_date = p_service_date
        and exists (
          select 1 from jsonb_array_elements(p_scope) s
          where (s ->> 'route_id')::uuid = t.route_id
            and s ->> 'direction' = t.direction
        )
    )
  ) then
    raise exception 'Chuyến hủy nằm ngoài phạm vi tuyến/chiều Vexere đã xác minh' using errcode = 'P0002';
  end if;

  v_result := public.sync_vexere_day(
    p_service_date, v_reopen, v_adds, v_rows, v_cancel
  );
  return v_result;
end;
$function$;

revoke all on function public.sync_vexere_day_scoped(date, uuid[], jsonb, jsonb, uuid[], jsonb)
  from public, anon;
grant execute on function public.sync_vexere_day_scoped(date, uuid[], jsonb, jsonb, uuid[], jsonb)
  to authenticated, service_role;

comment on function public.sync_vexere_day_scoped(date, uuid[], jsonb, jsonb, uuid[], jsonb) is
  'Authenticated Vexere sync entry point. Validates the exact tenant route+direction snapshot scope before invoking the internal atomic day-sync function.';

notify pgrst, 'reload schema';

       or coalesce(e ->> 'direction', '') not in ('di', 've')
       or nullif(e ->> 'depart_time', '') is null
       or (e ->> 'depart_time') !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?

  if exists (
    select 1
    from unnest(v_reopen) x(id)
    where not exists (
      select 1
      from public.trips t
      where t.id = x.id and t.tenant_id = v_tid and t.service_date = p_service_date
        and exists (
          select 1 from jsonb_array_elements(p_scope) s
          where (s ->> 'route_id')::uuid = t.route_id
            and s ->> 'direction' = t.direction
        )
    )
  ) then
    raise exception 'Chuyến mở lại nằm ngoài phạm vi tuyến/chiều Vexere đã xác minh' using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from unnest(v_cancel) x(id)
    where not exists (
      select 1
      from public.trips t
      where t.id = x.id and t.tenant_id = v_tid and t.service_date = p_service_date
        and exists (
          select 1 from jsonb_array_elements(p_scope) s
          where (s ->> 'route_id')::uuid = t.route_id
            and s ->> 'direction' = t.direction
        )
    )
  ) then
    raise exception 'Chuyến hủy nằm ngoài phạm vi tuyến/chiều Vexere đã xác minh' using errcode = 'P0002';
  end if;

  v_result := public.sync_vexere_day(
    p_service_date, v_reopen, v_adds, v_rows, v_cancel
  );
  return v_result;
end;
$function$;

revoke all on function public.sync_vexere_day_scoped(date, uuid[], jsonb, jsonb, uuid[], jsonb)
  from public, anon;
grant execute on function public.sync_vexere_day_scoped(date, uuid[], jsonb, jsonb, uuid[], jsonb)
  to authenticated, service_role;

comment on function public.sync_vexere_day_scoped(date, uuid[], jsonb, jsonb, uuid[], jsonb) is
  'Authenticated Vexere sync entry point. Validates the exact tenant route+direction snapshot scope before invoking the internal atomic day-sync function.';

notify pgrst, 'reload schema';

  ) then
    raise exception 'Payload chuyến mới thiếu tuyến/chiều/giờ hợp lệ' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(v_adds) e
    where not exists (
      select 1 from jsonb_array_elements(p_scope) s
      where (s ->> 'route_id')::uuid = (e ->> 'route_id')::uuid
        and s ->> 'direction' = e ->> 'direction'
    )
  ) then
    raise exception 'Chuyến mới Vexere nằm ngoài phạm vi tuyến/chiều đã xác minh' using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from unnest(v_reopen) x(id)
    where not exists (
      select 1
      from public.trips t
      where t.id = x.id and t.tenant_id = v_tid and t.service_date = p_service_date
        and exists (
          select 1 from jsonb_array_elements(p_scope) s
          where (s ->> 'route_id')::uuid = t.route_id
            and s ->> 'direction' = t.direction
        )
    )
  ) then
    raise exception 'Chuyến mở lại nằm ngoài phạm vi tuyến/chiều Vexere đã xác minh' using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from unnest(v_cancel) x(id)
    where not exists (
      select 1
      from public.trips t
      where t.id = x.id and t.tenant_id = v_tid and t.service_date = p_service_date
        and exists (
          select 1 from jsonb_array_elements(p_scope) s
          where (s ->> 'route_id')::uuid = t.route_id
            and s ->> 'direction' = t.direction
        )
    )
  ) then
    raise exception 'Chuyến hủy nằm ngoài phạm vi tuyến/chiều Vexere đã xác minh' using errcode = 'P0002';
  end if;

  v_result := public.sync_vexere_day(
    p_service_date, v_reopen, v_adds, v_rows, v_cancel
  );
  return v_result;
end;
$function$;

revoke all on function public.sync_vexere_day_scoped(date, uuid[], jsonb, jsonb, uuid[], jsonb)
  from public, anon;
grant execute on function public.sync_vexere_day_scoped(date, uuid[], jsonb, jsonb, uuid[], jsonb)
  to authenticated, service_role;

comment on function public.sync_vexere_day_scoped(date, uuid[], jsonb, jsonb, uuid[], jsonb) is
  'Authenticated Vexere sync entry point. Validates the exact tenant route+direction snapshot scope before invoking the internal atomic day-sync function.';

notify pgrst, 'reload schema';
