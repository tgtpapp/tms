-- p_scope is a validation boundary for Vexere, not permission to rewrite other trips.
-- Keep the legacy out-of-batch cleanup only for manual imports. Vexere assignments
-- are written exactly as received; conflicts are audited by the warning trigger.
do $vexere_no_cross_trip_cleanup$
declare
  v_definition text;
  v_old text := $old$      if v_scope is not null then$old$;
  v_new text := $new$      if v_scope is not null and not v_source_vexere then$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'public.import_schedule(jsonb,text,uuid[])'::regprocedure
  ) into v_definition;

  if position(v_old in v_definition) = 0 then
    raise exception 'Không tìm thấy block dọn xung đột ngoài batch trong import_schedule';
  end if;

  v_definition := replace(v_definition, v_old, v_new);
  execute v_definition;
end;
$vexere_no_cross_trip_cleanup$;

notify pgrst, 'reload schema';
