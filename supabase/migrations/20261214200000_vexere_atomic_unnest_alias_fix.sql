-- Forward fix for the already merged atomic VeXeRe RPC.
-- Give unnest() output columns explicit names so UUID comparisons are unambiguous.
do $migration$
declare
  v text;
begin
  v := pg_catalog.pg_get_functiondef(
    'public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[])'::regprocedure
  );

  v := replace(v,
    'from unnest(v_reopen) id',
    'from unnest(v_reopen) as r(id)'
  );
  v := replace(v,
    'where t.id = id and t.tenant_id = v_tid',
    'where t.id = r.id and t.tenant_id = v_tid'
  );

  v := replace(v,
    'from unnest(v_cancel) id',
    'from unnest(v_cancel) as c(id)'
  );
  v := replace(v,
    'where t.id = id and t.tenant_id = v_tid',
    'where t.id = c.id and t.tenant_id = v_tid'
  );

  if position('from unnest(v_reopen) as r(id)' in v) = 0
     or position('where t.id = r.id and t.tenant_id = v_tid' in v) = 0
     or position('from unnest(v_cancel) as c(id)' in v) = 0
     or position('where t.id = c.id and t.tenant_id = v_tid' in v) = 0
     or position('from unnest(v_reopen) id' in v) > 0
     or position('from unnest(v_cancel) id' in v) > 0 then
    raise exception 'Không thể vá alias unnest an toàn trong sync_vexere_day; dừng migration.';
  end if;

  execute v;
end;
$migration$;
