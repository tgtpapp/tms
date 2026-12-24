-- Bảo vệ ranh giới bảo mật của Local OpenCode Agent Bridge.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select ok(to_regnamespace('platform_agent') is not null,
  'Schema platform_agent tồn tại sau migration');

select ok(
  not has_schema_privilege('anon','platform_agent','USAGE')
  and not has_schema_privilege('authenticated','platform_agent','USAGE'),
  'Trình duyệt không được truy cập schema riêng platform_agent'
);

select ok(has_schema_privilege('service_role','platform_agent','USAGE'),
  'Chỉ service_role có quyền sử dụng schema platform_agent');

select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='platform_agent' and c.relkind='r' and c.relrowsecurity),
  3,
  'Cả ba bảng thiết bị, công việc và cấu hình đều bật RLS'
);

select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='platform_agent' and c.relkind='r'
     and (
       has_table_privilege('anon',c.oid,'SELECT') or has_table_privilege('anon',c.oid,'INSERT')
       or has_table_privilege('anon',c.oid,'UPDATE') or has_table_privilege('anon',c.oid,'DELETE')
       or has_table_privilege('authenticated',c.oid,'SELECT') or has_table_privilege('authenticated',c.oid,'INSERT')
       or has_table_privilege('authenticated',c.oid,'UPDATE') or has_table_privilege('authenticated',c.oid,'DELETE')
     )),
  0,
  'Anon và authenticated không có quyền đọc/ghi trực tiếp các bảng bridge'
);

select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='platform_agent' and c.relkind='r'
     and not (
       has_table_privilege('service_role',c.oid,'SELECT')
       and has_table_privilege('service_role',c.oid,'INSERT')
       and has_table_privilege('service_role',c.oid,'UPDATE')
       and has_table_privilege('service_role',c.oid,'DELETE')
     )),
  0,
  'service_role có đủ quyền cần thiết trên các bảng bridge'
);

select ok(
  has_column('platform_agent','jobs','attempt_count')
  and has_column('platform_agent','jobs','max_attempts'),
  'Jobs có bộ đếm retry và giới hạn retry hữu hạn'
);

select like(
  pg_get_functiondef('platform_agent.claim_next_job(uuid)'::regprocedure),
  '%attempt_count >= max_attempts%',
  'Lease hết hạn vượt số lần thử tối đa chuyển sang failure, không lặp vô hạn'
);

select like(
  pg_get_functiondef('platform_agent.agent_may_continue(uuid,uuid)'::regprocedure),
  '%lease_expires_at > now()%',
  'Heartbeat không được gia hạn lease đã hết hạn'
);

select like(
  pg_get_functiondef('platform_agent.finish_job(uuid,uuid,text,text,text)'::regprocedure),
  '%lease_expires_at > now()%',
  'Worker không được ghi kết quả sau khi lease hết hạn'
);

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='platform_agent'
     and (has_function_privilege('anon',p.oid,'EXECUTE')
       or has_function_privilege('authenticated',p.oid,'EXECUTE'))),
  0,
  'Không có hàm nội bộ platform_agent nào được gọi từ trình duyệt'
);

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='platform_agent' and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) cfg
                     where cfg in ('search_path=""','search_path=pg_catalog'))),
  0,
  'Hàm SECURITY DEFINER nội bộ dùng search_path an toàn'
);

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname like 'platform_agent_%'
     and (has_function_privilege('anon',p.oid,'EXECUTE')
       or has_function_privilege('authenticated',p.oid,'EXECUTE'))),
  0,
  'Các RPC wrapper platform_agent_* không được cấp EXECUTE cho trình duyệt'
);

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname like 'platform_agent_%'
     and not has_function_privilege('service_role',p.oid,'EXECUTE')),
  0,
  'service_role được phép gọi các RPC wrapper của bridge'
);

select * from finish();
rollback;
