-- Regression test: app.nhap_lich must not bypass employee-role validation.
begin;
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

do 'begin
  insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
  select t.tenant_id, t.id, ''phu_xe'', s.id, tstzrange(t.depart_at,t.arrive_at,''[)''), true
  from public.trips t join public.staff_members s on s.id=''99999999-9999-9999-9999-999999999903''
  where t.id=''99999999-9999-9999-9999-999999999906'';

  begin
    insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
    select t.tenant_id, t.id, ''phu_xe'', s.id, tstzrange(t.depart_at,t.arrive_at,''[)''), true
    from public.trips t join public.staff_members s on s.id=''99999999-9999-9999-9999-999999999904''
    where t.id=''99999999-9999-9999-9999-999999999906'';
    raise exception ''Expected non-helper rejection'' using errcode = ''P0001'';
  exception when sqlstate ''22023'' then null;
  end;

  begin
    insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
    select t.tenant_id, t.id, ''lai_xe_1'', s.id, tstzrange(t.depart_at,t.arrive_at,''[)''), true
    from public.trips t join public.staff_members s on s.id=''99999999-9999-9999-9999-999999999903''
    where t.id=''99999999-9999-9999-9999-999999999906'';
    raise exception ''Expected driver-role rejection'' using errcode = ''P0001'';
  exception when sqlstate ''22023'' then null;
  end;

  insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
  select t.tenant_id, t.id, ''lai_xe_10'', s.id, tstzrange(t.depart_at,t.arrive_at,''[)''), true
  from public.trips t join public.staff_members s on s.id=''99999999-9999-9999-9999-999999999905''
  where t.id=''99999999-9999-9999-9999-999999999906'';

  if (select count(*) from public.trip_crew where trip_id=''99999999-9999-9999-9999-999999999906'' and role=''phu_xe'') <> 1 then
    raise exception ''Valid helper was not inserted'';
  end if;
  if (select count(*) from public.trip_crew where trip_id=''99999999-9999-9999-9999-999999999906'' and role=''lai_xe_10'') <> 1 then
    raise exception ''Valid multi-digit driver role was not inserted'';
  end if;
end';

select 'PASS: import-role guard regression checks' as result;
rollback;
