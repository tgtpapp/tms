-- Kiểm thử Backend Phase 02.4 — AI Workforce
-- Bao phủ: migration, RPC, RLS, phân quyền theo vai trò, cách ly chéo nhà xe,
-- truy cập trái phép, bất biến nhật ký, và việc KHÔNG tin dữ liệu quyền do client gửi lên.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ------------------------------------------------------------------ Tài khoản
-- a1 = super admin khởi tạo · b1 = chủ A · b2 = quản trị A
-- b3 = nhân viên A chỉ có ai.use
-- b4 = nhân viên A có ai.agent.edit + ai.task.assign, KHÔNG có ai.task.approve
-- c1 = chủ B (nhà xe khác) · ff = người không thuộc nhà xe nào
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'sa@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'chua@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'qta@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'nva@test.local'),
  ('00000000-0000-0000-0000-0000000000b4', 'gva@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'chub@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo hệ thống');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;

select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'nha-xe-a'), '0900000101', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b2', (select id from public.tenants where code = 'nha-xe-a'), '0900000102', 'Quản trị A', 'admin') $$, 'Quản trị A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b3', (select id from public.tenants where code = 'nha-xe-a'), '0900000103', 'Nhân viên xem A', 'driver') $$, 'Nhân viên A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b4', (select id from public.tenants where code = 'nha-xe-a'), '0900000104', 'Giám sát A', 'driver') $$, 'Giám sát A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'nha-xe-b'), '0900000201', 'Chủ B', 'owner') $$, 'Chủ B');

-- Vai trò tuỳ biến cho A: chỉ ai.use (b3) và ai.use + ai.agent.edit + ai.task.assign (b4)
insert into public.roles (tenant_id, code, name)
select id, 'chi_ai_use', 'Chỉ xem AI' from public.tenants where code = 'nha-xe-a';
insert into public.roles (tenant_id, code, name)
select id, 'ai_quan_ly', 'Quản lý AI không duyệt' from public.tenants where code = 'nha-xe-a';
insert into public.role_permissions (tenant_id, role_id, permission_code)
select t.id, r.id, 'ai.use' from public.tenants t
  join public.roles r on r.tenant_id = t.id and r.code = 'chi_ai_use'
 where t.code = 'nha-xe-a';
insert into public.role_permissions (tenant_id, role_id, permission_code)
select t.id, r.id, p.code from public.tenants t
  join public.roles r on r.tenant_id = t.id and r.code = 'ai_quan_ly'
  cross join public.permissions p
 where t.code = 'nha-xe-a' and p.code in ('ai.use', 'ai.agent.edit', 'ai.task.assign');
insert into public.user_roles (tenant_id, user_id, role_id, scope_type)
select t.id, '00000000-0000-0000-0000-0000000000b3', r.id, 'tenant'
from public.tenants t join public.roles r on r.tenant_id = t.id and r.code = 'chi_ai_use'
where t.code = 'nha-xe-a';
insert into public.user_roles (tenant_id, user_id, role_id, scope_type)
select t.id, '00000000-0000-0000-0000-0000000000b4', r.id, 'tenant'
from public.tenants t join public.roles r on r.tenant_id = t.id and r.code = 'ai_quan_ly'
where t.code = 'nha-xe-a';

-- ------------------------------------------------------------------ 1. Cấu trúc & mặc định từ chối
select has_table('public', 'ai_agents', 'Bảng ai_agents tồn tại');
select has_table('public', 'ai_tasks', 'Bảng ai_tasks tồn tại');
select has_table('public', 'ai_approvals', 'Bảng ai_approvals tồn tại');
select has_table('public', 'ai_activity_log', 'Bảng ai_activity_log tồn tại');
select has_table('public', 'ai_task_kinds', 'Bảng tra cứu ai_task_kinds tồn tại');

