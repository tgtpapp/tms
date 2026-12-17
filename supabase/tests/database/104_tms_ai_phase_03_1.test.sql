-- =====================================================================
-- TMS AI – PHASE 03.1 behavior tests (pgTAP)
-- Lớp phân tích: chỉ đọc, phân biệt thực tế/ước tính/dự báo, không kết luận
-- khi thiếu dữ liệu, phân quyền, cách ly nhà xe.
-- =====================================================================
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p31@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'owner-a31@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'driver-a31@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'acct-a31@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'owner-b31@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo hệ thống');
select lives_ok($$ select public.create_tenant('p31-a', 'Nhà xe A 03.1') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('p31-b', 'Nhà xe B 03.1') $$, 'Tạo nhà xe B');
reset role;

select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'p31-a'), '0900003101', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b2', (select id from public.tenants where code = 'p31-a'), '0900003102', 'Lái A', 'driver') $$, 'Lái xe A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b3', (select id from public.tenants where code = 'p31-a'), '0900003103', 'Kế toán A', 'accountant') $$, 'Kế toán A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'p31-b'), '0900003104', 'Chủ B', 'owner') $$, 'Chủ B');

-- ------------------------------------------------------------------ 1. Cấu trúc & an toàn
select has_table('public', 'ai_intel_runs', 'Bảng lượt phân tích tồn tại');
select has_table('public', 'ai_intel_metrics', 'Bảng chỉ số tồn tại');
select has_table('public', 'ai_intel_factors', 'Bảng yếu tố ảnh hưởng tồn tại');
select is((select relrowsecurity from pg_class where oid = 'public.ai_intel_metrics'::regclass), true, 'RLS bật trên chỉ số');
select ok(not has_table_privilege('authenticated', 'public.ai_intel_metrics', 'INSERT')
      and not has_table_privilege('authenticated', 'public.ai_intel_runs', 'INSERT'),
  'Trình duyệt không tự chèn số liệu phân tích');
select ok(not has_table_privilege('anon', 'public.ai_intel_metrics', 'SELECT'), 'anon không đọc được chỉ số');
select ok(not has_function_privilege('anon', 'public.ai_intel_run(text,date,date,jsonb)', 'EXECUTE'),
  'anon không chạy được phân tích');
select is(
  (select count(*)::int from public.role_permissions
    where permission_code = 'ai.intel.export'
      and role_id in (select id from public.roles where code = 'accountant')),
  0::int, 'Kế toán KHÔNG được xuất báo cáo (chỉ xem)');

-- ------------------------------------------------------------------ 2. Không kết luận khi chưa có dữ liệu
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

select is(
  public.ai_intel_run('doanh_thu', current_date - 30, current_date)->>'quality',
  'khong_du_du_lieu',
  'Nhà xe chưa có chuyến ⇒ chất lượng dữ liệu là khong_du_du_lieu');
select ok(
  (public.ai_intel_run('tong_quan')->>'conclusion') like 'KHÔNG KẾT LUẬN%',
  'Chưa có dữ liệu ⇒ trả lời KHÔNG KẾT LUẬN rõ ràng');
select is(
  (select m.value from public.ai_intel_metrics m
    where m.metric = 'doanh_thu' order by m.id desc limit 1), null::numeric,
  'Doanh thu không có dữ liệu trả null, KHÔNG trả 0 giả');

-- ------------------------------------------------------------------ 3. Chỉ số từ dữ liệu THẬT
reset role;
set local role service_role;
insert into public.vehicle_types (tenant_id, code, name, reg_seats)
select id, 'T31', 'Xe 31 chỗ', 31 from public.tenants where code = 'p31-a';
insert into public.routes (tenant_id, code, name)
select id, 'SG-DN', 'Sài Gòn – Đồng Nai' from public.tenants where code = 'p31-a';
reset role;
select set_config('t31.routes', (select id::text from public.routes where code = 'SG-DN'), true);

set local role service_role;
insert into public.vehicles (tenant_id, plate, vehicle_type_id)
select t.id, '51B-31001', vt.id from public.tenants t
  join public.vehicle_types vt on vt.tenant_id = t.id and vt.code = 'T31'
 where t.code = 'p31-a';
