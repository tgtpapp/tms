-- Restore the documented warning coverage for overlapping trips that have departed.
-- Vexere assignments remain accepted; this function records warnings only.
do $vexere_departed_warning$
declare
  v_definition text;
  v_filter text := 'and t.departed_at is null';
  v_occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(
    'app.vexere_import_assignment_conflict_guard()'::regprocedure
  ) into v_definition;

  v_occurrences := (
    length(v_definition) - length(replace(v_definition, v_filter, ''))
  ) / length(v_filter);

  if v_occurrences < 2 then
    raise exception 'Conflict guard drift: expected at least two departed_at filters, found %', v_occurrences;
  end if;

  -- Keep the status='mo' predicate: cancelled trips are not active vehicle conflicts.
  -- Remove only the departed_at filter so an overlapping trip already marked departed
  -- still appears as a historical/operational warning.
  v_definition := replace(v_definition, v_filter, '');
  execute v_definition;
end;
$vexere_departed_warning$;

revoke all on function app.vexere_import_assignment_conflict_guard()
  from public, anon, authenticated;
notify pgrst, 'reload schema';