select is((select relrowsecurity from pg_class where oid = 'public.ai_agents'::regclass), true, 'RLS bật trên ai_agents');
select is((select relrowsecurity from pg_class where oid = 'public.ai_tasks'::regclass), true, 'RLS bật trên ai_tasks');
select is((select relrowsecurity from pg_class where oid = 'public.ai_approvals'::regclass), true, 'RLS bật trên ai_approvals');
select is((select relrowsecurity from pg_class where oid = 'public.ai_activity_log'::regclass), true, 'RLS bật trên ai_activity_log');

-- Client chỉ được SELECT; mọi quyền ghi đều bị thu hồi
select is(has_table_privilege('authenticated', 'public.ai_agents', 'INSERT'), false, 'authenticated KHÔNG được INSERT ai_agents');
select is(has_table_privilege('authenticated', 'public.ai_agents', 'UPDATE'), false, 'authenticated KHÔNG được UPDATE ai_agents');
select is(has_table_privilege('authenticated', 'public.ai_tasks', 'INSERT'), false, 'authenticated KHÔNG được INSERT ai_tasks');
select is(has_table_privilege('authenticated', 'public.ai_approvals', 'INSERT'), false, 'authenticated KHÔNG được INSERT ai_approvals');
select is(has_table_privilege('authenticated', 'public.ai_activity_log', 'INSERT'), false, 'authenticated KHÔNG được INSERT nhật ký');
select is(has_table_privilege('authenticated', 'public.ai_activity_log', 'UPDATE'), false, 'authenticated KHÔNG được UPDATE nhật ký');
select is(has_table_privilege('authenticated', 'public.ai_activity_log', 'DELETE'), false, 'authenticated KHÔNG được DELETE nhật ký');
select is(has_table_privilege('anon', 'public.ai_agents', 'SELECT'), false, 'anon KHÔNG đọc được ai_agents');
select is(has_table_privilege('anon', 'public.ai_tasks', 'SELECT'), false, 'anon KHÔNG đọc được ai_tasks');
select is(has_function_privilege('anon', 'public.ai_task_assign(uuid,text,text,text,smallint,timestamptz)', 'EXECUTE'), false, 'anon KHÔNG gọi được RPC giao việc');
select is(has_function_privilege('anon', 'public.ai_workforce_list_agents()', 'EXECUTE'), false, 'anon KHÔNG gọi được RPC đọc');

-- ------------------------------------------------------------------ 2. Hai mã quyền mới chỉ cấp cho owner/admin
-- Vai trò do CHÍNH bài test này tạo ('ai_quan_ly') là ngoại lệ có chủ đích;
-- mọi vai trò hệ thống khác phải không có mã quyền mới.
select is(
  (select count(*)::int from public.role_permissions rp
     join public.roles r on r.tenant_id = rp.tenant_id and r.id = rp.role_id
    where rp.permission_code in ('ai.agent.edit', 'ai.task.assign', 'ai.task.approve')
      and r.code not in ('owner', 'admin', 'ai_quan_ly')),
  0, 'Ba mã quyền mới chỉ cấp cho owner/admin (và vai trò test tự tạo)');
select is(
  (select count(*)::int from public.role_permissions rp
     join public.roles r on r.tenant_id = rp.tenant_id and r.id = rp.role_id
    where rp.permission_code = 'ai.task.approve' and r.code <> 'ai_quan_ly'
      and r.code not in ('owner', 'admin')),
  0, 'ai.task.approve không cấp cho nhóm nào khác');
select cmp_ok(
  (select count(*)::int from public.role_permissions
    where permission_code in ('ai.agent.edit', 'ai.task.assign', 'ai.task.approve')),
  '>', 0, 'Ba mã quyền mới đã được cấp cho owner/admin các nhà xe');
-- Quy ước hệ thống: mã quyền KHÔNG được kết thúc bằng '.manage'
select is(
  (select array(select code from public.permissions where code like 'ai.%' and code like '%.manage' order by 1)),
  '{}'::text[], 'Không có mã quyền AI kết thúc bằng .manage');

-- ------------------------------------------------------------------ 3. Chủ A: quản lý nhân viên AI
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

