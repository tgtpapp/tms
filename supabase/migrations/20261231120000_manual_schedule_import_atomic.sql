-- Atomic wrapper for the manual M03 schedule import.
-- The legacy import_schedule(jsonb,text) overload is still present alongside
-- import_schedule(jsonb,text,uuid[]). Calling the legacy name with only two
-- named arguments can be ambiguous in PostgREST and does not guarantee scope.
-- Always call the three-argument implementation explicitly and rollback the
-- entire assignment batch if any row reports ok=false.

create or replace function public.import_schedule_atomic(
  p_rows jsonb,
  p_src text,
  p_scope uuid[] default '{}'::uuid[],
  p_reopen_ids uuid[] default '{}'::uuid[],
  p_cancel_ids uuid[] default '{}'::uuid[],
  p_cancel_reason text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_result jsonb;
  v_trip_id uuid;
  v_tid uuid := app.current_tenant_id();
  v_departed_at timestamptz;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Dữ liệu nhập lịch phải là một mảng' using errcode = '22023';
  end if;

  -- Lock and validate reopened trips before restoring them. A cancelled trip with
  -- departure history, active tickets, or shipments must be handled manually.
  foreach v_trip_id in array coalesce(p_reopen_ids, '{}'::uuid[]) loop
    select t.departed_at into v_departed_at
    from public.trips t
    where t.id = v_trip_id and t.tenant_id = v_tid and t.status = 'huy'
    for update;
    if not found then
      raise exception 'Không tìm thấy chuyến đã hủy để khôi phục: %', v_trip_id using errcode = 'P0002';
    end if;
    if v_departed_at is not null
       or exists (select 1 from public.seat_inventory si where si.tenant_id = v_tid and si.trip_id = v_trip_id and si.status in ('giu','dat','da_tt','cho_xep'))
       or exists (select 1 from public.shipments sh where sh.tenant_id = v_tid and sh.trip_id = v_trip_id) then
      raise exception 'Chuyến đã hủy còn lịch sử xuất bến, vé hoặc hàng; không tự khôi phục: %', v_trip_id
        using errcode = '23514';
    end if;
    perform public.reopen_trip(v_trip_id);
  end loop;

  -- Explicitly invoke the current three-argument overload.
  v_result := public.import_schedule(p_rows, p_src, coalesce(p_scope, '{}'::uuid[]));

  if jsonb_typeof(v_result) is distinct from 'array'
     or jsonb_array_length(v_result) <> jsonb_array_length(p_rows) then
    raise exception 'Kết quả nhập lịch không đầy đủ; rollback toàn bộ lô'
      using errcode = '23514';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(v_result) as row_result(value)
    where coalesce((row_result.value ->> 'ok')::boolean, false) is not true
  ) then
    raise exception 'Có dòng phân công lỗi; rollback toàn bộ lô: %', v_result
      using errcode = '23514';
  end if;

  -- Cancellation and assignment share this transaction. A permission or state error
  -- in any cancellation rolls back every assignment above.
  foreach v_trip_id in array coalesce(p_cancel_ids, '{}'::uuid[]) loop
    -- Serialize against ticket/dispatch writes and re-check all protections in DB;
    -- the UI preflight alone is not sufficient under concurrent operations.
    select t.departed_at into v_departed_at
    from public.trips t
    where t.id = v_trip_id and t.tenant_id = v_tid and t.status = 'mo'
    for update;
    if not found then
      raise exception 'Không tìm thấy chuyến đang mở để hủy: %', v_trip_id using errcode = 'P0002';
    end if;
    if v_departed_at is not null
       or exists (select 1 from public.seat_inventory si where si.tenant_id = v_tid and si.trip_id = v_trip_id and si.status in ('giu','dat','da_tt','cho_xep'))
       or exists (select 1 from public.shipments sh where sh.tenant_id = v_tid and sh.trip_id = v_trip_id) then
      raise exception 'Chuyến đã xuất bến hoặc còn vé/hàng; không được tự hủy: %', v_trip_id
        using errcode = '23514';
    end if;
    perform public.cancel_trip(
      v_trip_id,
      coalesce(nullif(trim(p_cancel_reason), ''), 'Không có tài xế trong lịch nhập')
    );
  end loop;

  return v_result;
end;
$$;

revoke all on function public.import_schedule_atomic(jsonb, text, uuid[], uuid[], uuid[], text) from public, anon;
grant execute on function public.import_schedule_atomic(jsonb, text, uuid[], uuid[], uuid[], text) to authenticated;