insert into public.vehicle_km (tenant_id, vehicle_id, run_date, km)
select t.id, v.id, current_date - d, 300 from public.tenants t
  join public.vehicles v on v.tenant_id = t.id and v.plate = '51B-31001',
  generate_series(1, 20) d
 where t.code = 'p31-a';
insert into public.trips (tenant_id, route_id, direction, service_date, depart_at, arrive_at, status, vehicle_id)
select t.id, current_setting('t31.routes')::uuid, 'di', d::date,
       d::date + time '07:00', d::date + time '11:00', 'mo', v.id
  from public.tenants t
  join public.vehicles v on v.tenant_id = t.id and v.plate = '51B-31001',
  generate_series(current_date - 5, current_date - 1, interval '1 day') d
 where t.code = 'p31-a';
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select set_config('t31.zero_revenue',(public.ai_intel_run('doanh_thu',current_date-7,current_date)->>'run_id'),true);
select is((select coverage from public.ai_intel_runs where id=current_setting('t31.zero_revenue')::uuid),0::numeric,'Trips without paid seats have zero revenue coverage');
select is((select value from public.ai_intel_metrics where run_id=current_setting('t31.zero_revenue')::uuid and metric='doanh_thu'),null::numeric,'Zero coverage is not reported as real zero revenue');
select set_config('t31.zero_route',(public.ai_intel_run('hieu_qua_tuyen',current_date-7,current_date)->>'run_id'),true);
select is((select value from public.ai_intel_metrics where run_id=current_setting('t31.zero_route')::uuid and metric like 'tuyen_%'),null::numeric,'Route without paid seats has no average revenue');
select set_config('t31.zero_demand',(public.ai_intel_run('nhu_cau_van_chuyen',current_date-7,current_date)->>'run_id'),true);
select is((select coverage from public.ai_intel_runs where id=current_setting('t31.zero_demand')::uuid),0::numeric,'Demand coverage is zero when trips have no booked or paid seats');
select is((select value from public.ai_intel_metrics where run_id=current_setting('t31.zero_demand')::uuid and metric='nhu_cau_tong'),null::numeric,'No demand observations are not reported as zero passengers');
reset role;

-- Bán vé: 1 đơn + 1 ghế đã thu tiền cho 1 chuyến
select set_config('t31.trip', (select id::text from public.trips limit 1), true);
set local role service_role;
insert into public.bookings (tenant_id, code, channel)
select id, 'B310001', 'quay' from public.tenants where code = 'p31-a';
select set_config('t31.booking', (select id::text from public.bookings where code = 'B310001'), true);
insert into public.seat_inventory (tenant_id, booking_id, trip_id, seat_label,
       from_stop_id, to_stop_id, from_idx, to_idx, price, status, paid_at)
select id, current_setting('t31.booking')::uuid, current_setting('t31.trip')::uuid,
       'A01', gen_random_uuid(), gen_random_uuid(), 0, 1, 250000, 'da_tt', now()
  from public.tenants where code = 'p31-a';
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select set_config('t31.no_cost',(public.ai_intel_run('tong_quan',current_date-7,current_date)->>'run_id'),true);
select is((select value from public.ai_intel_metrics where run_id=current_setting('t31.no_cost')::uuid and metric='lai_gop'),null::numeric,'Gross profit is unknown when repair cost has no source data');
select is((select impact from public.ai_intel_factors where run_id=current_setting('t31.no_cost')::uuid and factor='chi_phi_tren_dau_xe'),null::numeric,'Cost per vehicle is unknown without repair items');
reset role;
set local role service_role;
insert into public.repair_orders (tenant_id,code,vehicle_id,repaired_on,kind)
select t.id,'PSX310001',v.id,current_date-2,'sua_chua' from public.tenants t join public.vehicles v on v.tenant_id=t.id and v.plate='51B-31001' where t.code='p31-a';
insert into public.repair_items (tenant_id,order_id,seq,content,qty,unit_price)
select r.tenant_id,r.id,1,'Thay phụ tùng',2,10000 from public.repair_orders r where r.code='PSX310001';
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

-- Mỗi lần gọi ai_intel_run tạo MỘT lượt mới ⇒ phải bám đúng run_id của lượt đó,
-- không đọc 'order by id desc limit 1' (mơ hồ, các lượt chồng nhau).
reset role;
select set_config('t31.r1', (public.ai_intel_run('doanh_thu', current_date - 7, current_date)->>'run_id'), true);
select set_config('t31.r2', (public.ai_intel_run('tong_quan', current_date - 7, current_date)->>'run_id'), true);
set local role authenticated;

