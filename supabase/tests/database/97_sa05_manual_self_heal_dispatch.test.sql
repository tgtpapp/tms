begin;
select no_plan();

insert into auth.users(id,email) values
  ('00000000-0000-0000-0000-0000000000d1','platform-admin-test@example.com')
on conflict(id) do nothing;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$,'Bootstrap Super Admin cho kiểm thử SA05');

select is((public.platform_self_heal_settings_get()->>'enabled')::boolean,false,
  'Self-Healing mặc định OFF khi chưa có cấu hình');
select lives_ok($cmd$ select public.platform_self_heal_run_now() $cmd$,
  'Chạy bảo trì thủ công được phép khi chưa từng lưu lịch');
select ok(public.platform_self_heal_settings_get() ? 'updated_at',
  'Lượt chạy thủ công tự tạo dòng cấu hình mặc định qua RPC bảo vệ');
select is((public.platform_self_heal_settings_get()->>'enabled')::boolean,false,
  'Tự khởi tạo cấu hình không tự bật lịch tự động');
select is((select status from public.platform_self_heal_runs_list() order by requested_at desc limit 1),'queued',
  'Yêu cầu thủ công được xếp hàng để điều phối');

select * from finish();
rollback;
