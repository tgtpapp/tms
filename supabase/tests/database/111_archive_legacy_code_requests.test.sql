-- Integration test runs after PR #504's shared RLS InitPlan migration.
begin;
select no_plan();

select ok(to_regclass('app.platform_code_requests_archive') is not null,
  'Dữ liệu yêu cầu coding agent cũ có bảng lưu trữ nội bộ');

select ok((
  select relrowsecurity
  from pg_class
  where oid = 'app.platform_code_requests_archive'::regclass
), 'Bảng lưu trữ bật RLS');

select ok(
  not has_table_privilege('anon', 'app.platform_code_requests_archive', 'SELECT')
  and not has_table_privilege('authenticated', 'app.platform_code_requests_archive', 'SELECT')
  and not has_table_privilege('service_role', 'app.platform_code_requests_archive', 'SELECT'),
  'Không cấp quyền đọc bảng lưu trữ cho API hoặc service_role');

select ok(to_regclass('public.platform_code_requests') is null,
  'Bảng yêu cầu coding agent cũ được gỡ khỏi API sau khi lưu trữ');

select * from finish();
rollback;