select isnt(current_setting('t31.r1'), null, 'Kết quả kèm run_id');
select is(
  (public.ai_intel_get(current_setting('t31.r1')::uuid)->'scope'->>'tenant_id') is not null,
  true, 'Kết quả kèm phạm vi dữ liệu (tenant_id)');
select isnt(public.ai_intel_get(current_setting('t31.r1')::uuid)->>'as_of', null,
  'Kết quả kèm thời điểm tính');
select is(
  (select value from public.ai_intel_metrics
    where run_id = current_setting('t31.r1')::uuid and metric = 'doanh_thu'),
  250000::numeric, 'Doanh thu tính đúng từ vé đã thu tiền (THỰC TẾ)');
select is(
  (select quality from public.ai_intel_metrics
    where run_id = current_setting('t31.r1')::uuid and metric = 'doanh_thu'),
  'thuc_te', 'Doanh thu gắn nhãn thuc_te');
select is(
  (select quality from public.ai_intel_metrics
    where run_id = current_setting('t31.r2')::uuid and metric = 'lai_gop'),
  'uoc_tinh', 'Lãi gộp gắn nhãn uoc_tinh (không có chi phí nhiên liệu/lương)');
select is((select value from public.ai_intel_metrics where run_id=current_setting('t31.r2')::uuid and metric='lai_gop'),230000::numeric,'Gross profit subtracts actual repair cost from paid revenue');
select is((select value from public.ai_intel_metrics where run_id=current_setting('t31.r2')::uuid and metric='chi_phi_sua_chua'),20000::numeric,'Repair cost is quantity times unit price');
select ok((public.ai_intel_get(current_setting('t31.r1')::uuid)->>'conclusion') like 'KHÔNG KẾT LUẬN%','Reading a snapshot preserves the explicit no-conclusion message');
select is(
  (select quality from public.ai_intel_metrics
    where run_id = current_setting('t31.r2')::uuid and metric = 'xe_sap_toi_moc_bao_duong'),
  'du_bao', 'Chỉ số bảo dưỡng gắn nhãn du_bao');
select isnt(
  (select confidence from public.ai_intel_metrics
    where run_id = current_setting('t31.r2')::uuid and metric = 'xe_sap_toi_moc_bao_duong'),
  null, 'Dự báo có độ tin cậy đo được từ số ngày dữ liệu');
select is(
  (select basis->>'nguon' from public.ai_intel_metrics
    where run_id = current_setting('t31.r1')::uuid and metric = 'doanh_thu'),
  'seat_inventory.status=da_tt', 'Mỗi chỉ số ghi rõ bảng nguồn');

select cmp_ok(
  (select count(*)::int from public.ai_intel_factors
    where run_id = current_setting('t31.r2')::uuid), '>', 0,
  'Có yếu tố ảnh hưởng kèm số liệu');
select ok(
  exists (select 1 from public.ai_intel_factors
           where run_id = current_setting('t31.r2')::uuid and factor = 'chi_phi_tren_dau_xe'),
  'Yếu tố ảnh hưởng chi phí theo đầu xe được tính');

-- Hiệu quả tuyến
select lives_ok(
  format($$ select public.ai_intel_run('hieu_qua_tuyen', current_date - 7, current_date) $$),
  'Chạy được bộ chỉ số hiệu quả tuyến');
select cmp_ok(
  (select count(*)::int from public.ai_intel_metrics where metric like 'tuyen_%'), '>', 0,
  'Có chỉ số bình quân theo tuyến');

-- Nhu cầu vận chuyển
select lives_ok(
  $$ select public.ai_intel_run('nhu_cau_van_chuyen', current_date - 7, current_date) $$,
  'Chạy được bộ chỉ số nhu cầu vận chuyển');

-- ------------------------------------------------------------------ 4. Đọc lại & lịch sử
select set_config('t31.run', (select id::text from public.ai_intel_runs order by computed_at desc limit 1), true);
select is(
  public.ai_intel_get(current_setting('t31.run')::uuid)->>'run_id',
  current_setting('t31.run'), 'Đọc lại được lượt phân tích theo mã');
select cmp_ok(
  jsonb_array_length(public.ai_intel_get(current_setting('t31.run')::uuid)->'metrics'), '>', 0,
  'Lượt phân tích trả về danh sách chỉ số');
