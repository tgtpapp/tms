-- Enforce a database-side safety gate only for Vexere auto-apply.
-- Manual schedule imports keep their existing override/confirmation semantics.
create or replace function app.guard_vexere_auto_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('app.vexere_auto_apply', true), 'off') <> 'on' then
    return new;
  end if;

  -- UPDATE on trips already owns this row lock. Ticket and shipment insert/update
  -- triggers lock the same trip row, so whichever transaction wins is observed here.
  if new.departed_at is not null
     or exists (
       select 1 from public.seat_inventory si
       where si.tenant_id = new.tenant_id and si.trip_id = new.id
         and si.status in ('giu', 'dat', 'da_tt', 'cho_xep')
     )
     or exists (
       select 1 from public.shipments sh
       where sh.tenant_id = new.tenant_id and sh.trip_id = new.id
     ) then
    raise exception 'Auto-apply bị chặn: chuyến đã xuất bến hoặc có vé/phiếu gửi: %', new.id
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke execute on function app.guard_vexere_auto_assignment() from public, anon, authenticated;
drop trigger if exists trips_guard_vexere_auto_assignment on public.trips;
create trigger trips_guard_vexere_auto_assignment
  before update of vehicle_id on public.trips
  for each row execute function app.guard_vexere_auto_assignment();

-- Dedicated RPC wrapper sets a transaction-local flag; the trigger above is
-- inert for all existing/manual import RPC calls.
create or replace function public.import_schedule_atomic_auto(
  p_rows jsonb,
  p_src text,
  p_scope uuid[],
  p_reopen_ids uuid[],
  p_cancel_ids uuid[],
  p_cancel_reason text,
  p_new_routes jsonb,
  p_new_vehicles jsonb,
  p_new_staff jsonb,
  p_new_trips jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_result jsonb;
  v_trip_ids uuid[];
begin
  -- Lock every existing target trip in stable order before checking child rows.
  -- The next SQL statement gets a fresh READ COMMITTED snapshot after any
  -- concurrent ticket/shipment transaction that held one of these locks commits.
  select coalesce(array_agg(x.trip_id order by x.trip_id), '{}'::uuid[])
    into v_trip_ids
  from (
    select distinct (entry ->> 'trip_id')::uuid as trip_id
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) entry
    where nullif(entry ->> 'trip_id', '') is not null
  ) x;

  perform t.id
  from public.trips t
  where t.id = any(v_trip_ids)
  order by t.id
  for update;

  -- This is deliberately a separate SQL command after acquiring the locks:
  -- it must see a ticket/shipment committed while the lock acquisition waited.
  if exists (
       select 1 from public.trips t
       where t.id = any(v_trip_ids) and t.departed_at is not null
     )
     or exists (
       select 1 from public.seat_inventory si
       where si.trip_id = any(v_trip_ids)
         and si.status in ('giu', 'dat', 'da_tt', 'cho_xep')
     )
     or exists (
       select 1 from public.shipments sh
       where sh.trip_id = any(v_trip_ids)
     ) then
    raise exception 'Auto-apply bị chặn: chuyến có vé, phiếu gửi hoặc đã xuất bến'
      using errcode = '23514';
  end if;

  perform set_config('app.vexere_auto_apply', 'on', true);
  v_result := public.import_schedule_atomic_full(
    p_rows, p_src, p_scope, p_reopen_ids, p_cancel_ids, p_cancel_reason,
    p_new_routes, p_new_vehicles, p_new_staff, p_new_trips
  );
  return v_result;
end;
$$;

revoke all on function public.import_schedule_atomic_auto(jsonb, text, uuid[], uuid[], uuid[], text, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.import_schedule_atomic_auto(jsonb, text, uuid[], uuid[], uuid[], text, jsonb, jsonb, jsonb, jsonb) to authenticated;
