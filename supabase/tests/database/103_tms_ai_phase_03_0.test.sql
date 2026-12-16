-- =====================================================================
-- TMS AI – PHASE 03.0 behavior tests (pgTAP)
-- Giám sát tự động: quy tắc có ngưỡng, cảnh báo từ dữ liệu THẬT, chống trùng,
-- dừng khẩn cấp, phân quyền, cách ly nhà xe, không ghi dữ liệu nghiệp vụ.
-- =====================================================================
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p30@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'owner-a30@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'viewer-a30@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'admin-a30@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'owner-b30@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo hệ thống');
select lives_ok($$ select public.create_tenant('p30-a', 'Nhà xe A 03.0') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('p30-b', 'Nhà xe B 03.0') $$, 'Tạo nhà xe B');
reset role;

select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'p30-a'), '0900003001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'p30-b'), '0900003002', 'Chủ B', 'owner') $$, 'Chủ B');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b2', (select id from public.tenants where code = 'p30-a'), '0900003003', 'Xem A', 'driver') $$, 'Nhân viên xem A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b3', (select id from public.tenants where code = 'p30-a'), '0900003004', 'Quản lý A', 'admin') $$, 'Quản lý A');

-- ------------------------------------------------------------------ Dữ liệu nghiệp vụ THẬT để giám sát có cái phát hiện
set local role service_role;
insert into public.vehicle_types (tenant_id, code, name, reg_seats, reg_berths)
select id, 'T30', 'Xe 30 chỗ kiểm thử', 30, 0 from public.tenants where code = 'p30-a';
insert into public.vehicles (tenant_id, plate, vehicle_type_id)
select t.id, '51B-30001', vt.id from public.tenants t
  join public.vehicle_types vt on vt.tenant_id = t.id and vt.code = 'T30'
 where t.code = 'p30-a';
insert into public.vehicles (tenant_id, plate, vehicle_type_id)
select t.id, '51B-30002', vt.id from public.tenants t
  join public.vehicle_types vt on vt.tenant_id = t.id and vt.code = 'T30'
 where t.code = 'p30-a';
insert into public.vehicles (tenant_id, plate, vehicle_type_id)
select t.id, '51B-30003', vt.id from public.tenants t
  join public.vehicle_types vt on vt.tenant_id = t.id and vt.code = 'T30'
 where t.code = 'p30-a';

-- Lần bảo dưỡng gần nhất của xe 1: cách đây 10 ngày ⇒ km sau mốc này là km_since
insert into public.repair_orders (tenant_id, code, vehicle_id, repaired_on, odo_km, kind, workshop)
select t.id, 'PSX310001', v.id, current_date - 10, 100000, 'bao_duong', 'Gara kiểm thử'
  from public.tenants t join public.vehicles v on v.tenant_id = t.id and v.plate = '51B-30001'
 where t.code = 'p30-a';

-- Xe 1 chạy nhiều km (để cảnh báo bảo dưỡng), xe 2 không chạy (để cảnh báo không chạy)
insert into public.vehicle_km (tenant_id, vehicle_id, run_date, km)
select t.id, v.id, current_date - 1, 900
  from public.tenants t join public.vehicles v on v.tenant_id = t.id and v.plate = '51B-30001'
 where t.code = 'p30-a';
insert into public.vehicle_km (tenant_id, vehicle_id, run_date, km)
select t.id, v.id, current_date, 900
  from public.tenants t join public.vehicles v on v.tenant_id = t.id and v.plate = '51B-30001'
 where t.code = 'p30-a';
-- Xe 3 chưa từng bảo dưỡng nhưng đã chạy vượt ngưỡng ⇒ vẫn phải được phát hiện
insert into public.vehicle_km (tenant_id, vehicle_id, run_date, km)
select t.id, v.id, current_date, 1200
  from public.tenants t join public.vehicles v on v.tenant_id = t.id and v.plate = '51B-30003'
 where t.code = 'p30-a';
reset role;

-- ------------------------------------------------------------------ 1. Cấu trúc & mặc định từ chối
select has_table('public', 'ai_ops_rules', 'Bảng quy tắc giám sát tồn tại');
select has_table('public', 'ai_ops_alerts', 'Bảng cảnh báo tồn tại');
select has_table('public', 'ai_ops_settings', 'Bảng cấu hình giám sát tồn tại');
select has_table('public', 'ai_ops_runs', 'Bảng lịch sử chạy tồn tại');
select ok(
  exists (select 1 from pg_constraint
           where conrelid = 'public.ai_ops_runs'::regclass
             and confrelid = 'public.tenants'::regclass and contype = 'f'),
  'Lịch sử chạy có FK tới tenants; xóa tenant bị chặn để bảo toàn nhật ký bất biến');
