-- Kiểm thử: nhật ký phiên Trợ lý AI Đa phương thức (ai_live_sessions)
-- - Người dùng tự ghi lại lịch sử hội thoại / tóm tắt thao tác của PHIÊN CỦA MÌNH sau khi kết thúc.
-- - Cách ly nhà xe: không thấy và không ghi được nhật ký của nhà xe khác; không ghi thay người khác.
-- - Nhật ký bất biến: authenticated không sửa / xóa được.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'ua2@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'ub@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'nha-xe-a'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b2', (select id from public.tenants where code = 'nha-xe-a'), '0900000002', 'Nhân viên A2', null) $$, 'Nhân viên A2');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'nha-xe-b'), '0900000003', 'Chủ B', 'owner') $$, 'Chủ B');

-- Chủ A ghi nhật ký phiên của mình
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ insert into public.ai_live_sessions
    (tenant_id, user_id, started_at, screen_start, summary, transcript, actions)
  values
    ((select id from public.tenants where code = 'nha-xe-a'), '00000000-0000-0000-0000-0000000000b1', now(),
     'Điều hành', 'Hỏi chuyến 23:55, giữ chỗ A05 cho khách 0901…',
     '[{"role":"user","text":"Còn ghế trống chuyến 23:55 không?"},{"role":"model","text":"Còn 6 ghế trống."}]'::jsonb,
     '[{"tool":"create_booking_draft","status":"confirmed"}]'::jsonb) $$, 'Ghi lịch sử phiên của mình');
select is((select count(*)::int from public.ai_live_sessions), 1, 'Thấy 1 nhật ký của mình');
select is((select summary from public.ai_live_sessions limit 1) like 'Hỏi chuyến%', true, 'Tóm tắt được lưu nguyên văn');

-- Không ghi thay người khác cùng nhà xe
select throws_ok($$ insert into public.ai_live_sessions
    (tenant_id, user_id, started_at, transcript)
  values
    ((select id from public.tenants where code = 'nha-xe-a'), '00000000-0000-0000-0000-0000000000b2', now(), '[]'::jsonb) $$,
  '42501', null, 'Không ghi thay nhật ký của người khác');

-- Không ghi nhật ký cho nhà xe khác
select throws_ok($$ insert into public.ai_live_sessions
    (tenant_id, user_id, started_at, transcript)
  values
    ((select id from public.tenants where code = 'nha-xe-b'), '00000000-0000-0000-0000-0000000000b1', now(), '[]'::jsonb) $$,
  '42501', null, 'Không ghi nhật ký cho nhà xe khác');

-- Nhật ký bất biến: không sửa, không xóa
select throws_ok($$ update public.ai_live_sessions set summary = 'sửa' $$, '42501', null, 'Không sửa được nhật ký');
select throws_ok($$ delete from public.ai_live_sessions $$, '42501', null, 'Không xóa được nhật ký');

-- Người cùng nhà xe khác không thấy nhật ký của Chủ A
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select is((select count(*)::int from public.ai_live_sessions), 0, 'Người khác cùng nhà xe không thấy nhật ký của mình');

-- Nhà xe B: không thấy gì của nhà xe A
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.ai_live_sessions), 0, 'Nhà xe B không thấy nhật ký nhà xe A');
select * from finish();
rollback;
