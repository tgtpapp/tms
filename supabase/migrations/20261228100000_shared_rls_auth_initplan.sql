-- Shared DB performance: evaluate user/tenant context and constant permission checks once per statement.
-- Keep every access predicate unchanged; scalar subqueries let PostgreSQL use InitPlans
-- instead of repeating the same SECURITY DEFINER lookups for every file_store row.
do $migration$
declare
  v_policy record;
  v_using text;
  v_check text;
  v_sql text;
begin
  for v_policy in
    select n.nspname, c.relname, p.polname, p.polrelid, p.polqual, p.polwithcheck
    from pg_policy p
    join pg_class c on c.oid = p.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where (n.nspname, c.relname, p.polname) in (
      ('public', 'ai_live_sessions', 'ai_live_sessions_insert'),
      ('public', 'ai_live_sessions', 'ai_live_sessions_select'),
      ('public', 'company_photo_assets', 'company_photo_assets_insert'),
      ('public', 'file_store', 'file_store_delete'),
      ('public', 'file_store', 'file_store_insert'),
      ('public', 'file_store', 'file_store_select'),
      ('public', 'file_store', 'file_store_tenant'),
      ('public', 'file_store', 'file_store_update')
    )
  loop
    v_using := case
      when v_policy.polqual is null then null
      else replace(
        replace(
          replace(
            replace(
              replace(
                replace(
                  replace(
                    replace(pg_get_expr(v_policy.polqual, v_policy.polrelid),
                      'auth.uid()', '(select auth.uid())'),
                    'app.current_tenant_id()', '(select app.current_tenant_id())'),
                  'app.has_permission(''fuel.view''::text)', '(select app.has_permission(''fuel.view''::text))'),
                'app.has_permission(''vehicle.edit''::text)', '(select app.has_permission(''vehicle.edit''::text))'),
              'app.has_permission(''ai.kb.edit''::text)', '(select app.has_permission(''ai.kb.edit''::text))'),
            'app.fuel_self_only()', '(select app.fuel_self_only())'),
          'app.vehicle_self_only()', '(select app.vehicle_self_only())'),
        'app.is_tenant_admin()', '(select app.is_tenant_admin())')
    end;
    v_check := case
      when v_policy.polwithcheck is null then null
      else replace(
        replace(
          replace(
            replace(
              replace(
                replace(
                  replace(
                    replace(pg_get_expr(v_policy.polwithcheck, v_policy.polrelid),
                      'auth.uid()', '(select auth.uid())'),
                    'app.current_tenant_id()', '(select app.current_tenant_id())'),
                  'app.has_permission(''fuel.view''::text)', '(select app.has_permission(''fuel.view''::text))'),
                'app.has_permission(''vehicle.edit''::text)', '(select app.has_permission(''vehicle.edit''::text))'),
              'app.has_permission(''ai.kb.edit''::text)', '(select app.has_permission(''ai.kb.edit''::text))'),
            'app.fuel_self_only()', '(select app.fuel_self_only())'),
          'app.vehicle_self_only()', '(select app.vehicle_self_only())'),
        'app.is_tenant_admin()', '(select app.is_tenant_admin())')
    end;

    v_sql := format('alter policy %I on %I.%I', v_policy.polname, v_policy.nspname, v_policy.relname);
    if v_using is not null then
      v_sql := v_sql || format(' using (%s)', v_using);
    end if;
    if v_check is not null then
      v_sql := v_sql || format(' with check (%s)', v_check);
    end if;
    execute v_sql;
  end loop;
end
$migration$;