select is((select relrowsecurity from pg_class where oid = 'public.ai_ops_alerts'::regclass), true, 'RLS bật trên cảnh báo');
select ok(not has_table_privilege('authenticated', 'public.ai_ops_rules', 'INSERT')
      and not has_table_privilege('authenticated', 'public.ai_ops_alerts', 'INSERT')
      and not has_table_privilege('authenticated', 'public.ai_ops_alerts', 'UPDATE'),
  'Trình duyệt không ghi trực tiếp được quy tắc / cảnh báo');
select ok(not has_table_privilege('anon', 'public.ai_ops_alerts', 'SELECT'),
  'anon không đọc được cảnh báo');
select ok(not has_function_privilege('anon', 'public.ai_ops_run(uuid,boolean)', 'EXECUTE'),
  'anon không chạy được giám sát');
select is(
  (select array(select rp.permission_code from public.role_permissions rp
                 join public.roles r on r.tenant_id = rp.tenant_id and r.id = rp.role_id
                where rp.permission_code like 'ai.ops.%' and r.code not in ('owner','admin'))),
  '{}'::text[], 'Ba mã quyền ai.ops.* chỉ cấp cho owner/admin');

-- ------------------------------------------------------------------ 2. Quản lý quy tắc
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

select lives_ok(
  $$ select public.ai_ops_rule_upsert('bao_duong_xe', 'Bảo dưỡng quá hạn km',
       'bao_duong_qua_han', 'nghiem_trong', 1000, 24, true) $$,
  'Chủ A tạo được quy tắc bảo dưỡng');
select is((select enabled from public.ai_ops_rules where code = 'bao_duong_xe'), true,
  'Quy tắc được bật');
select is((select auto_action from public.ai_ops_rules where code = 'bao_duong_xe'), false,
  'Tự động thực hiện MẶC ĐỊNH TẮT');

select lives_ok(
  $$ select public.ai_ops_rule_upsert('bao_duong_10k', 'Bảo dưỡng chu kỳ 10.000 km',
       'bao_duong_qua_han', 'canh_bao', 10000, 24, false) $$,
  'Bộ phát hiện bảo dưỡng chấp nhận ngưỡng km lớn hơn 3.650');
select is((select threshold from public.ai_ops_rules where code = 'bao_duong_10k'), 10000,
  'Ngưỡng bảo dưỡng 10.000 km được lưu chính xác');

select throws_ok(
  $$ select public.ai_ops_rule_upsert('sai_detector', 'Quy tắc sai', 'khong_ton_tai') $$,
  '22023', null, 'Bộ phát hiện không hợp lệ bị từ chối');
select throws_ok(
  $$ select public.ai_ops_rule_upsert('sai_nguong', 'Quy tắc sai ngưỡng', 'xe_khong_chay', 'thap', 99999) $$,
  '22023', null, 'Ngưỡng ngoài khoảng bị từ chối');
select throws_ok(
  $$ select public.ai_ops_rule_upsert('sai_muc', 'Quy tắc sai mức', 'xe_khong_chay', 'khong_hop_le') $$,
  '22023', null, 'Mức nghiêm trọng không hợp lệ bị từ chối');
select throws_ok(
  $$ select public.ai_ops_rule_upsert('Sai Mã', 'Quy tắc sai mã', 'xe_khong_chay') $$,
  '22023', null, 'Mã quy tắc sai định dạng bị từ chối');

-- ------------------------------------------------------------------ 3. Chạy giám sát trên dữ liệu thật
select lives_ok(
  $$ select public.ai_ops_run(null, true) $$, 'Chạy thử (dry-run) không lỗi');
-- Dry-run phải báo ĐÚNG số cảnh báo SẼ tạo nhưng KHÔNG ghi gì vào bảng
reset role;
select set_config('t30.alerts_goc', (select count(*)::text from public.ai_ops_alerts), true);
set local role authenticated;
select is(
  (public.ai_ops_run(null, true)->>'created')::int, 2,
  'Dry-run báo trước số cảnh báo sẽ tạo');