select lives_ok(
  $$ select public.ai_agent_create('dieu_hanh_1', 'Điều hành 1', 'Theo dõi chuyến', array['dieu_chuyen', 'gui_hang']) $$,
  'Chủ A tạo được nhân viên AI');
select is((select count(*)::int from public.ai_agents), 1, 'Chủ A thấy đúng 1 nhân viên AI của mình');
select throws_ok(
  $$ select public.ai_agent_create('dieu_hanh_1', 'Trùng mã') $$,
  '23505', null, 'Mã nhân viên AI trùng bị từ chối');
select throws_ok(
  $$ select public.ai_agent_create('Mã Có Dấu Cách', 'Sai mã') $$,
  '22023', null, 'Mã nhân viên AI sai định dạng bị từ chối');
select throws_ok(
  $$ select public.ai_agent_create('sai_loai', 'Sai loại', null, array['khong_ton_tai']) $$,
  '22023', null, 'Loại nhiệm vụ không tồn tại bị từ chối');

select lives_ok(
  $$ select public.ai_agent_set_status((select id from public.ai_agents where code = 'dieu_hanh_1'), 'hoat_dong') $$,
  'Chủ A bật hoạt động nhân viên AI');
select is((select status from public.ai_agents where code = 'dieu_hanh_1'), 'hoat_dong', 'Trạng thái đã đổi');
select throws_ok(
  $$ select public.ai_agent_set_status((select id from public.ai_agents where code = 'dieu_hanh_1'), 'khong_hop_le') $$,
  '22023', null, 'Trạng thái nhân viên AI không hợp lệ bị từ chối');

-- ------------------------------------------------------------------ 4. Giao nhiệm vụ
select lives_ok(
  $$ select public.ai_task_assign((select id from public.ai_agents where code = 'dieu_hanh_1'), 'Xếp xe chuyến 7h ngày mai', 'dieu_chuyen', null, 2::smallint) $$,
  'Chủ A giao được nhiệm vụ');
select is((select status from public.ai_tasks), 'cho_giao', 'Nhiệm vụ mới ở trạng thái cho_giao');
select is((select assigned_by from public.ai_tasks), '00000000-0000-0000-0000-0000000000b1'::uuid, 'Ghi đúng người giao việc');
select isnt((select assigned_at from public.ai_tasks), null, 'Ghi thời điểm giao việc');

select throws_ok(
  $$ select public.ai_task_assign((select id from public.ai_agents where code = 'dieu_hanh_1'), 'Việc trái phạm vi', 'hoan_tien') $$,
  '22023', null, 'Giao việc ngoài danh sách loại việc bị từ chối');
select throws_ok(
  $$ select public.ai_task_assign((select id from public.ai_agents where code = 'dieu_hanh_1'), 'ab', 'dieu_chuyen') $$,
  '22023', null, 'Tiêu đề quá ngắn bị từ chối');
select throws_ok(
  $$ select public.ai_task_assign((select id from public.ai_agents where code = 'dieu_hanh_1'), 'Việc hợp lệ', 'dieu_chuyen', null, 9::smallint) $$,
  '22023', null, 'Mức ưu tiên ngoài 1..5 bị từ chối');

-- ------------------------------------------------------------------ 5. Yêu cầu phê duyệt & quyết định
select lives_ok(
  $$ select public.ai_approval_request('Duyệt chi hoàn tiền vé 0001', 'Khách hủy trước 2 giờ',
       (select id from public.ai_tasks limit 1), 1::smallint) $$,
  'Chủ A tạo được yêu cầu phê duyệt');
select is((select status from public.ai_tasks limit 1), 'cho_duyet', 'Nhiệm vụ chuyển sang chờ duyệt');

select lives_ok(
  $$ select public.ai_approval_decide((select id from public.ai_approvals limit 1), true, 'Đồng ý hoàn') $$,
  'Chủ A duyệt được yêu cầu');
