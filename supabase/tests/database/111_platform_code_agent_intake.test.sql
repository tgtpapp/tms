-- AI Code Agent intake: chỉ người được cấp quyền mới chuyển yêu cầu sang hàng đợi nền tảng.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'platform@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'owner@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'seller@test.local'),
  ('00000000-0000-0000-0000-0000000000b5', 'admin@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo Super Admin kiểm thử');
select lives_ok($$ select public.create_tenant('code-agent-test', 'Nhà xe kiểm thử') $$, 'Tạo tenant kiểm thử');
reset role;

select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'code-agent-test'), '0900000001', 'Chủ nhà xe', 'owner') $$, 'Tạo Chủ nhà xe');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b3', (select id from public.tenants where code = 'code-agent-test'), '0900000003', 'Nhân viên bán vé', 'seller') $$, 'Tạo nhân viên');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b5', (select id from public.tenants where code = 'code-agent-test'), '0900000005', 'Quản trị', 'admin') $$, 'Tạo Quản trị');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select ok(app.has_permission('support.code_request'), 'Chủ nhà xe có quyền đề xuất AI sửa code');
create temp table code_req as
  select public.support_code_request_open('Thu nhỏ popup Điều hành', '{"screen":"Điều hành","errors":["ResizeObserver loop"]}') id;
reset role;
select is((select count(*)::int from public.platform_code_requests), 1, 'Yêu cầu được chuyển vào hàng đợi nền tảng');
select is((select status from public.platform_code_requests limit 1), 'pending', 'Yêu cầu mặc định chờ duyệt');
select is((select context ->> 'screen' from public.platform_code_requests limit 1), 'Điều hành', 'Chỉ lưu ngữ cảnh kỹ thuật đã lọc');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select ok(not app.has_permission('support.code_request'), 'Nhân viên không được mặc định có quyền');
select throws_ok($$ select public.support_code_request_open('Tự ý sửa code', '{}') $$, '42501', null, 'Nhân viên không thể gửi yêu cầu sửa code');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b5","role":"authenticated"}';
select ok(not app.has_permission('support.code_request'), 'Quản trị không được mặc định có quyền');
select throws_ok($$ select public.support_code_request_open('Tự ý sửa code', '{}') $$, '42501', null, 'Quản trị không thể gửi yêu cầu nếu chưa được cấp riêng');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is((select count(*)::int from public.platform_code_requests_list()), 1, 'Chỉ Super Admin đọc được hàng đợi');
select lives_ok(format('select public.platform_code_request_set_status(%L, %L, %L)', (select id from code_req), 'approved', 'Đã duyệt kiểm thử'), 'Super Admin duyệt được yêu cầu');
reset role;
select is((select status from public.platform_code_requests limit 1), 'approved', 'Trạng thái duyệt được lưu');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok($$ select * from public.platform_code_requests_list() $$, '42501', null, 'Chủ nhà xe không đọc được hàng đợi nền tảng');

reset role;
select * from finish();
rollback;
