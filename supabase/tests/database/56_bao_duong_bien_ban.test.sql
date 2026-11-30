-- Kiểm thử bộ hồ sơ bảo dưỡng 2026: kiểm tra trước chuyến (BM-01), trường biên bản / bảo hành / giao việc
-- trên phiếu sửa chữa (BM-02 … BM-06), giấy tờ bình chữa cháy và búa thoát hiểm (PL-02), cô lập nhà xe.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'lx@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'ub@test.local'),
  ('00000000-0000-0000-0000-0000000000d1', 'dd@test.local');

create schema t;
create table t.ids (k text primary key, v uuid not null);
grant usage on schema t to authenticated;
grant select on t.ids to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;
insert into t.ids select 'A', id from public.tenants where code = 'nha-xe-a';
insert into t.ids select 'B', id from public.tenants where code = 'nha-xe-b';
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select v from t.ids where k = 'A'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b2', (select v from t.ids where k = 'A'), '0900000002', 'Lái A', 'driver') $$, 'Lái xe A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000d1', (select v from t.ids where k = 'A'), '0900000004', 'Điều hành A', 'dispatcher') $$, 'Điều hành A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select v from t.ids where k = 'B'), '0900000003', 'Chủ B', 'owner') $$, 'Chủ B');

-- Danh mục giấy tờ mới
select is((select count(*)::int from public.document_types where code in ('binh_chua_chay', 'bua_thoat_hiem')), 2, 'Có loại giấy bình chữa cháy và búa thoát hiểm');
select is((select has_expiry from public.document_types where code = 'bua_thoat_hiem'), false, 'Búa thoát hiểm không có hạn');

-- Chủ A: xe + phiếu sửa chữa + BM-01
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ insert into public.vehicle_types (code, name, reg_seats) values ('G29', 'Ghế ngồi 29 chỗ', 29) $$, 'Chủ A tạo loại xe');
select lives_ok($$ insert into public.vehicles (id, plate, vehicle_type_id) values ('11111111-1111-1111-1111-111111111111', '51B-123.45', (select id from public.vehicle_types where code = 'G29')) $$, 'Chủ A thêm xe');

select lives_ok($$ select public.save_repair(null, jsonb_build_object('vehicle_id', '11111111-1111-1111-1111-111111111111', 'repaired_on', '2026-11-20', 'kind', 'bao_duong'),
  '[{"content":"Thay nhớt","qty":1,"unit_price":100000,"unit":"lít","assignee":"Thợ A","done_on":"2026-11-20","old_part":"Nhớt cũ đã thu hồi","result":"Đạt"}]'::jsonb) $$, 'Lưu phiếu bảo dưỡng có giao việc');
select is((select assignee from public.repair_items limit 1), 'Thợ A', 'Lưu người thực hiện hạng mục');
select is((select old_part from public.repair_items limit 1), 'Nhớt cũ đã thu hồi', 'Lưu tình trạng phụ tùng cũ');
select is((select result from public.repair_items limit 1), 'Đạt', 'Lưu kết quả hạng mục');

-- BM-06: bàn giao + bảo hành, BM-02 / BM-05 lưu bằng cập nhật phiếu (quyền repair.edit)
select lives_ok($$ update public.repair_orders set handover_on = '2026-11-21', warranty_months = 2, warranty_km = 1500,
  pre_check = '{"reasons":["km"],"items":[{"no":1,"state":"dat"}],"conclusion":"bao_duong"}'::jsonb,
  acceptance = '{"conclusion":"dat","items":[{"no":1,"state":"dat"}]}'::jsonb $$, 'Cập nhật biên bản, bảo hành của phiếu');
select is((select warranty_months from public.repair_orders), 2, 'Lưu bảo hành theo tháng');
select is((select warranty_km from public.repair_orders), 1500, 'Lưu bảo hành theo km');
select throws_ok($$ update public.repair_orders set pre_check = '[]'::jsonb $$, '23514', null, 'Biên bản phải là đối tượng JSON');
select throws_ok($$ update public.repair_orders set warranty_months = 500 $$, '23514', null, 'Bảo hành không quá 120 tháng');

-- Lưu lại phiếu (sửa hạng mục) không làm mất biên bản và bảo hành
select lives_ok($$ select public.save_repair((select id from public.repair_orders), jsonb_build_object('vehicle_id', '11111111-1111-1111-1111-111111111111', 'repaired_on', '2026-11-20', 'kind', 'bao_duong'),
  '[{"content":"Thay nhớt","qty":1,"unit_price":120000,"assignee":"Thợ B"}]'::jsonb) $$, 'Sửa lại phiếu');
