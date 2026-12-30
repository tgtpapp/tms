-- Keep manual imports all-or-nothing, but isolate row-level failures for the
-- validated Vexere auto-apply transaction. Global payload/identity/cancel errors
-- still abort the transaction; successful source rows and cancellations may commit.
do $vexere_partial_rows$
declare
  v_definition text;
  v_old text := $old$  if exists (
    select 1
    from jsonb_array_elements(v_result) as row_result(value)
    where coalesce((row_result.value ->> 'ok')::boolean, false) is not true
  ) then
    raise exception 'Có dòng phân công lỗi; rollback toàn bộ lô: %', v_result
      using errcode = '23514';
  end if;$old$;
  v_new text := $new$  if current_setting('app.vexere_auto_apply', true) is distinct from 'on'
     and exists (
       select 1
       from jsonb_array_elements(v_result) as row_result(value)
       where coalesce((row_result.value ->> 'ok')::boolean, false) is not true
     ) then
    raise exception 'Có dòng phân công lỗi; rollback toàn bộ lô: %', v_result
      using errcode = '23514';
  end if;

  if current_setting('app.vexere_auto_apply', true) = 'on' and (
       (select count(distinct row_result.value ->> 'trip_id')
        from jsonb_array_elements(v_result) as row_result(value))
         <> jsonb_array_length(p_rows)
       or exists (
         select 1
         from jsonb_array_elements(p_rows) expected
         where not exists (
           select 1
           from jsonb_array_elements(v_result) actual
           where actual ->> 'trip_id' = expected ->> 'trip_id'
         )
       )
     ) then
    raise exception 'Kết quả từng chuyến Vexere không khớp danh tính snapshot; rollback toàn bộ lô'
      using errcode = '23514';
  end if;$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure
  ) into v_definition;

  if position(v_old in v_definition) = 0 then
    raise exception 'Không tìm thấy guard rollback toàn lô trong import_schedule_atomic';
  end if;

  v_definition := replace(v_definition, v_old, v_new);
  execute v_definition;
end;
$vexere_partial_rows$;

notify pgrst, 'reload schema';