reset role;
select is(
  (select count(*)::int from public.ai_ops_alerts), current_setting('t30.alerts_goc')::int,
  'Dry-run KHÔNG ghi cảnh báo nào xuống bảng');

select lives_ok($$ select public.ai_ops_run() $$, 'Chủ A chạy giám sát thật');
select cmp_ok((select count(*)::int from public.ai_ops_alerts), '>', 0,
  'Giám sát tạo được cảnh báo từ dữ liệu thật (xe chạy quá ngưỡng km)');
select is(
  (select subject_kind from public.ai_ops_alerts limit 1), 'vehicle',
  'Cảnh báo trỏ đúng đối tượng là xe');
select isnt(
  (select evidence->>'km_since' from public.ai_ops_alerts limit 1), null,
  'Cảnh báo có căn cứ số liệu thật (km_since)');
select ok(
  exists (select 1 from public.ai_ops_alerts a
           join public.vehicles v on v.tenant_id = a.tenant_id and v.id = a.subject_id
          where a.subject_kind = 'vehicle' and v.plate = '51B-30003'
            and a.evidence->>'last_on' is null
            and (a.evidence->>'km_since')::numeric >= 1000),
  'Xe chưa từng bảo dưỡng nhưng chạy vượt ngưỡng vẫn được cảnh báo');
select isnt(
  (select suggestion from public.ai_ops_alerts limit 1), null,
  'Cảnh báo có đề xuất xử lý');
select is(
  (select severity from public.ai_ops_alerts limit 1), 'nghiem_trong',
  'Mức nghiêm trọng lấy theo cấu hình quy tắc');

select cmp_ok((select count(*)::int from public.ai_ops_runs where status = 'xong'), '>', 0,
  'Lịch sử chạy ghi lại lần chạy thành công');
-- now() cố định trong transaction ⇒ mọi lượt chạy có started_at GIỐNG NHAU, nên
-- 'order by started_at desc' không xác định được lượt mới nhất. Dùng max() thay vì phụ thuộc thứ tự.
select cmp_ok((select max(rules_checked) from public.ai_ops_runs), '>', 0,
  'Lịch sử chạy ghi số quy tắc đã kiểm');
select is((select count(*)::int from public.ai_ops_runs where status = 'dang_chay'), 0::int,
  'Nhật ký chỉ chứa kết quả cuối cùng, không có bản ghi dang_chay cần UPDATE');

-- ------------------------------------------------------------------ 4. Chống trùng
reset role;
select set_config('t30.alerts_truoc', (select count(*)::text from public.ai_ops_alerts), true);
set local role authenticated;
select lives_ok($$ select public.ai_ops_run() $$, 'Chạy giám sát lần hai');
select is(
  (select count(*)::int from public.ai_ops_alerts),
  current_setting('t30.alerts_truoc')::int,
  'Chạy lần hai KHÔNG tạo cảnh báo trùng (còn trong thời gian chống lặp)');
-- Lấy kết quả CÙNG một lần chạy cho cả hai kiểm tra (tránh mỗi lần gọi tạo một lượt mới)
reset role;
select set_config('t30.run3', (public.ai_ops_run()->>'suppressed'), true);
set local role authenticated;
-- Số cảnh báo bị bỏ qua = số cảnh báo đang còn hiệu lực (chưa xử lý, còn trong
-- cooldown). Đếm từ dữ liệu thật thay vì tin vào hằng số 1: số này phụ thuộc dữ liệu
-- mẫu của bài kiểm thử, nên viết cứng 1 là bài test tự mâu thuẫn khi dữ liệu đổi.
reset role;
select set_config('t30.cho_bo_qua',
  (select count(*)::text from public.ai_ops_alerts
    where status in ('moi', 'dang_xu_ly')
      and created_at > now() - make_interval(hours => 24)), true);
set local role authenticated;
select is(current_setting('t30.run3')::int, current_setting('t30.cho_bo_qua')::int,
  'Lần chạy thứ ba bỏ qua đúng số cảnh báo đang trong thời gian chống lặp');
