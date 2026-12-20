-- Cầu nối app.* → public cho PostgREST: đây là đường mà Edge Function Super Admin thật sự gọi.
-- Kiểm: view tồn tại & là security_invoker, chỉ service_role có quyền (người dùng thường KHÔNG),
-- hàm bọc vẫn bắt buộc Super Admin, và bảng bí mật không lộ ra ngoài.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ---------------------------------------------------------------- View tồn tại + security_invoker
select ok(to_regclass('public.infrastructure_providers') is not null, 'Có view public.infrastructure_providers');
select ok(to_regclass('public.infrastructure_components') is not null, 'Có view public.infrastructure_components');
select ok(to_regclass('public.infrastructure_health_checks') is not null, 'Có view public.infrastructure_health_checks');
select ok(to_regclass('public.provider_credentials') is not null, 'Có view public.provider_credentials');
select ok(to_regclass('public.migration_steps') is not null, 'Có view public.migration_steps');
select ok(to_regclass('public.migration_job_tenants') is not null, 'Có view public.migration_job_tenants');
select ok(to_regclass('public.migration_job_assets') is not null, 'Có view public.migration_job_assets');
select ok(to_regclass('public.platform_stats') is not null, 'Có view public.platform_stats');

select is(
  (select count(*)::int from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relname in ('infrastructure_providers', 'infrastructure_components', 'infrastructure_health_checks',
                        'provider_credentials', 'migration_steps', 'migration_job_tenants', 'migration_job_assets',
                        'platform_stats')
      and c.relkind = 'v'
      and coalesce(array_to_string(c.reloptions, ','), '') like '%security_invoker=true%'),
  8, 'Cả 8 view đều là security_invoker (RLS của bảng gốc vẫn có hiệu lực)');

-- ---------------------------------------------------------------- Quyền: chỉ service_role
select ok(has_table_privilege('service_role', 'public.infrastructure_providers', 'select'), 'service_role đọc được nhà cung cấp');
select ok(has_table_privilege('service_role', 'public.infrastructure_providers', 'delete'), 'service_role xóa được nhà cung cấp');
select ok(has_table_privilege('service_role', 'public.provider_credentials', 'select'), 'service_role đọc credentials (Edge Function)');
select ok(has_table_privilege('service_role', 'public.platform_stats', 'select'), 'service_role đọc platform_stats');
select ok(has_table_privilege('service_role', 'public.migration_steps', 'select'), 'service_role đọc bước di dời');

select is(
  (select count(*)::int
     from (values ('public.infrastructure_providers'), ('public.infrastructure_components'),
                  ('public.infrastructure_health_checks'), ('public.provider_credentials'),
                  ('public.migration_steps'), ('public.migration_job_tenants'),
                  ('public.migration_job_assets'), ('public.platform_stats')) as v(tbl)
    where has_table_privilege('authenticated', v.tbl, 'select')
       or has_table_privilege('authenticated', v.tbl, 'insert')
       or has_table_privilege('authenticated', v.tbl, 'update')
       or has_table_privilege('authenticated', v.tbl, 'delete')),
  0, 'Người dùng đăng nhập thường KHÔNG có quyền nào trên các view hạ tầng');
select is(
  (select count(*)::int
     from (values ('public.infrastructure_providers'), ('public.provider_credentials'),
                  ('public.migration_steps'), ('public.platform_stats')) as v(tbl)
    where has_table_privilege('anon', v.tbl, 'select')),
  0, 'Khách chưa đăng nhập cũng không đọc được');

-- ---------------------------------------------------------------- Hàm bọc giữ nguyên kiểm tra quyền
select ok(has_function_privilege('authenticated', 'public.migration_create_job(text,text,text,jsonb)', 'execute'),
  'Người đăng nhập gọi được public.migration_create_job (hàm tự kiểm tra Super Admin)');
select ok(not has_function_privilege('authenticated', 'public.migration_update_step(uuid,integer,text,jsonb,text)', 'execute'),
  'Người đăng nhập KHÔNG gọi được migration_update_step (chỉ service_role)');
select ok(not has_function_privilege('anon', 'public.migration_create_job(text,text,text,jsonb)', 'execute'),
  'Khách chưa đăng nhập không gọi được migration_create_job');
select is(
  (select count(*)::int from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('migration_create_job', 'migration_list_jobs', 'migration_update_step')
      and p.prosecdef and 'search_path=""' = any(coalesce(p.proconfig, '{}'))),
  3, 'Cả 3 hàm bọc đều security definer + search_path rỗng');

-- ---------------------------------------------------------------- Hành vi thật
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000013a1', 'bridge-admin@test.local'),
  ('00000000-0000-0000-0000-0000000013b1', 'bridge-owner@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000013a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo Super Admin');
select lives_ok($$ select public.create_tenant('nha-xe-bridge', 'Nhà xe cầu nối') $$, 'Tạo nhà xe');
reset role;

select lives_ok($$
  select public.svc_register_app_user('00000000-0000-0000-0000-0000000013b1',
    (select id from public.tenants where code = 'nha-xe-bridge'), '0913000001', 'Chủ nhà xe', 'owner')
$$, 'Tạo chủ nhà xe (không phải Super Admin)');

-- Chủ nhà xe thường: gọi hàm bọc phải bị từ chối, không tạo được job.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000013b1","role":"authenticated"}';
select throws_ok($$ select public.migration_create_job('platform', 'src', 'dst') $$,
  '42501', null, 'Chủ nhà xe không tạo được job di dời');
select throws_ok($$ select * from public.migration_list_jobs() $$,
  '42501', null, 'Chủ nhà xe không xem được danh sách job');

-- Super Admin: tạo được job và thấy đủ 8 bước qua view public.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000013a1","role":"authenticated"}';
select lives_ok($$ select public.migration_create_job('platform', 'may-cu', 'may-moi') $$, 'Super Admin tạo được job di dời');
select is((select count(*)::int from public.migration_list_jobs()), 1, 'Danh sách job có đúng 1 job vừa tạo');
select is(
  (select created_by from public.migration_list_jobs() limit 1),
  '00000000-0000-0000-0000-0000000013a1'::uuid,
  'Job ghi đúng người tạo (created_by = auth.uid(), không phải null)');
-- Đọc 8 bước qua view public (đường Edge Function dùng bằng service_role cũng đi qua view này).
reset role;
select is(
  (select count(*)::int from public.migration_steps s
    join app.migration_jobs j on j.id = s.job_id),
  8, 'Job có đủ 8 bước mặc định, đọc được qua view public.migration_steps');

-- Ghi/xóa nhà cung cấp đúng như Edge Function làm bằng service_role.
set local role service_role;
select lives_ok($$
  insert into public.infrastructure_providers (category_id, name, display_name, adapter_type)
  select id, 'cf-bridge', 'Cloudflare (kiểm thử)', 'cloudflare'
  from app.infrastructure_categories where code = 'frontend_hosting' limit 1
$$, 'service_role tạo được nhà cung cấp qua view');
select lives_ok($$ delete from public.infrastructure_providers where name = 'cf-bridge' $$,
  'service_role xóa được nhà cung cấp qua view');
reset role;

select * from finish();
rollback;
