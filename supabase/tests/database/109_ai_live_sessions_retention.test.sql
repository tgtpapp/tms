-- Nhật ký Trợ lý AI Đa phương thức (dữ liệu cá nhân) chỉ giữ 90 ngày:
-- chỉ máy chủ dọn được, người dùng bình thường không gọi được, không xóa bản còn trong hạn.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000010a1', 'live-admin@test.local'),
  ('00000000-0000-0000-0000-0000000010b1', 'live-user@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000010a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo Super Admin');
select lives_ok($$ select public.create_tenant('nha-xe-live', 'Nhà xe trợ lý giọng nói') $$, 'Tạo nhà xe');
reset role;

insert into public.ai_live_sessions (tenant_id, user_id, started_at, ended_at, summary)
select t.id, '00000000-0000-0000-0000-0000000010b1',
       now() - interval '200 days', now() - interval '200 days', 'Phiên rất cũ (phải bị dọn)'
from public.tenants t where t.code = 'nha-xe-live';
insert into public.ai_live_sessions (tenant_id, user_id, started_at, ended_at, summary)
select t.id, '00000000-0000-0000-0000-0000000010b1',
       now() - interval '40 days', now() - interval '40 days', 'Phiên còn trong hạn (phải giữ)'
from public.tenants t where t.code = 'nha-xe-live';
select is((select count(*)::int from public.ai_live_sessions), 2, 'Có 2 phiên trước khi dọn');

set local role service_role;
select is(app.svc_ai_live_purge(90), 1, 'Chỉ xóa phiên cũ hơn 90 ngày');
select is((select count(*)::int from public.ai_live_sessions), 1, 'Giữ lại phiên còn trong hạn');
select is((select summary from public.ai_live_sessions), 'Phiên còn trong hạn (phải giữ)', 'Đúng bản ghi được giữ');
select throws_ok($$ select app.svc_ai_live_purge(5) $$, '22023', null, 'Không cho giữ ít hơn 30 ngày');
select is(app.svc_ai_live_purge(null), 0, 'Thiếu tham số thì dùng mặc định 90 ngày');
reset role;

-- Người dùng thường và khách không dọn được nhật ký AI.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000010b1","role":"authenticated"}';
select throws_ok($$ select app.svc_ai_live_purge(90) $$, '42501', null, 'Người dùng không dọn được nhật ký trợ lý AI');
reset role;

set local role anon;
select throws_ok($$ select app.svc_ai_live_purge(90) $$, '42501', null, 'Khách không dọn được nhật ký trợ lý AI');
reset role;

select * from finish();
rollback;
