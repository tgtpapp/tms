-- AI Code Agent intake: permission-gated tenant submission and platform-only review.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Isolated fixtures: no production tenant data is read or modified.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'platform-code-agent@test.local', '{}'),
  ('00000000-0000-0000-0000-0000000000b1', 'owner-code-agent@test.local', '{}'),
  ('00000000-0000-0000-0000-0000000000b3', 'seller-code-agent@test.local', '{}'),
  ('00000000-0000-0000-0000-0000000000b5', 'admin-code-agent@test.local', '{}');

insert into public.platform_admins (user_id)
values ('00000000-0000-0000-0000-0000000000a1');

insert into public.tenants (code, name, status, phone)
values ('code-agent-test', 'Nhà xe kiểm thử AI Code Agent', 'active', '0900000099');

select app.seed_system_roles((select id from public.tenants where code = 'code-agent-test'));

insert into public.app_users (id, tenant_id, phone, full_name, status)
select v.user_id, t.id, v.phone, v.full_name, 'active'
from public.tenants t
cross join (values
  ('00000000-0000-0000-0000-0000000000b1'::uuid, '0900000001', 'Chủ nhà xe kiểm thử'),
  ('00000000-0000-0000-0000-0000000000b3'::uuid, '0900000003', 'Nhân viên kiểm thử'),
  ('00000000-0000-0000-0000-0000000000b5'::uuid, '0900000005', 'Quản trị kiểm thử')
) v(user_id, phone, full_name)
where t.code = 'code-agent-test';

insert into public.user_roles (tenant_id, user_id, role_id, scope_type, scope_id)
select t.id, v.user_id, r.id, 'tenant', null
from public.tenants t
join (values
  ('00000000-0000-0000-0000-0000000000b1'::uuid, 'owner'),
  ('00000000-0000-0000-0000-0000000000b3'::uuid, 'seller'),
  ('00000000-0000-0000-0000-0000000000b5'::uuid, 'admin')
) v(user_id, role_code) on true
join public.roles r on r.tenant_id = t.id and r.code = v.role_code
where t.code = 'code-agent-test';

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select ok(app.has_permission_anywhere('support.code_request'), 'Chủ nhà xe có quyền đề xuất AI sửa code');
select lives_ok(
  $$ select public.support_code_request_open(
    'Thu nhỏ popup Điều hành; api_key=sk-abcdefghijklmnopqrstuv',
    '{"screen":"Điều hành","errors":["ResizeObserver loop","Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789"],"private_field":"must-not-pass"}'
  ) $$,
  'Chủ nhà xe gửi được yêu cầu sửa code'
);
reset role;

select is((select count(*)::int from public.platform_code_requests), 1, 'Yêu cầu được chuyển vào hàng đợi nền tảng');
select is((select status from public.platform_code_requests limit 1), 'pending', 'Yêu cầu mặc định chờ duyệt');
select is((select context ->> 'screen' from public.platform_code_requests limit 1), 'Điều hành', 'Ngữ cảnh màn hình được giữ');
select ok((select not (context ? 'private_field') from public.platform_code_requests limit 1), 'Trường ngoài danh sách kỹ thuật bị loại bỏ');
select ok((select request_text like '%[REDACTED]%' from public.platform_code_requests limit 1), 'Nội dung yêu cầu đã che khóa API');
select ok((select request_text not like '%abcdefghijklmnopqrstuv%' from public.platform_code_requests limit 1), 'Không lưu khóa API thô trong hàng đợi nền tảng');
select ok((select exists (
  select 1 from jsonb_array_elements_text(context -> 'errors') e
  where e like '%[REDACTED]%'
) from public.platform_code_requests limit 1), 'Chuỗi lỗi đã che Bearer token');
select ok((select not exists (
  select 1 from jsonb_array_elements_text(context -> 'errors') e
  where e like '%abcdefghijklmnopqrstuvwxyz0123456789%'
) from public.platform_code_requests limit 1), 'Không lưu Bearer token thô trong ngữ cảnh');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select ok(not app.has_permission_anywhere('support.code_request'), 'Nhân viên không được mặc định có quyền');
select throws_ok($$ select public.support_code_request_open('Tự ý sửa code', '{}') $$, '42501', null, 'Nhân viên không thể gửi yêu cầu sửa code');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b5","role":"authenticated"}';
select ok(not app.has_permission_anywhere('support.code_request'), 'Quản trị không được mặc định có quyền');
select throws_ok($$ select public.support_code_request_open('Tự ý sửa code', '{}') $$, '42501', null, 'Quản trị không thể gửi yêu cầu nếu chưa được cấp riêng');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is((select count(*)::int from public.platform_code_requests_list()), 1, 'Super Admin đọc được hàng đợi');
select lives_ok(
  format('select public.platform_code_request_set_status(%L, %L, %L)', (select id from public.platform_code_requests_list() limit 1), 'approved', 'Đã duyệt kiểm thử'),
  'Super Admin duyệt được yêu cầu'
);
reset role;
select is((select status from public.platform_code_requests limit 1), 'approved', 'Trạng thái duyệt được lưu');
select ok(
  exists (
    select 1 from public.platform_audit_logs_list(200, 0)
    where entity = 'platform_code_request'
      and entity_id in (select id::text from public.platform_code_requests)
      and action = 'approve'
  ),
  'Quyết định duyệt được ghi vào nhật ký nền tảng'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok($$ select * from public.platform_code_requests_list() $$, '42501', null, 'Chủ nhà xe không đọc được hàng đợi nền tảng');

select * from finish();
rollback;