select is((select status from public.ai_approvals limit 1), 'da_duyet', 'Yêu cầu đã duyệt');
select is((select decided_by from public.ai_approvals limit 1), '00000000-0000-0000-0000-0000000000b1'::uuid, 'Ghi đúng người duyệt');
select is((select status from public.ai_tasks limit 1), 'dang_chay', 'Nhiệm vụ chuyển sang đang chạy');
select throws_ok(
  $$ select public.ai_approval_decide((select id from public.ai_approvals limit 1), true) $$,
  '22023', null, 'Yêu cầu đã xử lý không duyệt lại được');

select lives_ok(
  $$ select public.ai_approval_request('Yêu cầu thứ hai', null, null, 2::smallint) $$,
  'Tạo yêu cầu thứ hai (không gắn nhiệm vụ)');
select throws_ok(
  $$ select public.ai_approval_decide((select id from public.ai_approvals where status = 'cho_duyet' limit 1), false) $$,
  '22023', null, 'Từ chối không có lý do bị từ chối');
select lives_ok(
  $$ select public.ai_approval_decide((select id from public.ai_approvals where status = 'cho_duyet' limit 1), false, 'Thiếu chứng từ') $$,
  'Từ chối kèm lý do thành công');
select is((select status from public.ai_approvals where tieu_de = 'Yêu cầu thứ hai'), 'tu_choi', 'Yêu cầu thứ hai ở trạng thái từ chối');

-- ------------------------------------------------------------------ 6. Hủy nhiệm vụ
select lives_ok(
  $$ select public.ai_task_assign((select id from public.ai_agents where code = 'dieu_hanh_1'), 'Nhiệm vụ sẽ bị hủy', 'dieu_chuyen') $$,
  'Tạo nhiệm vụ để hủy');
select throws_ok(
  $$ select public.ai_task_cancel((select id from public.ai_tasks where title = 'Nhiệm vụ sẽ bị hủy'), 'ab') $$,
  '22023', null, 'Hủy không đủ lý do bị từ chối');
select lives_ok(
  $$ select public.ai_task_cancel((select id from public.ai_tasks where title = 'Nhiệm vụ sẽ bị hủy'), 'Xe đã điều sang tuyến khác') $$,
  'Hủy nhiệm vụ kèm lý do thành công');
select is((select status from public.ai_tasks where title = 'Nhiệm vụ sẽ bị hủy'), 'huy', 'Nhiệm vụ đã hủy');
select isnt((select finished_at from public.ai_tasks where title = 'Nhiệm vụ sẽ bị hủy'), null, 'Ghi thời điểm kết thúc khi hủy');
select is((select ly_do_huy from public.ai_tasks where title = 'Nhiệm vụ sẽ bị hủy'), 'Xe đã điều sang tuyến khác', 'Lưu đúng lý do hủy');
select throws_ok(
  $$ select public.ai_task_cancel((select id from public.ai_tasks where title = 'Nhiệm vụ sẽ bị hủy'), 'Hủy lần hai') $$,
  '22023', null, 'Nhiệm vụ đã hủy không hủy lại được');

-- ------------------------------------------------------------------ 7. Nhật ký chỉ thêm
select cmp_ok((select count(*)::int from public.ai_activity_log), '>', 0, 'Có bản ghi nhật ký hoạt động');
select is((select count(*)::int from public.ai_activity_log where hanh_dong = 'tao_nhan_vien'), 1, 'Nhật ký ghi việc tạo nhân viên AI');
select is((select count(*)::int from public.ai_activity_log where hanh_dong = 'huy_nhiem_vu'), 1, 'Nhật ký ghi việc hủy nhiệm vụ');

-- Client không có quyền ghi nhật ký ở tầng bảng
select throws_ok($$ update public.ai_activity_log set noi_dung = 'sửa trộm' $$,
  '42501', null, 'Client không sửa được nhật ký');
select throws_ok($$ delete from public.ai_activity_log $$,
  '42501', null, 'Client không xóa được nhật ký');
