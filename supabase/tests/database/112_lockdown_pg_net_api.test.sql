begin;
select no_plan();

select ok(
  not has_schema_privilege('anon', 'net', 'USAGE')
  and not has_schema_privilege('authenticated', 'net', 'USAGE'),
  'API roles không thể truy cập schema net'
);

select is((
  select count(*)::int
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'net'
    and (has_function_privilege('anon', p.oid, 'EXECUTE')
      or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
), 0, 'API roles không thể gọi bất kỳ hàm pg_net nào');

select ok(
  has_schema_privilege('postgres', 'net', 'USAGE')
  and has_function_privilege('postgres', 'net.http_post(text,jsonb,jsonb,jsonb,integer)'::regprocedure, 'EXECUTE'),
  'Cron và hàm nội bộ do postgres sở hữu vẫn gọi được pg_net'
);

select ok(
  exists (select 1 from pg_roles where rolname = 'supabase_functions_admin')
  and has_schema_privilege('supabase_functions_admin', 'net', 'USAGE')
  and has_function_privilege('supabase_functions_admin', 'net.http_post(text,jsonb,jsonb,jsonb,integer)'::regprocedure, 'EXECUTE'),
  'Supabase Functions Admin vẫn có quyền cần thiết để điều phối Edge Function'
);

select * from finish();
rollback;
