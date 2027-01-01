-- A schedule time change must update only active crew assignments.
-- Inactive trip_crew rows are retained as legacy/history records and their
-- original time ranges must never be rewritten by a later Vexere snapshot.
do $migration$
declare
  v_definition text;
  v_old text := $old$update public.trip_crew set during = tstzrange(x.depart_at, x.arrive_at) where tenant_id = v_tid and trip_id = x.trip_id;$old$;
  v_new text := $new$update public.trip_crew set during = tstzrange(x.depart_at, x.arrive_at) where tenant_id = v_tid and trip_id = x.trip_id and active;$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'public.import_schedule(jsonb,text,uuid[])'::regprocedure
  ) into v_definition;

  if position(v_old in v_definition) = 0 then
    raise exception 'Không tìm thấy đoạn cập nhật khung giờ tổ lái cần giới hạn active';
  end if;

  if length(v_definition) - length(replace(v_definition, v_old, '')) <> length(v_old) then
    raise exception 'Đoạn cập nhật khung giờ tổ lái xuất hiện nhiều hơn một lần; dừng migration an toàn';
  end if;

  execute replace(v_definition, v_old, v_new);
end;
$migration$;

notify pgrst, 'reload schema';
