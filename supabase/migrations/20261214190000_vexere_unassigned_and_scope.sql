-- Sửa đồng bộ VeXeRe: tự giới hạn xung đột theo tuyến của lô nhập và bảo vệ chuyến đã xuất bến.
-- Nếu caller không truyền p_scope (như RPC sync_vexere_day), suy ra tuyến từ các trip_id trong lô.
do $migration$
declare
  v text;
begin
  v := pg_catalog.pg_get_functiondef('public.import_schedule(jsonb, text, uuid[])'::regprocedure);
  if v not like '%v_scope uuid[]%' then
    v := replace(v, '  v_ids uuid[];', '  v_ids uuid[];\n  v_scope uuid[] := p_scope;');
    v := replace(v,
      '  select array_agg((e ->> ''trip_id'')::uuid) into v_ids from jsonb_array_elements(p_rows) e;',
      '  select array_agg((e ->> ''trip_id'')::uuid) into v_ids from jsonb_array_elements(p_rows) e;\n  if v_scope is null then\n    select array_agg(distinct t.route_id) into v_scope\n    from public.trips t where t.tenant_id = v_tid and t.id = any(v_ids);\n  end if;');
    v := replace(v, 'if p_scope is not null then', 'if v_scope is not null then');
    v := replace(v, 'route_id = any(p_scope)', 'route_id = any(v_scope)');
    v := replace(v, 't.route_id = any(p_scope)', 't.route_id = any(v_scope)');
    v := replace(v, 'and route_id = any(v_scope)', 'and route_id = any(v_scope) and departed_at is null');
    v := replace(v, 'and t.route_id = any(v_scope)', 'and t.route_id = any(v_scope) and t.departed_at is null');
  end if;
  if v not like '%v_scope uuid[]%' or v like '%if p_scope is not null then%'
     or v like '%route_id = any(p_scope)%' or v like '%t.route_id = any(p_scope)%'
     or v not like '%and departed_at is null%' or v not like '%and t.departed_at is null%' then
    raise exception 'Không thể vá an toàn import_schedule; dừng migration.';
  end if;
  execute v;
end;
$migration$;
