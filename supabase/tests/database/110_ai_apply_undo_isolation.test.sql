-- AI ghi lịch chạy + vé (ai_apply) và hoàn tác (ai_undo): đây là đường GHI dữ liệu nghiệp vụ thật.
-- Kiểm: chặn người thiếu quyền, chặn lô quá lớn, tuyến lạ không tạo chuyến, hoàn tác chỉ trong
-- đúng nhà xe (nhà xe khác không thấy/không hoàn tác được), và mỗi lần ghi chỉ hoàn tác một lần.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000011a1', 'apply-admin@test.local'),
  ('00000000-0000-0000-0000-0000000011b1', 'apply-owner-a@test.local'),
  ('00000000-0000-0000-0000-0000000011b5', 'apply-driver-a@test.local'),
  ('00000000-0000-0000-0000-0000000011c1', 'apply-owner-b@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000011a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo Super Admin');
select lives_ok($$ select public.create_tenant('nha-xe-apply-a', 'Nhà xe AI ghi A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-apply-b', 'Nhà xe AI ghi B') $$, 'Tạo nhà xe B');
reset role;

select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000011b1', (select id from public.tenants where code = 'nha-xe-apply-a'), '0911000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000011b5', (select id from public.tenants where code = 'nha-xe-apply-a'), '0911000005', 'Lái A', 'driver') $$, 'Lái xe A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000011c1', (select id from public.tenants where code = 'nha-xe-apply-b'), '0911000009', 'Chủ B', 'owner') $$, 'Chủ B');

-- Dữ liệu thật của nhà xe A: một tuyến + một chuyến trống do AI vừa tạo.
insert into public.routes (tenant_id, code, name, distance_km)
select id, 'AI-APPLY-A', 'Tuyến AI A', 120 from public.tenants where code = 'nha-xe-apply-a';
insert into public.trips (tenant_id, route_id, direction, service_date, depart_at, arrive_at, status)
select t.id, r.id, 'di', current_date + 5,
       ((current_date + 5)::timestamp + time '08:00') at time zone 'Asia/Ho_Chi_Minh',
       ((current_date + 5)::timestamp + time '11:30') at time zone 'Asia/Ho_Chi_Minh',
       'mo'
from public.tenants t
join public.routes r on r.tenant_id = t.id and r.code = 'AI-APPLY-A'
where t.code = 'nha-xe-apply-a';
insert into public.ai_actions (tenant_id, kind, summary, trip_ids, created_by)
select t.id, 'lich', 'AI thêm chuyến (kiểm thử)', array[tr.id], '00000000-0000-0000-0000-0000000011b1'
from public.tenants t
join public.trips tr on tr.tenant_id = t.id
join public.routes r on r.tenant_id = t.id and r.id = tr.route_id and r.code = 'AI-APPLY-A'
where t.code = 'nha-xe-apply-a';
select set_config('t110.action', (
  select a.id::text from public.ai_actions a
  join public.tenants t on t.id = a.tenant_id
  where t.code = 'nha-xe-apply-a' order by a.created_at desc limit 1
), true);
select is((select count(*)::int from public.trips tr join public.tenants t on t.id = tr.tenant_id where t.code = 'nha-xe-apply-a'), 1,
  'Nhà xe A có đúng 1 chuyến trước khi hoàn tác');

-- ------------------------------------------------ Chặn người thiếu quyền
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000011b5","role":"authenticated"}';
select throws_ok($$ select public.ai_apply('[]'::jsonb, '[{"ngay":"2026-12-30","tuyen":"AI-APPLY-A","gio":"09:00"}]'::jsonb) $$,
  '42501', null, 'Lái xe không được ghi lịch chạy bằng AI');
select throws_ok(format($$ select public.ai_undo(%L::uuid) $$, current_setting('t110.action')),
  '42501', null, 'Lái xe không được hoàn tác lần ghi của AI');

-- ------------------------------------------------ Chặn lô quá lớn + tuyến lạ
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000011b1","role":"authenticated"}';
select throws_ok($$ select public.ai_apply(
  (select jsonb_agg(jsonb_build_object('ngay','2026-12-30','tuyen','AI-APPLY-A','gio','09:00','ghe','A' || g)) from generate_series(1,201) g),
  '[]'::jsonb) $$, '22023', null, 'Quá 200 dòng vé trong một lần bị chặn');
select is(
  public.ai_apply('[]'::jsonb, '[{"ngay":"2026-12-30","tuyen":"KHONG-CO-TUYEN-NAY","gio":"09:00"}]'::jsonb) -> 'lich' -> 'loi' -> 0 ->> 'loi',
  'Không có tuyến này trong TMS', 'Tuyến không tồn tại thì chỉ báo lỗi, không tạo chuyến');
select is((select count(*)::int from public.trips tr join public.tenants t on t.id = tr.tenant_id where t.code = 'nha-xe-apply-a'), 1,
  'Không có chuyến nào được thêm từ tuyến lạ');

-- ------------------------------------------------ Cách ly nhà xe khi hoàn tác
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000011c1","role":"authenticated"}';
select throws_ok(format($$ select public.ai_undo(%L::uuid) $$, current_setting('t110.action')),
  'P0002', null, 'Nhà xe B không hoàn tác được lần ghi của nhà xe A');
reset role;
select is((select count(*)::int from public.trips tr join public.tenants t on t.id = tr.tenant_id where t.code = 'nha-xe-apply-a'), 1,
  'Chuyến của nhà xe A vẫn còn sau khi nhà xe B thử hoàn tác');

-- ------------------------------------------------ Chủ A hoàn tác đúng một lần
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000011b1","role":"authenticated"}';
select is(public.ai_undo(current_setting('t110.action')::uuid) ->> 'lich', '1', 'Chủ A hoàn tác: xóa đúng 1 chuyến trống');
select throws_ok(format($$ select public.ai_undo(%L::uuid) $$, current_setting('t110.action')), '22023', null, 'Hoàn tác lần hai bị chặn');
reset role;
select is((select count(*)::int from public.trips tr join public.tenants t on t.id = tr.tenant_id where t.code = 'nha-xe-apply-a'), 0,
  'Chuyến đã bị xóa khỏi nhà xe A');
select isnt((select reverted_by from public.ai_actions a join public.tenants t on t.id = a.tenant_id
             where t.code = 'nha-xe-apply-a' and a.id = current_setting('t110.action')::uuid), null,
  'Ghi lại người hoàn tác');

select * from finish();
rollback;