-- Và lịch sử chạy phải ghi LẠI đúng con số đó. now() cố định trong transaction ⇒
-- started_at của mọi lượt GIỐNG NHAU, nên KHÔNG được dựa vào order by thời gian;
-- lượt chạy thứ ba là lượt duy nhất không tạo cảnh báo mới.
-- Lượt thứ hai VÀ lượt thứ ba đều không tạo cảnh báo mới, nên có thể có nhiều lượt
-- thoả điều kiện; kiểm tra sự tồn tại của bản ghi ghi đúng con số, không đếm số lượt.
select ok(
  exists (select 1 from public.ai_ops_runs
           where status = 'xong' and alerts_created = 0
             and alerts_suppressed = current_setting('t30.cho_bo_qua')::int),
  'Lịch sử chạy ghi nhận số cảnh báo bị bỏ qua vì chống lặp');

-- ------------------------------------------------------------------ 5. Dừng khẩn cấp
select throws_ok(
  $$ select public.ai_ops_emergency_stop(true) $$,
  '22023', null, 'Bật dừng khẩn cấp không có lý do bị từ chối');
select lives_ok(
  $$ select public.ai_ops_emergency_stop(true, 'Sự cố dữ liệu, tạm dừng giám sát') $$,
  'Chủ A bật được dừng khẩn cấp');
select is((public.ai_ops_settings_get()->>'emergency_stop')::boolean, true,
  'Cấu hình ghi nhận đang dừng khẩn cấp');
select is(
  public.ai_ops_run()->>'status', 'dung_khan_cap',
  'Đang dừng khẩn cấp thì chạy giám sát bị chặn ngay');
select is(
  (select count(*)::int from public.ai_ops_runs where status = 'dung_khan_cap'), 1::int,
  'Lịch sử ghi lại lần chạy bị chặn bởi dừng khẩn cấp');

select lives_ok($$ select public.ai_ops_emergency_stop(false) $$, 'Chủ A tắt được dừng khẩn cấp');
select is((public.ai_ops_settings_get()->>'emergency_stop')::boolean, false,
  'Cấu hình ghi nhận đã tắt dừng khẩn cấp');

-- ------------------------------------------------------------------ 6. Phân quyền
reset role;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select throws_ok(
  $$ select public.ai_ops_rule_upsert('truyen_thong', 'Quy tắc lậu', 'xe_khong_chay') $$,
  '42501', null, 'Người chỉ có ai.use KHÔNG tạo được quy tắc');
select throws_ok($$ select public.ai_ops_run() $$, '42501', null,
  'Người chỉ có ai.use KHÔNG chạy được giám sát');
select throws_ok(
  $$ select public.ai_ops_emergency_stop(true, 'Thử trái quyền') $$,
  '42501', null, 'Người chỉ có ai.use KHÔNG bật được dừng khẩn cấp');

-- ------------------------------------------------------------------ 7. Tự động thực hiện cần quyền riêng + không đụng dữ liệu nghiệp vụ
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
reset role;
select set_config('t30.km_truoc', (select count(*)::text from public.vehicle_km), true);
select set_config('t30.veh_truoc', (select count(*)::text from public.vehicles), true);
set local role authenticated;

select lives_ok(
  $$ select public.ai_ops_rule_set_auto((select id from public.ai_ops_rules where code = 'bao_duong_xe'), true) $$,
  'Chủ A bật được tự động thực hiện cho quy tắc');
select is((select auto_action from public.ai_ops_rules where code = 'bao_duong_xe'), true,
  'Quy tắc đã bật tự động');

-- Tạo agent chỉ có quyền đọc hồ sơ xe để kiểm chứng đúng capability được giao.
select set_config('t30.agent_id',
  (public.ai_agent_create('ops_vehicle_ai', 'AI quản lý xe kiểm thử', 'quan_ly_phuong_tien', array['vehicle.read']) ->> 'id'), true);
select lives_ok(
  format('select public.ai_agent_set_status(%L::uuid, ''hoat_dong'')', current_setting('t30.agent_id')),
  'Kích hoạt agent đọc hồ sơ xe');

-- Đưa cảnh báo cũ ra ngoài cooldown để lượt chạy tiếp theo sinh cảnh báo mới và nhiệm vụ.
reset role;
set local role service_role;
update public.ai_ops_alerts
   set status = 'da_xu_ly', created_at = now() - interval '25 hours'
 where tenant_id = (select id from public.tenants where code = 'p30-a')
   and rule_id = (select id from public.ai_ops_rules where code = 'bao_duong_xe')
   and status in ('moi', 'dang_xu_ly');