-- Ngay cả service_role (đã có quyền bảng) vẫn bị trigger chặn: nhật ký bất biến
set local role service_role;
select throws_ok($$ update public.ai_activity_log set noi_dung = 'sửa trộm' $$,
  '42501', null, 'Trigger chặn sửa nhật ký kể cả với service_role');
select throws_ok($$ delete from public.ai_activity_log $$,
  '42501', null, 'Trigger chặn xóa nhật ký kể cả với service_role');
set local role authenticated;

-- ------------------------------------------------------------------ 8. Nhân viên chỉ có ai.use
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select isnt(public.ai_workforce_list_agents(), null, 'Nhân viên ai.use đọc được danh sách nhân viên AI');
select cmp_ok(jsonb_array_length(public.ai_workforce_list_tasks()), '>=', 2, 'Nhân viên ai.use đọc được nhiệm vụ của nhà xe mình');
select throws_ok($$ select public.ai_agent_create('khong_duoc', 'Không được phép') $$,
  '42501', null, 'ai.use KHÔNG tạo được nhân viên AI');
select throws_ok($$ select public.ai_agent_set_status((select id from public.ai_agents limit 1), 'tam_dung') $$,
  '42501', null, 'ai.use KHÔNG đổi được trạng thái nhân viên AI');
select throws_ok($$ select public.ai_task_assign((select id from public.ai_agents limit 1), 'Việc trái quyền', 'dieu_chuyen') $$,
  '42501', null, 'ai.use KHÔNG giao được nhiệm vụ');
select throws_ok($$ select public.ai_task_cancel((select id from public.ai_tasks limit 1), 'Hủy trái quyền') $$,
  '42501', null, 'ai.use KHÔNG hủy được nhiệm vụ');
select throws_ok($$ select public.ai_approval_decide((select id from public.ai_approvals limit 1), true) $$,
  '42501', null, 'ai.use KHÔNG phê duyệt được');
select throws_ok($$ select public.ai_approval_request('Yêu cầu trái quyền') $$,
  '42501', null, 'ai.use KHÔNG tạo được yêu cầu phê duyệt');

-- ------------------------------------------------------------------ 9. Có ai.agent.edit nhưng KHÔNG có ai.task.approve
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b4","role":"authenticated"}';
select lives_ok(
  $$ select public.ai_agent_create('giam_sat_1', 'Giám sát 1') $$,
  'Người có ai.agent.edit tạo được nhân viên AI');
select throws_ok(
  $$ select public.ai_approval_decide((select id from public.ai_approvals where status = 'cho_duyet' limit 1), true) $$,
  '42501', null, 'KHÔNG có ai.task.approve thì không duyệt được (hai quyền tách rời)');

-- ------------------------------------------------------------------ 10. Cách ly chéo nhà xe
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is(jsonb_array_length(public.ai_workforce_list_agents()), 0, 'Chủ B KHÔNG thấy nhân viên AI của nhà xe A');
select is(jsonb_array_length(public.ai_workforce_list_tasks()), 0, 'Chủ B KHÔNG thấy nhiệm vụ của nhà xe A');
select is(jsonb_array_length(public.ai_workforce_list_approvals()), 0, 'Chủ B KHÔNG thấy yêu cầu phê duyệt của nhà xe A');
select is(jsonb_array_length(public.ai_workforce_list_activity()), 0, 'Chủ B KHÔNG thấy nhật ký của nhà xe A');

-- Lấy UUID thật của nhà xe A để thử tấn công chéo nhà xe bằng id hợp lệ
reset role;
select set_config('test.agent_a',
  (select id::text from public.ai_agents
    where tenant_id = (select id from public.tenants where code = 'nha-xe-a') order by created_at limit 1), true);
select set_config('test.task_a',
  (select id::text from public.ai_tasks
    where tenant_id = (select id from public.tenants where code = 'nha-xe-a') order by created_at limit 1), true);