select cmp_ok(jsonb_array_length(public.ai_intel_history(5)), '>', 0,
  'Lịch sử lượt phân tích có dữ liệu');
select throws_ok($$ select public.ai_intel_history(0) $$, '22023', null,
  'Giới hạn lịch sử ngoài khoảng bị từ chối');
select throws_ok($$ select public.ai_intel_history(null) $$,'22023',null,'NULL history limit cannot disable pagination');
select throws_ok($$ select public.ai_intel_run(null) $$,'22023',null,'NULL metric set is rejected');
select throws_ok($$ select public.ai_intel_run('doanh_thu',null,current_date) $$,'22023',null,'NULL from date is rejected');
select throws_ok($$ select public.ai_intel_run('doanh_thu',current_date,null) $$,'22023',null,'NULL to date is rejected');
select throws_ok($$ select public.ai_intel_run('khong_ton_tai') $$, '22023', null,
  'Bộ chỉ số không hợp lệ bị từ chối');
select throws_ok(
  $$ select public.ai_intel_run('doanh_thu', current_date, current_date - 10) $$,
  '22023', null, 'Khoảng thời gian ngược bị từ chối');
select throws_ok(
  $$ select public.ai_intel_run('doanh_thu', date '2020-01-01', date '2026-01-01') $$,
  '22023', null, 'Khoảng thời gian quá 3 năm bị từ chối');

-- ------------------------------------------------------------------ 5. Bất biến
reset role;
select throws_ok(
  $$ update public.ai_intel_metrics set value = 0 $$, '42501', null,
  'Không sửa được số liệu phân tích đã tính');
select throws_ok(
  $$ delete from public.ai_intel_runs $$, '42501', null,
  'Không xoá được lượt phân tích');

-- ------------------------------------------------------------------ 6. Phân quyền
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select throws_ok(
  $$ select public.ai_intel_run('doanh_thu') $$, '42501', null,
  'Lái xe KHÔNG có ai.intel.view ⇒ bị từ chối');
select throws_ok(
  format($$ select public.ai_intel_get(%L::uuid) $$, current_setting('t31.run')),
  '42501', null, 'Lái xe KHÔNG đọc được lượt phân tích');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select lives_ok($$ select public.ai_intel_run('doanh_thu') $$,
  'Kế toán CÓ ai.intel.view ⇒ chạy được phân tích');
select is(
  public.ai_intel_get(current_setting('t31.run')::uuid)->>'quality' is not null, true,
  'Kế toán cùng nhà xe đọc được lượt phân tích');

-- ------------------------------------------------------------------ 7. Cách ly chéo nhà xe
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.ai_intel_runs), 0::int,
  'Chủ B KHÔNG thấy lượt phân tích của nhà xe A');
select is((select count(*)::int from public.ai_intel_metrics), 0::int,
  'Chủ B KHÔNG thấy chỉ số của nhà xe A');
select throws_ok(
  format($$ select public.ai_intel_get(%L::uuid) $$, current_setting('t31.run')),
  'P0002', null, 'Chủ B đọc lượt phân tích của A ⇒ P0002');

-- B chạy phân tích: chỉ thấy dữ liệu của B (rỗng) nên không kết luận
select is(
  public.ai_intel_run('doanh_thu', current_date - 7, current_date)->>'quality',
  'khong_du_du_lieu',
  'Nhà xe B không thấy doanh thu của A nên kết luận không đủ dữ liệu');

-- ------------------------------------------------------------------ 8. KHÔNG ghi vào dữ liệu nghiệp vụ nguồn
reset role;
select set_config('t31.si_truoc', (select count(*)::text from public.seat_inventory), true);
select set_config('t31.trips_truoc', (select count(*)::text from public.trips), true);
select set_config('t31.km_truoc', (select count(*)::text from public.vehicle_km), true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ select public.ai_intel_run('tong_quan', current_date - 30, current_date) $$,
  'Chạy bộ chỉ số tổng quan');
reset role;
select is((select count(*)::int from public.seat_inventory), current_setting('t31.si_truoc')::int,
  'Phân tích KHÔNG đụng seat_inventory');
select is((select count(*)::int from public.trips), current_setting('t31.trips_truoc')::int,
  'Phân tích KHÔNG đụng trips');
