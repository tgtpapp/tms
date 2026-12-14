do $migration$
declare
  v text;
begin
  v := pg_catalog.pg_get_functiondef('public.import_schedule(jsonb, text, uuid[])'::regprocedure);
  if v not like '%v_scope uuid[]%' then
    v := replace(v, '  v_ids uuid[];', E'  v_ids uuid[];\n  v_scope uuid[] := p_scope;');
    v := replace(v,
      '  select array_agg((e ->> ''trip_id'')::uuid) into v_ids from jsonb_array_elements(p_rows) e;',
      E'  select array_agg((e ->> ''trip_id'')::uuid) into v_ids from jsonb_array_elements(p_rows) e;\n  if v_scope is null then\n    select array_agg(distinct t.route_id) into v_scope\n    from public.trips t where t.tenant_id = v_tid and t.id = any(v_ids);\n  end if;');
    v := replace(v, 'if p_scope is not null then', 'if v_scope is not null then');
    v := replace(v, 'route_id = any(p_scope)', 'route_id = any(v_scope)');
    v := replace(v, 'and route_id = any(v_scope)', 'and route_id = any(v_scope) and departed_at is null');
    v := replace(v, 'and t.route_id = any(v_scope)', 'and t.route_id = any(v_scope) and t.departed_at is null');
  end if;
  if v not like '%v_scope uuid[]%' or v like '%if p_scope is not null then%'
     or v like '%route_id = any(p_scope)%'
     or v not like '%and departed_at is null%' or v not like '%and t.departed_at is null%' then
    raise exception 'Không thể vá an toàn import_schedule; dừng migration.';
  end if;
  execute v;
end;
$migration$;

-- sync_vexere_day phải gọi tường minh overload 3 tham số.
-- Overload cũ (2 tham số) vẫn tồn tại; gọi 2 tham số sẽ chọn overload cũ và bỏ qua p_scope.
do $migration$
declare
  v text;
begin
  v := pg_catalog.pg_get_functiondef('public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[])'::regprocedure);
  if position('public.import_schedule(v_all_rows, ''Tab Vexere'', null)' in v) = 0 then
    if position('public.import_schedule(v_all_rows, ''Tab Vexere'')' in v) = 0 then
      raise exception 'Không tìm thấy lời gọi import_schedule trong sync_vexere_day; dừng migration.';
    end if;
    v := replace(v,
      'public.import_schedule(v_all_rows, ''Tab Vexere'')',
      'public.import_schedule(v_all_rows, ''Tab Vexere'', null)');
  end if;
  if position('public.import_schedule(v_all_rows, ''Tab Vexere'', null)' in v) = 0 then
    raise exception 'Không thể chuyển sync_vexere_day sang overload import_schedule 3 tham số.';
  end if;
  execute v;
end;
$migration$;