select set_config('test.approval_a',
  (select id::text from public.ai_approvals
    where tenant_id = (select id from public.tenants where code = 'nha-xe-a') order by created_at limit 1), true);

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select throws_ok(
  format($$ select public.ai_agent_set_status(%L::uuid, 'tam_dung') $$, current_setting('test.agent_a')),
  'P0002', null, 'Chủ B KHÔNG đổi được trạng thái nhân viên AI của A');
select throws_ok(
  format($$ select public.ai_task_cancel(%L::uuid, 'Hủy chéo nhà xe') $$, current_setting('test.task_a')),
  'P0002', null, 'Chủ B KHÔNG hủy được nhiệm vụ của A');
select throws_ok(
  format($$ select public.ai_approval_decide(%L::uuid, true) $$, current_setting('test.approval_a')),
  'P0002', null, 'Chủ B KHÔNG duyệt được yêu cầu của A');
select throws_ok(
  format($$ select public.ai_task_assign(%L::uuid, 'Việc giao chéo nhà xe', 'dieu_chuyen') $$, current_setting('test.agent_a')),
  'P0002', null, 'Chủ B KHÔNG giao việc cho nhân viên AI của A');
select throws_ok(
  format($$ select public.ai_approval_request('Yêu cầu gắn nhiệm vụ nhà xe A', null, %L::uuid) $$, current_setting('test.task_a')),
  'P0002', null, 'Chủ B KHÔNG tạo được yêu cầu trỏ vào nhiệm vụ của A');

-- Chủ B tạo nhân viên AI riêng: dữ liệu hai nhà xe không lẫn
select lives_ok($$ select public.ai_agent_create('chu_b_1', 'Nhân viên của B') $$, 'Chủ B tạo được nhân viên AI của mình');
select is(jsonb_array_length(public.ai_workforce_list_agents()), 1, 'Chủ B chỉ thấy 1 nhân viên AI của chính mình');

-- ------------------------------------------------------------------ 11. RLS ở tầng bảng (không chỉ ở RPC)
select is((select count(*)::int from public.ai_agents), 1, 'Đọc thẳng bảng ai_agents chỉ thấy dữ liệu nhà xe B');
select is((select count(*)::int from public.ai_tasks), 0, 'Đọc thẳng bảng ai_tasks không thấy nhiệm vụ nhà xe A');
select is((select count(*)::int from public.ai_approvals), 0, 'Đọc thẳng bảng ai_approvals không thấy yêu cầu nhà xe A');
-- ai_log ghi bằng hàm definer nên có thể còn dòng của nhà xe A; điều bắt buộc là KHÔNG dòng nào
-- mang tenant_id của A mà Chủ B đọc được. Kiểm tra trực tiếp tenant của từng dòng thấy được:
select is(
  (select array(select distinct tenant_id::text from public.ai_activity_log
                 where tenant_id <> (select id from public.tenants where code = 'nha-xe-b'))),
  '{}'::text[], 'Đọc thẳng bảng nhật ký không thấy dòng nào của nhà xe khác');

select throws_ok(
  $$ insert into public.ai_agents (code, name) values ('lac_vao', 'Chèn trực tiếp') $$,
  '42501', null, 'Client không chèn trực tiếp được vào ai_agents');
select throws_ok(
  $$ insert into public.ai_tasks (agent_id, kind, title) values ((select id from public.ai_agents limit 1), 'dieu_chuyen', 'Chèn trực tiếp') $$,
  '42501', null, 'Client không chèn trực tiếp được vào ai_tasks');
select throws_ok(
  $$ insert into public.ai_approvals (tieu_de) values ('Chèn trực tiếp') $$,
  '42501', null, 'Client không chèn trực tiếp được vào ai_approvals');
select throws_ok(
  $$ insert into public.ai_activity_log (hanh_dong, noi_dung) values ('gia_mao', 'Làm giả nhật ký') $$,
  '42501', null, 'Client không tự ghi được nhật ký');