reset role;
select set_config('t30.km_truoc2', (select count(*)::text from public.vehicle_km), true);
set local role authenticated;
select lives_ok($$ select public.ai_ops_run() $$, 'Chạy giám sát với quy tắc tự động bật');
reset role;
select cmp_ok((select count(*)::int from public.ai_tasks
                where tenant_id = (select id from public.tenants where code = 'p30-a')
                  and title like '[Giám sát] %'), '>=', 2,
  'Tự động chỉ tạo nhiệm vụ AI để con người xử lý');
select ok(exists (select 1 from public.ai_tasks t
                   join public.ai_agents a on a.tenant_id = t.tenant_id and a.id = t.agent_id
                  where a.code = 'ops_vehicle_ai' and t.scope = array['vehicle.read']),
  'Nhiệm vụ bảo dưỡng được giao đúng capability vehicle.read');
reset role;
select is((select count(*)::int from public.vehicle_km), current_setting('t30.km_truoc2')::int,
  'Giám sát KHÔNG ghi vào bảng km xe (không đụng dữ liệu nghiệp vụ)');
select is((select count(*)::int from public.vehicles), current_setting('t30.veh_truoc')::int,
  'Giám sát KHÔNG ghi vào bảng xe');

-- Every automatic task is an action approval, never a business write.
reset role;
select set_config('t30.action_ids',(select jsonb_agg(id order by id)::text from public.ai_approvals where kind='action' and tenant_id=(select id from public.tenants where code='p30-a')),true);
select set_config('t30.action_one',(current_setting('t30.action_ids')::jsonb->>0),true);
select set_config('t30.action_two',(current_setting('t30.action_ids')::jsonb->>1),true);
select is((select kind from public.ai_approvals where id=current_setting('t30.action_one')::uuid),'action','Operations creates action approval, not a proposal');
select is((select t.status from public.ai_tasks t join public.ai_approvals a on a.task_id=t.id where a.id=current_setting('t30.action_one')::uuid),'cho_duyet','Auto task waits before execution');
select is((select t.execution_state from public.ai_tasks t join public.ai_approvals a on a.task_id=t.id where a.id=current_setting('t30.action_one')::uuid),'waiting_approval','Auto task worker state is waiting_approval');
select ok((select expires_at>now() and expires_at<=now()+interval '24 hours' from public.ai_approvals where id=current_setting('t30.action_one')::uuid),'Auto action approval has a 24-hour TTL');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select lives_ok(format($$ select public.ai_approval_decide(%L::uuid,true,'Reviewed action') $$,current_setting('t30.action_one')),'A different authorized human approves an auto action');
select is((select t.status from public.ai_tasks t join public.ai_approvals a on a.task_id=t.id where a.id=current_setting('t30.action_one')::uuid),'cho_giao','Approved action becomes queued, not completed');
select is((select t.execution_state from public.ai_tasks t join public.ai_approvals a on a.task_id=t.id where a.id=current_setting('t30.action_one')::uuid),'queued','Approved action is queued for the existing worker');
select lives_ok(format($$ select public.ai_approval_decide(%L::uuid,false,'Rejected action') $$,current_setting('t30.action_two')),'A different authorized human can reject an auto action');
select is((select t.status from public.ai_tasks t join public.ai_approvals a on a.task_id=t.id where a.id=current_setting('t30.action_two')::uuid),'huy','Rejected action is cancelled');
select is((select t.execution_state from public.ai_tasks t join public.ai_approvals a on a.task_id=t.id where a.id=current_setting('t30.action_two')::uuid),'cancelled','Rejected action worker state is cancelled');

-- ------------------------------------------------------------------ 8. Xử lý cảnh báo
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
-- Có thể có nhiều cảnh báo (bao gồm xe chưa từng bảo dưỡng); cố định một ID
-- để các bước cập nhật và assertion không vô tình thao tác trên các hàng khác nhau.
select set_config('t30.alert_update_id',
  (select id::text from public.ai_ops_alerts
    where tenant_id = (select id from public.tenants where code = 'p30-a')
    order by created_at desc, id desc limit 1), true);
select lives_ok(
  format('select public.ai_ops_alert_update(%L::uuid, ''dang_xu_ly'')',
         current_setting('t30.alert_update_id')),
  'Chuyển cảnh báo sang đang xử lý');
select is((select status from public.ai_ops_alerts
            where id = current_setting('t30.alert_update_id')::uuid),
          'dang_xu_ly', 'Trạng thái đã đổi');