select is((select count(*)::int from public.vehicle_km), current_setting('t31.km_truoc')::int,
  'Phân tích KHÔNG đụng vehicle_km');

-- ------------------------------------------------------------------ 9. Phạm vi và xuất báo cáo có kiểm toán
select lives_ok($$ select public.ai_intel_export(current_setting('t31.run')::uuid) $$,
  'Chủ nhà xe có quyền xuất báo cáo');
select cmp_ok((select count(*)::int from public.audit_logs where action='ai_intel_export'), '>', 0,
  'Xuất phân tích ghi kiểm toán');
select throws_ok($$ select public.ai_intel_run('doanh_thu', current_date-1, current_date, '{"tenant_id":"00000000-0000-0000-0000-000000000099"}') $$,
  '22023', null, 'Không nhận tenant_id từ client để đổi phạm vi');
select throws_ok($$ select public.ai_intel_run('doanh_thu', current_date-1, current_date, '{"route_id":"invalid"}') $$,
  '22023', null, 'Mã tuyến sai định dạng bị từ chối');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select throws_ok($$ select public.ai_intel_export(current_setting('t31.run')::uuid) $$, '42501', null,
  'Kế toán có view nhưng không tự có quyền export');

-- Office-scoped users see only assigned resources and matching runs, never unassigned data.
reset role;
insert into public.branches (id,tenant_id,code,name) values
 ('00000000-0000-0000-0000-0000000003c1',(select id from public.tenants where code='p31-a'),'p31-branch-a','Chi nhánh A'),
 ('00000000-0000-0000-0000-0000000003c2',(select id from public.tenants where code='p31-a'),'p31-branch-b','Chi nhánh B');
insert into public.ticket_offices (id,tenant_id,branch_id,code,name) values
 ('00000000-0000-0000-0000-0000000003d1',(select id from public.tenants where code='p31-a'),'00000000-0000-0000-0000-0000000003c1','p31-office-a','Phòng vé A'),
 ('00000000-0000-0000-0000-0000000003d2',(select id from public.tenants where code='p31-a'),'00000000-0000-0000-0000-0000000003c2','p31-office-b','Phòng vé B');
