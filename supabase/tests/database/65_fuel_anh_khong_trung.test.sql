-- Kiểm thử phiếu đổ dầu từ ảnh: chỉ lưu 1 lần (cùng loại, xe, ngày, lít, đơn giá); nhập tay không bị chặn; cô lập nhà xe.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'), ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'ub@test.local');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'nha-xe-a'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'nha-xe-b'), '0900000003', 'Chủ B', 'owner') $$, 'Chủ B');

-- Nhà xe A: loại xe + xe
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ insert into public.vehicle_types (id, code, name, reg_seats) values ('00000000-0000-0000-0000-0000000000e1', 'G16', 'Ghế 16', 16) $$, 'Loại xe A');
select lives_ok($$ insert into public.vehicles (id, plate, vehicle_type_id) values ('00000000-0000-0000-0000-0000000000e2', '60F-000.02', '00000000-0000-0000-0000-0000000000e1') $$, 'Xe A');

select ok(public.save_fuel(null, '{"nguon":"anh","kind":"ngoai","entry_date":"2026-02-01","vehicle_id":"00000000-0000-0000-0000-0000000000e2","liters":76.92,"unit_price":24960,"supplier":"Cây xăng"}') is not null, 'Phiếu từ ảnh lần 1 được lưu');
select throws_ok($$ select public.save_fuel(null, '{"nguon":"anh","kind":"ngoai","entry_date":"2026-02-01","vehicle_id":"00000000-0000-0000-0000-0000000000e2","liters":76.92,"unit_price":24960}') $$, 'P0003', null, 'Phiếu từ ảnh trùng: không lưu thêm');
select throws_ok($$ select public.save_fuel(null, '{"nguon":"anh","kind":"ngoai","entry_date":"2026-02-01","vehicle_id":"00000000-0000-0000-0000-0000000000e2","liters":76.923,"unit_price":24960}') $$, 'P0003', null, 'Trùng sau làm tròn 2 số lẻ vẫn bị chặn');
select ok(public.save_fuel(null, '{"kind":"ngoai","entry_date":"2026-02-01","vehicle_id":"00000000-0000-0000-0000-0000000000e2","liters":76.92,"unit_price":24960}') is not null, 'Nhập tay cùng dữ liệu vẫn lưu được');
select ok(public.save_fuel(null, '{"nguon":"anh","kind":"ngoai","entry_date":"2026-02-02","vehicle_id":"00000000-0000-0000-0000-0000000000e2","liters":76.92,"unit_price":24960}') is not null, 'Khác ngày: phiếu từ ảnh vẫn lưu');
select is((select count(*)::int from public.fuel_entries where entry_date = '2026-02-01'), 2, 'Chỉ có 2 phiếu ngày 01/02 (1 ảnh + 1 nhập tay)');
select is((select count(*)::int from public.fuel_entries where entry_date = '2026-02-02'), 1, 'Phiếu ngày 02/02 đúng 1');

-- Nhà xe B: cùng dữ liệu không bị chặn bởi nhà xe A, và không thấy phiếu của A
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.fuel_entries), 0, 'Nhà xe B không thấy phiếu nhà xe A');
select lives_ok($$ insert into public.vehicle_types (id, code, name, reg_seats) values ('00000000-0000-0000-0000-0000000000f1', 'G16', 'Ghế 16', 16) $$, 'Loại xe B');
select lives_ok($$ insert into public.vehicles (id, plate, vehicle_type_id) values ('00000000-0000-0000-0000-0000000000f2', '60F-000.03', '00000000-0000-0000-0000-0000000000f1') $$, 'Xe B');
select ok(public.save_fuel(null, '{"nguon":"anh","kind":"ngoai","entry_date":"2026-02-01","vehicle_id":"00000000-0000-0000-0000-0000000000f2","liters":76.92,"unit_price":24960}') is not null, 'Nhà xe B lưu được phiếu cùng dữ liệu (không bị nhà xe A chặn)');
reset role;