select lives_ok(
  format('select public.ai_ops_alert_update(%L::uuid, ''da_xu_ly'')',
         current_setting('t30.alert_update_id')),
  'Chuyển cảnh báo sang đã xử lý');
select throws_ok(
  format('select public.ai_ops_alert_update(%L::uuid, ''dang_xu_ly'')',
         current_setting('t30.alert_update_id')),
  'P0002', null, 'Cảnh báo đã xử lý xong không cập nhật lại được');

-- Cảnh báo cũ phải được giữ nguyên sau cooldown; lần phát hiện mới tạo bản ghi mới.
reset role;
set local role service_role;
update public.ai_ops_alerts
   set created_at = now() - interval '25 hours'
 where id = current_setting('t30.alert_update_id')::uuid;
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ select public.ai_ops_run() $$,
  'Sau cooldown, giám sát tạo cảnh báo mới thay vì xóa lịch sử cũ');
select ok(exists (select 1 from public.ai_ops_alerts
                   where id = current_setting('t30.alert_update_id')::uuid),
  'Cảnh báo cũ vẫn còn trong lịch sử');
select cmp_ok((select count(*)::int from public.ai_ops_alerts
                where dedup_key = (select dedup_key from public.ai_ops_alerts
                                    where id = current_setting('t30.alert_update_id')::uuid)),
              '>', 1, 'Cùng đối tượng có bản ghi cảnh báo mới sau cooldown');
select throws_ok(
  format('select public.ai_ops_alert_update(%L::uuid, ''khong_hop_le'')',
         current_setting('t30.alert_update_id')),
  '22023', null, 'Trạng thái cảnh báo không hợp lệ bị từ chối');

-- ------------------------------------------------------------------ 9. Cách ly chéo nhà xe
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.ai_ops_rules), 0::int,
  'Chủ B KHÔNG thấy quy tắc của nhà xe A');
select is((select count(*)::int from public.ai_ops_alerts), 0::int,
  'Chủ B KHÔNG thấy cảnh báo của nhà xe A');
select is((select count(*)::int from public.ai_ops_runs), 0::int,
  'Chủ B KHÔNG thấy lịch sử chạy của nhà xe A');

reset role;
select set_config('t30.rule_a', (select id::text from public.ai_ops_rules
  where tenant_id = (select id from public.tenants where code = 'p30-a') limit 1), true);