insert into auth.users (id,email) values ('00000000-0000-0000-0000-0000000003e1','office-p31@test.local'),('00000000-0000-0000-0000-0000000003e2','branch-p31@test.local');
select public.svc_register_app_user('00000000-0000-0000-0000-0000000003e1', (select id from public.tenants where code='p31-a'), '0900003105', 'Phòng vé', 'driver');
select public.svc_register_app_user('00000000-0000-0000-0000-0000000003e2', (select id from public.tenants where code='p31-a'), '0900003106', 'Chi nhánh', 'driver');
insert into public.roles (tenant_id,code,name) select (select id from public.tenants where code='p31-a'),'p31_scoped','Phân tích phạm vi';
insert into public.role_permissions (tenant_id,role_id,permission_code) select (select id from public.tenants where code='p31-a'),r.id,'ai.intel.view' from public.roles r where r.tenant_id=(select id from public.tenants where code='p31-a') and r.code='p31_scoped';
insert into public.user_roles (tenant_id,user_id,role_id,scope_type,scope_id) select (select id from public.tenants where code='p31-a'),'00000000-0000-0000-0000-0000000003e1',r.id,'ticket_office','00000000-0000-0000-0000-0000000003d1' from public.roles r where r.tenant_id=(select id from public.tenants where code='p31-a') and r.code='p31_scoped';
insert into public.user_roles (tenant_id,user_id,role_id,scope_type,scope_id) select (select id from public.tenants where code='p31-a'),'00000000-0000-0000-0000-0000000003e2',r.id,'branch','00000000-0000-0000-0000-0000000003c1' from public.roles r where r.tenant_id=(select id from public.tenants where code='p31-a') and r.code='p31_scoped';
update public.routes set branch_id='00000000-0000-0000-0000-0000000003c1',office_id='00000000-0000-0000-0000-0000000003d1' where id=current_setting('t31.routes')::uuid;
update public.vehicles set branch_id='00000000-0000-0000-0000-0000000003c1',office_id='00000000-0000-0000-0000-0000000003d1' where id=(select id from public.vehicles where plate='51B-31001');
insert into public.ai_intel_route_offices(tenant_id,route_id,office_id) values((select id from public.tenants where code='p31-a'),current_setting('t31.routes')::uuid,'00000000-0000-0000-0000-0000000003d2');
insert into public.ai_intel_route_branches(tenant_id,route_id,branch_id) values((select id from public.tenants where code='p31-a'),current_setting('t31.routes')::uuid,'00000000-0000-0000-0000-0000000003c2');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003e1","role":"authenticated"}';
select is((public.ai_intel_scope_options()->>'tenant_wide')::boolean,false,'Office user is not tenant-wide');
select is(jsonb_array_length(public.ai_intel_scope_options()->'offices'),1,'Office user only sees assigned office');
select is(jsonb_array_length(public.ai_intel_scope_options()->'routes'),1,'Office user sees assigned route');
select is(jsonb_array_length(public.ai_intel_scope_options()->'vehicles'),1,'Office user sees assigned vehicle');
select is(jsonb_array_length((select x->'branch_ids' from jsonb_array_elements(public.ai_intel_scope_options()->'routes') x limit 1)),0,'Office user cannot see sibling branch mapping IDs');
select is(jsonb_array_length((select x->'office_ids' from jsonb_array_elements(public.ai_intel_scope_options()->'routes') x limit 1)),0,'Office user cannot see sibling office mapping IDs');
select is((select x->>'branch_id' from jsonb_array_elements(public.ai_intel_scope_options()->'vehicles') x limit 1),null::text,'Office user does not see an unassigned branch scope on vehicle');
select set_config('p31.office_run',(public.ai_intel_run('doanh_thu',current_date-2,current_date,jsonb_build_object('office_id','00000000-0000-0000-0000-0000000003d1'))->>'run_id'),true);
select is((public.ai_intel_get(current_setting('p31.office_run')::uuid)->'scope'->>'office_id'),'00000000-0000-0000-0000-0000000003d1','Office run stores office scope');
select throws_ok($$ select public.ai_intel_run('doanh_thu',current_date-2,current_date,jsonb_build_object('office_id','00000000-0000-0000-0000-0000000003d2')) $$,'42501',null,'Office user cannot explicitly access another office');
select throws_ok(format($$ select public.ai_intel_get(%L::uuid) $$, current_setting('t31.run')),'P0002',null,'Office user cannot read tenant-wide historic run');
select throws_ok($$ select public.ai_intel_export(current_setting('p31.office_run')::uuid) $$,'42501',null,'Office view does not imply export permission');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003e2","role":"authenticated"}';
select is(jsonb_array_length(public.ai_intel_scope_options()->'branches'),1,'Branch user only sees assigned branch');
select is(jsonb_array_length(public.ai_intel_scope_options()->'offices'),1,'Branch user sees only its offices');
select is(jsonb_array_length(public.ai_intel_scope_options()->'routes'),1,'Branch user sees assigned route');
select is(jsonb_array_length((select x->'branch_ids' from jsonb_array_elements(public.ai_intel_scope_options()->'routes') x limit 1)),0,'Branch user cannot see sibling branch mapping IDs');
select is(jsonb_array_length((select x->'office_ids' from jsonb_array_elements(public.ai_intel_scope_options()->'routes') x limit 1)),0,'Branch user cannot see sibling office mapping IDs');
select lives_ok(format($$ select public.ai_intel_get(%L::uuid) $$,current_setting('p31.office_run')),'Branch user can read office run inside assigned branch');
reset role;
update public.routes set branch_id='00000000-0000-0000-0000-0000000003c2',office_id='00000000-0000-0000-0000-0000000003d2' where id=current_setting('t31.routes')::uuid;
insert into public.ai_intel_route_offices(tenant_id,route_id,office_id) values((select id from public.tenants where code='p31-a'),current_setting('t31.routes')::uuid,'00000000-0000-0000-0000-0000000003d1');
insert into public.ai_intel_route_branches(tenant_id,route_id,branch_id) values((select id from public.tenants where code='p31-a'),current_setting('t31.routes')::uuid,'00000000-0000-0000-0000-0000000003c1');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003e1","role":"authenticated"}';
select is((select x->>'office_id' from jsonb_array_elements(public.ai_intel_scope_options()->'routes') x limit 1),null::text,'Office user cannot see sibling primary office on mapped route');
select is((select x->'office_ids'->>0 from jsonb_array_elements(public.ai_intel_scope_options()->'routes') x limit 1),'00000000-0000-0000-0000-0000000003d1','Office user sees only their own explicit route mapping');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003e2","role":"authenticated"}';
select is((select x->>'branch_id' from jsonb_array_elements(public.ai_intel_scope_options()->'routes') x limit 1),null::text,'Branch user cannot see sibling primary branch on mapped route');
select is((select x->'branch_ids'->>0 from jsonb_array_elements(public.ai_intel_scope_options()->'routes') x limit 1),'00000000-0000-0000-0000-0000000003c1','Branch user sees only their own explicit route mapping');
reset role;
update public.routes set branch_id='00000000-0000-0000-0000-0000000003c1',office_id='00000000-0000-0000-0000-0000000003d1' where id=current_setting('t31.routes')::uuid;
delete from public.ai_intel_route_offices where route_id=current_setting('t31.routes')::uuid and office_id='00000000-0000-0000-0000-0000000003d1';
delete from public.ai_intel_route_branches where route_id=current_setting('t31.routes')::uuid and branch_id='00000000-0000-0000-0000-0000000003c1';
reset role;
update public.routes set branch_id=null,office_id=null where id=current_setting('t31.routes')::uuid;
insert into public.ai_intel_route_offices(tenant_id,route_id,office_id) values((select id from public.tenants where code='p31-a'),current_setting('t31.routes')::uuid,'00000000-0000-0000-0000-0000000003d1') on conflict do nothing;
update public.vehicles set branch_id=null,office_id=null where id=(select id from public.vehicles where plate='51B-31001');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003e1","role":"authenticated"}';
select is(jsonb_array_length(public.ai_intel_scope_options()->'vehicles'),0,'Office user cannot see unassigned vehicle');
select is(jsonb_array_length(public.ai_intel_scope_options()->'routes'),1,'Mapped route remains visible after primary scope is removed');
reset role;
update public.routes set branch_id=null,office_id=null where id=current_setting('t31.routes')::uuid;
delete from public.ai_intel_route_branches where route_id=current_setting('t31.routes')::uuid;
delete from public.ai_intel_route_offices where route_id=current_setting('t31.routes')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000003e1","role":"authenticated"}';
select is(jsonb_array_length(public.ai_intel_scope_options()->'routes'),0,'Office user cannot see unmapped unassigned route');

