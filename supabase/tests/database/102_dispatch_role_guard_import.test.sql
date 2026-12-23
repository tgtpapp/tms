-- Regression test: app.nhap_lich must not bypass employee-role validation.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

insert into public.tenants (id, code, name)
values ('99999999-9999-9999-9999-999999999901', 'zz-role-guard-901', 'Kiểm thử role guard');
insert into public.routes (id, tenant_id, code, name)
values ('99999999-9999-9999-9999-999999999902', '99999999-9999-9999-9999-999999999901', 'RG-TEST', 'Tuyến kiểm thử role guard');
insert into public.staff_members (id, tenant_id, full_name, position, joined_on, job_title)
values
 ('99999999-9999-9999-9999-999999999903', '99999999-9999-9999-9999-999999999901', 'Nhân viên phụ xe', 'nhan_vien', current_date, 'Phú xe'),
 ('99999999-9999-9999-9999-999999999904', '99999999-9999-9999-9999-999999999901', 'Nhân viên kế toán', 'nhan_vien', current_date, 'Kế toán'),
 ('99999999-9999-9999-9999-999999999905', '99999999-9999-9999-9999-999999999901', 'Lái xe thử nghiệm', 'lai_xe', current_date, null);
insert into public.trips (id, tenant_id, route_id, direction, service_date, depart_at, arrive_at, status)
values ('99999999-9999-9999-9999-999999999906', '99999999-9999-9999-9999-999999999901',
 '99999999-9999-9999-9999-999999999902', 'di', current_date + 1,
 now() + interval '1 day', now() + interval '1 day 3 hours', 'mo');
select set_config('app.nhap_lich', 'on', true);

select lives_ok($test$
  insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
  select t.tenant_id, t.id, 'phu_xe', s.id, tstzrange(t.depart_at, t.arrive_at, '[)'), true
  from public.trips t join public.staff_members s on s.id = '99999999-9999-9999-9999-999999999903'
  where t.id = '99999999-9999-9999-9999-999999999906'
$test$, 'Nhập lịch vẫn cho phép phụ xe có chức danh Phú xe');

select throws_ok($test$
  insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
  select t.tenant_id, t.id, 'phu_xe', s.id, tstzrange(t.depart_at, t.arrive_at, '[)'), true
  from public.trips t join public.staff_members s on s.id = '99999999-9999-9999-9999-999999999904'
  where t.id = '99999999-9999-9999-9999-999999999906'
$test$, '22023', null, 'Nhập lịch không bỏ qua kiểm tra chức danh phụ xe');

select throws_ok($test$
  insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
  select t.tenant_id, t.id, 'lai_xe_1', s.id, tstzrange(t.depart_at, t.arrive_at, '[)'), true
  from public.trips t join public.staff_members s on s.id = '99999999-9999-9999-9999-999999999903'
  where t.id = '99999999-9999-9999-9999-999999999906'
$test$, '22023', null, 'Nhập lịch không bỏ qua kiểm tra chức vụ lái xe');

select lives_ok($test$
  insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
  select t.tenant_id, t.id, 'lai_xe_10', s.id, tstzrange(t.depart_at, t.arrive_at, '[)'), true
  from public.trips t join public.staff_members s on s.id = '99999999-9999-9999-9999-999999999905'
  where t.id = '99999999-9999-9999-9999-999999999906'
$test$, 'Nhập lịch cho phép lái xe ở vai trò nhiều chữ số');

select is(
  (select count(*)::int from public.trip_crew
   where trip_id = '99999999-9999-9999-9999-999999999906' and role = 'phu_xe'),
  1,
  'Chỉ có một phụ xe hợp lệ được ghi'
);
select is(
  (select count(*)::int from public.trip_crew
   where trip_id = '99999999-9999-9999-9999-999999999906' and role = 'lai_xe_10'),
  1,
  'Lái xe hợp lệ ở vai trò nhiều chữ số được ghi'
);

select * from finish();
rollback;