select set_config('t30.alert_a', (select id::text from public.ai_ops_alerts
  where tenant_id = (select id from public.tenants where code = 'p30-a') limit 1), true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select throws_ok(
  format($$ select public.ai_ops_rule_set_auto(%L::uuid, true) $$, current_setting('t30.rule_a')),
  'P0002', null, 'Chủ B KHÔNG bật tự động được cho quy tắc của A');
select throws_ok(
  format($$ select public.ai_ops_alert_update(%L::uuid, 'da_xu_ly') $$, current_setting('t30.alert_a')),
  'P0002', null, 'Chủ B KHÔNG xử lý được cảnh báo của A');

-- Chủ B chạy giám sát: không thấy dữ liệu của A nên không sinh cảnh báo nào
select lives_ok($$ select public.ai_ops_run() $$, 'Chủ B chạy được giám sát cho nhà xe mình');
select is((select count(*)::int from public.ai_ops_alerts), 0::int,
  'Chạy giám sát ở nhà xe B KHÔNG phát hiện vấn đề từ dữ liệu của nhà xe A');

-- ------------------------------------------------------------------ 10. Bất biến & ghi trực tiếp
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select lives_ok(
  format('select public.ai_ops_run(%L::uuid, true)',
    (select id from public.tenants where code = 'p30-a')),
  'Worker service_role chạy dry-run cho tenant được chỉ định');
select throws_ok($$ delete from public.ai_ops_runs $$, '42501', null,
  'Lịch sử chạy giám sát không xoá được kể cả với service_role');
select throws_ok($$ update public.ai_ops_runs set error = '' $$, '42501', null,
  'Lịch sử chạy giám sát không sửa được kể cả với service_role');
select throws_ok(
  $$ update public.ai_ops_alerts set subject_id = gen_random_uuid() $$,
  '42501', null, 'Không đổi được đối tượng của cảnh báo');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok(
  $$ insert into public.ai_ops_alerts (tenant_id, rule_id, subject_kind, subject_id, severity, title)
     values (app.current_tenant_id(), gen_random_uuid(), 'vehicle', gen_random_uuid(), 'thap', 'Chèn trực tiếp') $$,
  '42501', null, 'Trình duyệt không chèn trực tiếp được cảnh báo');

-- The scheduler is opt-in; public RPCs cannot impersonate another tenant.
reset role;
select set_config('t30.tenant_b',(select id::text from public.tenants where code='p30-b'),true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is((public.ai_ops_settings_get()->>'scheduler_enabled'), 'false', 'Scheduler is disabled by default');
select is((public.ai_ops_settings_get()->>'scheduler_dry_run'), 'true', 'Scheduler defaults to dry-run');
select ok(jsonb_typeof(public.ai_ops_scheduler_status()->'available')='boolean' and jsonb_typeof(public.ai_ops_scheduler_status()->'pg_cron')='boolean', 'Scheduler status exposes deployment availability');
select ok(not has_function_privilege('authenticated','app.ai_ops_scheduler_tick()','EXECUTE') and not has_function_privilege('service_role','app.ai_ops_scheduler_tick()','EXECUTE') and not has_function_privilege('authenticated','app.ai_ops_run_internal(uuid,boolean,text,uuid)','EXECUTE'), 'Private scheduler and internal run cannot be called from browser or service role');
select throws_ok(format($$ select public.ai_ops_run(%L::uuid, true) $$,current_setting('t30.tenant_b')), '42501', null, 'Public run cannot impersonate another tenant');
select throws_ok($$ select public.ai_ops_run(null,null) $$,'22023',null,'NULL dry-run is rejected instead of running for real');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"service_role"}';
select throws_ok(format($$ select public.ai_ops_run(%L::uuid,true) $$,current_setting('t30.tenant_b')),'42501',null,'Spoofed service JWT cannot bypass the outer authenticated role');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok($$ select public.ai_ops_scheduler_config(true,true,1,30,3) $$, '22023', null, 'Invalid scheduler interval is rejected');
select throws_ok($$ select public.ai_ops_scheduler_config(true,true,60,2,3) $$, '22023', null, 'Invalid scheduler timeout is rejected');
select throws_ok($$ select public.ai_ops_scheduler_config(true,true,60,30,6) $$, '22023', null, 'Invalid scheduler attempts is rejected');
select lives_ok($$ select public.ai_ops_scheduler_config(true,true,60,30,3) $$, 'Owner can enable an opt-in dry-run scheduler');
select is((public.ai_ops_settings_get()->>'scheduler_next_run_at') is not null, true, 'Opt-in scheduler is scheduled');
select lives_ok($$ select public.ai_ops_scheduler_config(false,true,60,30,3) $$, 'Owner can disable scheduler');
select is((public.ai_ops_settings_get()->>'scheduler_next_run_at') is null, true, 'Disabling clears the next scheduled run');
reset role;
select is((app.ai_ops_scheduler_tick()->>'skipped'), 'no_due_tenants', 'Scheduler tick skips when no tenant is due');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select throws_ok($$ select public.ai_ops_scheduler_config(true,true,60,30,3) $$, '42501', null, 'Viewer cannot enable scheduler');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ select public.ai_ops_scheduler_config(true,true,60,30,3) $$, 'Re-enable scheduler for due tick');
reset role;
update public.ai_ops_settings set scheduler_next_run_at=now()-interval '1 minute' where tenant_id=(select id from public.tenants where code='p30-a');
select is((app.ai_ops_scheduler_tick()->>'ran')::int, 1, 'A due tenant executes exactly once in a dry-run tick');
select is((select scheduler_attempts from public.ai_ops_settings where tenant_id=(select id from public.tenants where code='p30-a')), 0, 'Successful scheduler resets retry attempts');
select is((select scheduler_last_status from public.ai_ops_settings where tenant_id=(select id from public.tenants where code='p30-a')), 'xong', 'Successful scheduler records xong');
select is((app.ai_ops_scheduler_tick()->>'skipped'), 'no_due_tenants', 'The next tick is skipped until the interval expires');
update public.ai_ops_settings set scheduler_next_run_at=now()-interval '1 minute',scheduler_attempts=3 where tenant_id=(select id from public.tenants where code='p30-a');
select is((app.ai_ops_scheduler_tick()->>'ran')::int, 1, 'Capped attempts reset before a new due tick');
select is((select scheduler_attempts from public.ai_ops_settings where tenant_id=(select id from public.tenants where code='p30-a')), 0, 'A fresh successful tick clears capped attempts');
-- Manual and service runs keep distinct requester attribution; only scheduler/AI falls back to its approver.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select lives_ok($$ select public.ai_ops_scheduler_config(true,true,60,30,3) $$,'Admin configures scheduler as a distinct approver');
reset role;
update public.ai_ops_alerts set status='da_xu_ly',created_at=now()-interval '25 hours' where tenant_id=(select id from public.tenants where code='p30-a') and rule_id=(select id from public.ai_ops_rules where code='bao_duong_xe');
select set_config('t30.prior_approvals',(select coalesce(jsonb_agg(id),'[]')::text from public.ai_approvals where tenant_id=(select id from public.tenants where code='p30-a')),true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ select public.ai_ops_run(null,false) $$,'Owner manually runs with auto action enabled');
select ok(exists(select 1 from public.ai_approvals a where a.tenant_id=(select id from public.tenants where code='p30-a') and not (current_setting('t30.prior_approvals')::jsonb ? a.id::text) and a.requested_by='00000000-0000-0000-0000-0000000000b1'),'Manual action records the human requester, not scheduler approver');
select set_config('t30.manual_approval',(select a.id::text from public.ai_approvals a where a.tenant_id=(select id from public.tenants where code='p30-a') and not (current_setting('t30.prior_approvals')::jsonb ? a.id::text) limit 1),true);
select throws_ok(format($$ select public.ai_approval_decide(%L::uuid,true,'Self') $$,current_setting('t30.manual_approval')),'42501',null,'Manual requester cannot approve their own auto action');
reset role;
update public.ai_ops_alerts set status='da_xu_ly',created_at=now()-interval '25 hours' where tenant_id=(select id from public.tenants where code='p30-a') and rule_id=(select id from public.ai_ops_rules where code='bao_duong_xe');
select set_config('t30.prior_approvals',(select coalesce(jsonb_agg(id),'[]')::text from public.ai_approvals where tenant_id=(select id from public.tenants where code='p30-a')),true);
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select lives_ok(format($$ select public.ai_ops_run(%L::uuid,false) $$,(select id from public.tenants where code='p30-a')),'Service role can run real monitoring for an explicit tenant');
select ok(exists(select 1 from public.ai_approvals a where a.tenant_id=(select id from public.tenants where code='p30-a') and not (current_setting('t30.prior_approvals')::jsonb ? a.id::text) and a.requested_by='00000000-0000-0000-0000-0000000000b3'),'AI action falls back to the scheduler approver');
select ok(exists(select 1 from public.ai_ops_runs r where r.tenant_id=(select id from public.tenants where code='p30-a') and r.source='ai' and r.triggered_by is null),'AI run audit does not impersonate its human approver');
select throws_ok($$ select public.ai_ops_run(null,true) $$,'22023',null,'Service role must explicitly name a tenant');
reset role;
-- Simulate the exact PostgreSQL timeout SQLSTATE without sleeping; verify retry and history.
update public.ai_ops_settings set scheduler_next_run_at=now()-interval '1 minute',scheduler_attempts=0 where tenant_id=(select id from public.tenants where code='p30-a');
create or replace function app.ai_ops_run_internal(p_tenant uuid,p_dry_run boolean,p_source text,p_requester uuid) returns jsonb language plpgsql security definer set search_path='' as $$ begin raise exception 'simulated scheduler timeout' using errcode='57014'; end $$;
select is((app.ai_ops_scheduler_tick()->>'failed')::int,1,'Scheduler reports a timed-out tenant as failed');
select is((select scheduler_last_status from public.ai_ops_settings where tenant_id=(select id from public.tenants where code='p30-a')),'timeout','Scheduler records timeout separately from generic failure');
select is((select scheduler_attempts from public.ai_ops_settings where tenant_id=(select id from public.tenants where code='p30-a')),1,'Timeout increments retry attempts');
select ok((select scheduler_next_run_at>now() and scheduler_next_run_at<=now()+interval '10 seconds' from public.ai_ops_settings where tenant_id=(select id from public.tenants where code='p30-a')),'Timeout schedules exponential retry');
select is((select status from public.ai_ops_runs where tenant_id=(select id from public.tenants where code='p30-a') order by finished_at desc limit 1),'timeout','Timeout is retained in immutable run history');


select * from finish();
rollback;