-- Forecast uses the business maintenance cycle and all recorded km for vehicles without maintenance.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select set_config('t31.forecast',(public.ai_intel_run('du_bao_bao_duong',current_date-7,current_date)->>'run_id'),true);
select is((select basis->>'moc_km' from public.ai_intel_metrics where run_id=current_setting('t31.forecast')::uuid and metric='xe_sap_toi_moc_bao_duong'),'10000','Forecast defaults to the business maintenance cycle');
select is((select value from public.ai_intel_metrics where run_id=current_setting('t31.forecast')::uuid and metric='xe_sap_toi_moc_bao_duong'),1::numeric,'Vehicle without maintenance uses recorded km to forecast within 30 days');
reset role;
insert into public.vehicle_km(tenant_id,vehicle_id,run_date,km) select t.id,v.id,current_date+1,4000 from public.tenants t join public.vehicles v on v.tenant_id=t.id and v.plate='51B-31001' where t.code='p31-a';
select is((select can_bao_duong_km from app.ai_intel_du_bao_bao_duong((select id from public.tenants where code='p31-a'),90) where plate='51B-31001'),4000::numeric,'Future km is excluded from the maintenance baseline');
select is((select km_binh_quan_ngay from app.ai_intel_du_bao_bao_duong((select id from public.tenants where code='p31-a'),90) where plate='51B-31001'),300::numeric,'Future km is excluded from the forecast average');
insert into public.tenant_settings(tenant_id,key,value) values((select id from public.tenants where code='p31-a'),'bao_duong.chu_ky_km','5000'::jsonb) on conflict(tenant_id,key) do update set value=excluded.value;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select set_config('t31.config_forecast',(public.ai_intel_run('du_bao_bao_duong',current_date-7,current_date)->>'run_id'),true);
select is((select basis->>'moc_km' from public.ai_intel_metrics where run_id=current_setting('t31.config_forecast')::uuid and metric='xe_sap_toi_moc_bao_duong'),'5000','Forecast records the configured maintenance cycle');
select * from finish();
rollback;
