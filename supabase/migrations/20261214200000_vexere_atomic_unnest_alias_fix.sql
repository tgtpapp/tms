-- Forward fix for the already merged atomic VeXeRe RPC.
-- Give unnest() output columns explicit names so UUID comparisons are unambiguous.
do $migration$
declare
  v text;
  v_old text;
  v_new text;
begin
  v := pg_catalog.pg_get_functiondef(
    'public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[])'::regprocedure
  );

  v_old := E'from unnest(v_reopen) id\n    where not exists (\n      select 1 from public.trips t\n      where t.id = id and t.tenant_id = v_tid';
  v_new := E'from unnest(v_reopen) as r(id)\n    where not exists (\n      select 1 from public.trips t\n      where t.id = r.id and t.tenant_id = v_tid';
  if position(v_old in v) = 0 then
    raise exception 'Không tìm thấy đoạn kiểm tra p_reopen_ids cần vá.';
  end if;
  v := replace(v, v_old, v_new);

  v_old := E'from unnest(v_cancel) id\n    where not exists (\n      select 1 from public.trips t\n      where t.id = id and t.tenant_id = v_tid';
  v_new := E'from unnest(v_cancel) as c(id)\n    where not exists (\n      select 1 from public.trips t\n      where t.id = c.id and t.tenant_id = v_tid';
  if position(v_old in v) = 0 then
    raise exception 'Không tìm thấy đoạn kiểm tra p_cancel_ids cần vá.';
  end if;
  v := replace(v, v_old, v_new);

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