-- ------------------------------------------------------------------ 12. Không tin dữ liệu client gửi lên
-- Cùng một UUID nhiệm vụ, hai người khác nhau nhận kết quả khác nhau:
-- quyền được suy ra từ auth.uid() ở server, không lấy từ tham số client.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(
  format($$ select public.ai_task_cancel(%L::uuid, 'Chủ A hủy việc của A') $$, current_setting('test.task_a')),
  'Chủ A hủy được nhiệm vụ của chính nhà xe mình');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select throws_ok(
  format($$ select public.ai_task_cancel(%L::uuid, 'Cùng UUID nhưng khác nhà xe') $$, current_setting('test.task_a')),
  'P0002', null, 'Cùng UUID nhưng khác nhà xe: vẫn bị từ chối');

-- Người không thuộc nhà xe nào: không đọc, không ghi
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000ff","role":"authenticated"}';
select throws_ok($$ select public.ai_workforce_list_agents() $$, '42501', null, 'Người ngoài nhà xe: không đọc được');
select throws_ok($$ select public.ai_workforce_list_tasks() $$, '42501', null, 'Người ngoài nhà xe: không đọc được nhiệm vụ');
select throws_ok($$ select public.ai_task_assign(gen_random_uuid(), 'Việc không hợp lệ', 'dieu_chuyen') $$, '42501', null, 'Người ngoài nhà xe: không giao được việc');

-- ------------------------------------------------------------------ 13. Bảng tra cứu
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select cmp_ok((select count(*)::int from public.ai_task_kinds), '>', 0, 'Người có ai.use đọc được bảng loại nhiệm vụ');
select throws_ok($$ insert into public.ai_task_kinds (code, name, nhom) values ('them_loai', 'Thêm loại', 'khac') $$,
  '42501', null, 'Client không thêm được loại nhiệm vụ');

-- ------------------------------------------------------------------ 14. Quản trị A thao tác trong nhà xe mình, không đụng được nhà xe B
reset role;
select set_config('test.agent_b',
  (select id::text from public.ai_agents
    where tenant_id = (select id from public.tenants where code = 'nha-xe-b') order by created_at limit 1), true);
set local role authenticated;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select lives_ok(
  $$ select public.ai_task_assign((select id from public.ai_agents where code = 'giam_sat_1'), 'Việc do quản trị A giao', 'dieu_chuyen') $$,
  'Quản trị A giao được nhiệm vụ (được cấp ai.agent.edit)');
select throws_ok(
  format($$ select public.ai_agent_set_status(%L::uuid, 'tam_dung') $$, current_setting('test.agent_b')),
  'P0002', null, 'Quản trị A KHÔNG đụng được nhân viên AI của nhà xe B');

-- ------------------------------------------------------------------ 14b. Ràng buộc độ dài vẫn chặn ở tầng bảng
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ select public.ai_agent_create('cat_ngan', 'Nhân viên kiểm thử cắt chuỗi') $$, 'Tạo nhân viên AI cho kiểm thử cắt chuỗi');
select lives_ok(
  $$ select public.ai_agent_set_status((select id from public.ai_agents where code = 'cat_ngan'), 'hoat_dong') $$,
  'Bật hoạt động nhân viên kiểm thử');
-- Tiêu đề quá dài bị ràng buộc độ dài ở tầng bảng chặn (23514)
select throws_ok(
  format($$ select public.ai_task_assign(%L::uuid, %L) $$,
         (select id::text from public.ai_agents where code = 'cat_ngan'), repeat('A', 300)),
  '23514', null, 'Tiêu đề dài quá 200 ký tự bị ràng buộc bảng chặn');

-- ------------------------------------------------------------------ 15. Quyền không tự nâng: ai.use không tạo được quyền mới
-- Không có RPC nào cấp quyền; client không có quyền ghi bảng role_permissions/user_roles
select is(has_table_privilege('authenticated', 'public.role_permissions', 'INSERT'), false,
  'Client không tự gán được mã quyền cho vai trò');
select is(has_table_privilege('authenticated', 'public.user_roles', 'INSERT'), false,
  'Client không tự gán được vai trò cho mình');

select * from finish();
rollback;
