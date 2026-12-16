begin;
select plan(7);

select has_table('public', 'ai_daily_banner_cache', 'Bảng cache banner dùng chung được tạo');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.ai_daily_banner_cache'::regclass),
  'Bảng cache bật RLS'
);
select ok(not has_table_privilege('anon', 'public.ai_daily_banner_cache', 'SELECT'),
  'anon không đọc được metadata banner');
select ok(not has_table_privilege('authenticated', 'public.ai_daily_banner_cache', 'SELECT'),
  'authenticated không đọc trực tiếp bảng cache');
select ok(has_table_privilege('service_role', 'public.ai_daily_banner_cache', 'SELECT'),
  'service_role đọc được cache');
select ok(has_table_privilege('service_role', 'public.ai_daily_banner_cache', 'INSERT'),
  'service_role tạo bản ghi cache');
select ok(has_table_privilege('service_role', 'public.ai_daily_banner_cache', 'DELETE'),
  'service_role dọn cache cũ');

select * from finish();
rollback;