select is((select warranty_months from public.repair_orders), 2, 'Sửa phiếu không mất bảo hành');
select is((select pre_check ->> 'conclusion' from public.repair_orders), 'bao_duong', 'Sửa phiếu không mất BM-02');

-- BM-01: kiểm tra trước chuyến
select lives_ok($$ insert into public.vehicle_daily_checks (vehicle_id, check_on, route, odo_km, items, conclusion)
  values ('11111111-1111-1111-1111-111111111111', '2026-11-30', 'Dĩ An – Đà Lạt', 120500,
  '[{"no":1,"state":"dat"},{"no":2,"state":"khong_dat","note":"Lốp trước phải mòn"}]'::jsonb, 'khong_du_dieu_kien') $$, 'Lưu phiếu BM-01');
select throws_ok($$ insert into public.vehicle_daily_checks (vehicle_id, check_on, items) values ('11111111-1111-1111-1111-111111111111', '2026-11-30', '{}'::jsonb) $$,
  '23514', null, 'Hạng mục BM-01 phải là danh sách');
select throws_ok($$ insert into public.vehicle_daily_checks (vehicle_id, check_on, conclusion) values ('11111111-1111-1111-1111-111111111111', '2026-11-30', 'tot') $$,
  '23514', null, 'Kết luận BM-01 chỉ nhận giá trị đã định');
select is((select count(*)::int from public.vehicle_daily_checks), 1, 'Chủ A thấy phiếu BM-01 của mình');

-- Văn bản HS-01 (QĐ) và HS-02 (KH): lập được, đúng mã, số không trùng
select lives_ok($$ select public.save_official_doc(null, 'ke_hoach_bd', '2026-12-01', 'Kế hoạch bảo dưỡng, sửa chữa phương tiện năm 2027', null, '{"nam":"2027","noi_dung":"I. MỤC ĐÍCH"}'::jsonb, null) $$, 'Chủ A lập kế hoạch HS-02');
select lives_ok($$ select public.save_official_doc(null, 'qd_bd_nam', '2026-12-01', 'Về việc ban hành kế hoạch bảo dưỡng năm 2027', null, '{"nam":"2027","dieu":"Điều 2. Thi hành"}'::jsonb, null) $$, 'Chủ A lập quyết định HS-01');
select is((select code from public.official_docs where template = 'ke_hoach_bd'), 'KH', 'HS-02 mang mã KH');
select is((select code from public.official_docs where template = 'qd_bd_nam'), 'QD', 'HS-01 mang mã QD');

-- Điều hành (có quyền sửa / thêm điều hành xe) ghi và xem được BM-01 của nhà xe mình
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok($$ insert into public.vehicle_daily_checks (vehicle_id, check_on, conclusion) values ('11111111-1111-1111-1111-111111111111', '2026-12-01', 'du_dieu_kien') $$, 'Điều hành ghi được BM-01');
select is((select count(*)::int from public.vehicle_daily_checks), 2, 'Điều hành xem được BM-01 của nhà xe mình');

-- Lái xe không ghi được BM-01 và phiếu sửa chữa
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select throws_ok($$ insert into public.vehicle_daily_checks (vehicle_id, check_on) values ('11111111-1111-1111-1111-111111111111', '2026-11-30') $$,
  '42501', null, 'Lái xe không ghi được BM-01');
select is((select count(*)::int from public.vehicle_daily_checks), 0, 'Lái xe không xem được BM-01');

-- Chủ B: không thấy dữ liệu nhà xe A, không ghi được vào xe nhà xe A
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.vehicle_daily_checks), 0, 'Nhà xe B không thấy BM-01 của nhà xe A');
select is((select count(*)::int from public.repair_orders), 0, 'Nhà xe B không thấy phiếu sửa chữa của nhà xe A');
select throws_ok($$ insert into public.vehicle_daily_checks (vehicle_id, check_on) values ('11111111-1111-1111-1111-111111111111', '2026-11-30') $$,
  '23503', null, 'Nhà xe B không ghi BM-01 cho xe nhà xe A');
select lives_ok($$ update public.repair_orders set warranty_months = 9 $$, 'Nhà xe B cập nhật (không có dòng nào của nhà xe A)');
select is((select count(*)::int from public.official_docs where template in ('ke_hoach_bd', 'qd_bd_nam')), 0, 'Nhà xe B không thấy HS-01, HS-02 của nhà xe A');

reset role;
select is((select warranty_months from public.repair_orders), 2, 'Bảo hành của nhà xe A không bị đổi bởi nhà xe B');

select * from finish();
rollback;
