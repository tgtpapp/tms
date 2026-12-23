-- Regression tests: import flags must not bypass dispatch crew-role validation.
begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

insert into public.tenants (id, code, name)
values ('99999999-9999-9999-9999-999999999901', 'zz-role-guard-901', 'Kiểm thử role guard');
insert into public.routes (id, tenant_id, code, name)
values ('99999999-9999-9999-9999-999999999902', '99999999-9999-9999-9999-999999999901', 'RG-TEST', 'Tuyến kiểm thử role guard');
insert into public.staff_members (id, tenant_id, full_name, position, joined_on, job_title)
values
 ('99999999-9999-9999-9999-999999999903', '99999999-9999-9999-9999-999999999901', 'Nhân viên phụ xe', 'nhan_vien', current_date, 'Phụ xe'),
 ('99999999-9999-9999-9999-999999999904', '99999999-9999-9999-9999-999999999901', 'Nhân viên kế toán', 'nhan_vien', current_date, 'Kế toán'),
 ('99999999-9999-9999-9999-999999999905', '99999999-9999-9999-9999-999999999901', 'Lái xe thử nghiệm', 'lai_xe', current_date, null);
insert into public.trips (id, tenant_id, route_id, direction, service_date, depart_at, arrive_at, status)
values ('99999999-9999-9999-9999-999999999906', '99999999-9999-9999-9999-999999999901',
 '99999999-9999-9999-9999-999999999902', 'di', current_date + 1,
 now() + interval '1 day', now() + interval '1 day 3 hours', 'mo');

select set_config('app.nhap_lich', 'on', true);

select lives_ok(format(
  'insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active) ' ||
  'select t.tenant_id, t.id, %L, %L, tstzrange(t.depart_at, t.arrive_at, ''[)''), true ' ||
  'from public.trips t where t.id = %L',
  'phu_xe', '99999999-9999-9999-9999-999999999903', '99999999-9999-9999-9999-999999999906'),
  'Cho phép nhân viên có chức danh Phụ xe ngay cả khi đang nhập lịch');

select throws_ok(format(
  'insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active) ' ||
  'select t.tenant_id, t.id, %L, %L, tstzrange(t.depart_at, t.arrive_at, ''[)''), true ' ||
  'from public.trips t where t.id = %L',
  'phu_xe', '99999999-9999-9999-9999-999999999904', '99999999-9999-9999-9999-999999999906'),
  '22023', null, 'Từ chối nhân viên không có chức danh Phụ xe');

select throws_ok(format(
  'insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active) ' ||
  'select t.tenant_id, t.id, %L, %L, tstzrange(t.depart_at, t.arrive_at, ''[)''), true ' ||
  'from public.trips t where t.id = %L',
  'lai_xe_1', '99999999-9999-9999-9999-999999999903', '99999999-9999-9999-9999-999999999906'),
  '22023', null, 'Từ chối người có chức danh Phụ xe làm lái xe');

select lives_ok(format(
  'insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active) ' ||
  'select t.tenant_id, t.id, %L, %L, tstzrange(t.depart_at, t.arrive_at, ''[)''), true ' ||
  'from public.trips t where t.id = %L',
  'lai_xe_10', '99999999-9999-9999-9999-999999999905', '99999999-9999-9999-9999-999999999906'),
  'Nhận diện đúng vai trò lái xe từ số 10 trở lên');

select * from finish();
rollback;
