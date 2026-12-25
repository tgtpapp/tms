-- Atomic wrapper for the manual M03 schedule import.
-- The legacy import_schedule(jsonb,text) overload is still present alongside
-- import_schedule(jsonb,text,uuid[]). Calling the legacy name with only two
-- named arguments can be ambiguous in PostgREST and does not guarantee scope.
-- Always call the three-argument implementation explicitly and rollback the
-- entire assignment batch if any row reports ok=false.

create or replace function public.import_schedule_atomic(
  p_rows jsonb,
  p_src text,
  p_scope uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Dữ liệu nhập lịch phải là một mảng' using errcode = '22023';
  end if;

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

  return v_result;
end;
$$;

revoke all on function public.import_schedule_atomic(jsonb, text, uuid[]) from public, anon;
grant execute on function public.import_schedule_atomic(jsonb, text, uuid[]) to authenticated;
