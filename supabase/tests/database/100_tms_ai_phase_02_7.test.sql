-- =====================================================================
-- TMS AI – PHASE 02.7 behavior tests (pgTAP)
-- Hai nhà xe thật, bốn loại tài khoản, không mock.
-- Bao phủ: tạo nhân viên AI theo vị trí, cấp nghiệp vụ, chặn nâng quyền,
-- thu hồi / gỡ thu hồi, cách ly chéo nhà xe, mặc định từ chối.
-- =====================================================================
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ------------------------------------------------------------------ Tài khoản
-- a1 = platform admin · b1 = chủ A · b2 = quản trị A
-- b3 = nhân viên A chỉ có ai.use · b4 = nhân viên A chỉ có quyền xe (vehicle.*)
-- c1 = chủ B
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p27@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'owner-a27@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'admin-a27@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'viewer-a27@test.local'),
  ('00000000-0000-0000-0000-0000000000b4', 'fleet-a27@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'owner-b27@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo hệ thống');
select lives_ok($$ select public.create_tenant('p27-a', 'Nhà xe A 02.7') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('p27-b', 'Nhà xe B 02.7') $$, 'Tạo nhà xe B');
reset role;

select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'p27-a'), '0900002701', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b2', (select id from public.tenants where code = 'p27-a'), '0900002702', 'Quản trị A', 'admin') $$, 'Quản trị A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b3', (select id from public.tenants where code = 'p27-a'), '0900002703', 'Nhân viên xem A', 'driver') $$, 'Nhân viên xem A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b4', (select id from public.tenants where code = 'p27-a'), '0900002704', 'Quản lý xe A', 'driver') $$, 'Quản lý xe A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'p27-b'), '0900002705', 'Chủ B', 'owner') $$, 'Chủ B');

-- b3: chỉ ai.use (xem được nhân viên AI, không tạo)
insert into public.roles (tenant_id, code, name)
select id, 'ai_chi_xem', 'AI chỉ xem' from public.tenants where code = 'p27-a';
insert into public.role_permissions (tenant_id, role_id, permission_code)
select t.id, r.id, 'ai.use' from public.tenants t
  join public.roles r on r.tenant_id = t.id and r.code = 'ai_chi_xem'
 where t.code = 'p27-a';
insert into public.user_roles (tenant_id, user_id, role_id, scope_type)
select t.id, '00000000-0000-0000-0000-0000000000b3', r.id, 'tenant'
from public.tenants t join public.roles r on r.tenant_id = t.id and r.code = 'ai_chi_xem'
where t.code = 'p27-a';

-- b4: ai.agent.edit + ai.task.assign + vehicle.* NHƯNG KHÔNG có staff.* / report.* / trip.*
insert into public.roles (tenant_id, code, name)
select id, 'ai_quan_ly_xe', 'AI quản lý xe (hạn chế)' from public.tenants where code = 'p27-a';
insert into public.role_permissions (tenant_id, role_id, permission_code)
select t.id, r.id, p.code from public.tenants t
  join public.roles r on r.tenant_id = t.id and r.code = 'ai_quan_ly_xe'
  cross join public.permissions p
 where t.code = 'p27-a'
   and p.code in ('ai.use', 'ai.agent.edit', 'ai.task.assign', 'vehicle.view', 'vehicle.edit', 'report.view');
insert into public.user_roles (tenant_id, user_id, role_id, scope_type)
select t.id, '00000000-0000-0000-0000-0000000000b4', r.id, 'tenant'
from public.tenants t join public.roles r on r.tenant_id = t.id and r.code = 'ai_quan_ly_xe'
where t.code = 'p27-a';

-- ------------------------------------------------------------------ 1. Danh mục nghiệp vụ neo vào quyền thật
select cmp_ok((select count(*)::int from public.ai_capabilities), '>=', 12, 'Có danh mục nghiệp vụ AI; capability gửi trả lời khách chưa được khai báo khi chưa có quyền phù hợp');
select is(
  (select array(select c.code from public.ai_capabilities c
                 where not exists (select 1 from public.permissions p where p.code = c.permission_code))),
  '{}'::text[], 'Mọi nghiệp vụ neo vào mã quyền có thật trong public.permissions');
select is(
  (select array(select c.code from public.ai_capabilities c where c.code like '%.manage')),
  '{}'::text[], 'Không có mã nghiệp vụ kết thúc .manage (quy ước hệ thống)');
select cmp_ok((select count(*)::int from public.ai_role_templates), '>=', 7, 'Có đủ 7 vị trí nghiệp vụ AI');
select is(
  (select array(select t.code from public.ai_role_templates t, unnest(t.capabilities) c
                 where not exists (select 1 from public.ai_capabilities x where x.code = c))),
  '{}'::text[], 'Mọi nghiệp vụ mặc định của vị trí đều có thật');

select ok(not has_table_privilege('authenticated', 'public.ai_capabilities', 'INSERT')
      and not has_table_privilege('authenticated', 'public.ai_role_templates', 'INSERT'),
  'Trình duyệt không tự thêm nghiệp vụ / vị trí');
select ok(not has_table_privilege('anon', 'public.ai_capabilities', 'SELECT'),
  'anon không đọc được danh mục nghiệp vụ');
select ok(not has_function_privilege('anon', 'public.ai_agent_create(text,text,text,text[],text)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.ai_agent_revoke(uuid,text)', 'EXECUTE'),
  'anon không gọi được RPC quản lý nhân viên AI');

-- ------------------------------------------------------------------ 2. Chủ A tạo nhân viên AI theo vị trí
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

select lives_ok(
  $$ select public.ai_agent_create('dieu_hanh_a1', 'Điều hành A1', 'dieu_hanh_van_tai') $$,
  'Chủ A tạo được nhân viên AI theo vị trí điều hành');
select is(
  (select status from public.ai_agents where code = 'dieu_hanh_a1'), 'nhap',
  'Nhân viên AI mới tạo ở trạng thái nháp, chưa được chạy');
select is(
  (select capabilities from public.ai_agents where code = 'dieu_hanh_a1'),
  (select capabilities from public.ai_role_templates where code = 'dieu_hanh_van_tai'),
  'Nghiệp vụ mặc định lấy đúng theo vị trí');
select isnt(
  (select created_by from public.ai_agents where code = 'dieu_hanh_a1'), null,
  'Ghi lại người tạo nhân viên AI');
select is(
  (select count(*)::int from public.ai_activity_log where message like 'Đã tạo nhân viên AI%'),
  1::int, 'Ghi nhật ký khi tạo nhân viên AI');

-- Mã trùng / sai định dạng / vị trí không tồn tại
select throws_ok(
  $$ select public.ai_agent_create('dieu_hanh_a1', 'Trùng mã', 'dieu_hanh_van_tai') $$,
  '23505', null, 'Mã nhân viên AI trùng bị từ chối');
select throws_ok(
  $$ select public.ai_agent_create('MÃ SAI', 'Sai mã', 'dieu_hanh_van_tai') $$,
  '22023', null, 'Mã nhân viên AI sai định dạng bị từ chối');
select throws_ok(
  $$ select public.ai_agent_create('vi_tri_sai', 'Vị trí sai', 'khong_co_vi_tri_nay') $$,
  '22023', null, 'Vị trí nghiệp vụ không tồn tại bị từ chối');
select throws_ok(
  $$ select public.ai_agent_create('thieu_vt', 'Thiếu vị trí', null) $$,
  '22023', null, 'Tạo nhân viên AI không có vị trí bị từ chối');

-- Nghiệp vụ nằm ngoài danh mục của vị trí
select throws_ok(
  $$ select public.ai_agent_create('ngoai_pham_vi', 'Ngoài phạm vi', 'quan_ly_phuong_tien', array['cash.read']) $$,
  '22023', null, 'Cấp nghiệp vụ ngoài danh mục của vị trí bị từ chối');

-- ------------------------------------------------------------------ 3. Chặn nâng quyền: không cấp được quyền mình không có
-- Vị trí "AI nhân sự" cần staff.read/staff.update. Chủ A có (owner có toàn quyền).
-- b4 (ai_quan_ly_xe) KHÔNG có staff.* nên không được cấp vị trí nhân sự.
select lives_ok(
  $$ select public.ai_agent_create('nhan_su_a1', 'Nhân sự A1', 'nhan_su') $$,
  'Chủ A (toàn quyền) cấp được vị trí nhân sự');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b4","role":"authenticated"}';
select throws_ok(
  $$ select public.ai_agent_create('nhan_su_b4', 'Nhân sự b4', 'nhan_su') $$,
  '42501', null, 'Người KHÔNG có staff.* không cấp được nghiệp vụ nhân sự (chặn nâng quyền)');
select lives_ok(
  $$ select public.ai_agent_create('ql_xe_b4', 'Quản lý xe b4', 'quan_ly_phuong_tien') $$,
  'Người CÓ vehicle.* tạo được nhân viên AI quản lý xe');

-- ------------------------------------------------------------------ 4. Bật / thu hồi / gỡ thu hồi
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(
  $$ select public.ai_agent_set_status((select id from public.ai_agents where code = 'dieu_hanh_a1'), 'hoat_dong') $$,
  'Chủ A bật hoạt động nhân viên AI');
select ok(
  app.ai_agent_can((select id from public.ai_agents where code = 'dieu_hanh_a1'), 'trip.read'),
  'Nhân viên AI đang hoạt động thì dùng được nghiệp vụ đã cấp');
select ok(
  not app.ai_agent_can((select id from public.ai_agents where code = 'dieu_hanh_a1'), 'cash.read'),
  'Không dùng được nghiệp vụ chưa cấp');

select throws_ok(
  $$ select public.ai_agent_revoke((select id from public.ai_agents where code = 'dieu_hanh_a1'), 'ab') $$,
  '22023', null, 'Thu hồi không đủ lý do bị từ chối');
select lives_ok(
  $$ select public.ai_agent_revoke((select id from public.ai_agents where code = 'dieu_hanh_a1'), 'Chuyển sang quy trình mới') $$,
  'Chủ A thu hồi được quyền nhân viên AI');
select is(
  (select status from public.ai_agents where code = 'dieu_hanh_a1'), 'thu_hoi', 'Trạng thái chuyển sang thu hồi');
select is(
  (select capabilities from public.ai_agents where code = 'dieu_hanh_a1'), '{}'::text[],
  'Thu hồi xoá sạch nghiệp vụ của nhân viên AI');
select isnt(
  (select revoked_at from public.ai_agents where code = 'dieu_hanh_a1'), null, 'Ghi thời điểm thu hồi');
select ok(
  not app.ai_agent_can((select id from public.ai_agents where code = 'dieu_hanh_a1'), 'trip.read'),
  'Sau khi thu hồi, nhân viên AI KHÔNG dùng được nghiệp vụ nào');

-- Đã thu hồi thì không bật lại bằng RPC cũ
select throws_ok(
  $$ select public.ai_agent_set_status((select id from public.ai_agents where code = 'dieu_hanh_a1'), 'hoat_dong') $$,
  '22023', null, 'Nhân viên AI bị thu hồi không bật lại được nếu chưa gỡ thu hồi');
select throws_ok(
  $$ select public.ai_agent_set_capabilities((select id from public.ai_agents where code = 'dieu_hanh_a1'), array['cash.read']) $$,
  '22023', null, 'Nhân viên AI bị thu hồi không đổi được nghiệp vụ');
select throws_ok(
  $$ select public.ai_agent_revoke((select id from public.ai_agents where code = 'dieu_hanh_a1'), 'Thu hồi lần hai') $$,
  'P0002', null, 'Thu hồi hai lần bị từ chối');

-- Gỡ thu hồi: quay về tạm dừng, phải kích hoạt lại thủ công
select lives_ok(
  $$ select public.ai_agent_restore((select id from public.ai_agents where code = 'dieu_hanh_a1')) $$,
  'Chủ A gỡ được thu hồi quyền nhân viên AI');
select is(
  (select status from public.ai_agents where code = 'dieu_hanh_a1'), 'tam_dung',
  'Sau khi gỡ thu hồi, nhân viên AI ở trạng thái tạm dừng (không tự chạy)');
select isnt(
  (select capabilities from public.ai_agents where code = 'dieu_hanh_a1'), '{}'::text[],
  'Gỡ thu hồi khôi phục nghiệp vụ theo vị trí');
select ok(
  not app.ai_agent_can((select id from public.ai_agents where code = 'dieu_hanh_a1'), 'trip.read'),
  'Đang tạm dừng thì vẫn không dùng được nghiệp vụ');

-- ------------------------------------------------------------------ 5. Cập nhật nghiệp vụ trong phạm vi vị trí
select lives_ok(
  $$ select public.ai_agent_set_capabilities((select id from public.ai_agents where code = 'dieu_hanh_a1'), array['trip.read']) $$,
  'Thu hẹp nghiệp vụ trong phạm vi vị trí được phép');
select is(
  (select capabilities from public.ai_agents where code = 'dieu_hanh_a1'), array['trip.read'],
  'Nghiệp vụ đã được cập nhật đúng');
select throws_ok(
  $$ select public.ai_agent_set_capabilities((select id from public.ai_agents where code = 'dieu_hanh_a1'), array['cash.reconcile']) $$,
  '22023', null, 'Không mở rộng được nghiệp vụ ngoài vị trí');

-- ------------------------------------------------------------------ 6. Mặc định từ chối theo vai trò
-- reset role đưa về quyền quản trị của tiến trình; PHẢI vào lại vai authenticated
-- thì RLS và kiểm quyền mới có hiệu lực.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select isnt(public.ai_workforce_agent_contracts(), null, 'Người có ai.use đọc được hợp đồng nhân viên AI');
select throws_ok(
  $$ select public.ai_agent_create('khong_duoc', 'Không được phép', 'dieu_hanh_van_tai') $$,
  '42501', null, 'ai.use KHÔNG tạo được nhân viên AI');
select throws_ok(
  $$ select public.ai_agent_revoke((select id from public.ai_agents limit 1), 'Trái quyền') $$,
  '42501', null, 'ai.use KHÔNG thu hồi được quyền');
select throws_ok(
  $$ select public.ai_agent_set_capabilities((select id from public.ai_agents limit 1), array['trip.read']) $$,
  '42501', null, 'ai.use KHÔNG đổi được nghiệp vụ');

-- ------------------------------------------------------------------ 7. Cách ly chéo nhà xe
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is(
  jsonb_array_length(public.ai_workforce_agent_contracts()), 0,
  'Chủ B KHÔNG thấy nhân viên AI của nhà xe A');
select is((select count(*)::int from public.ai_agents), 0::int,
  'RLS: đọc thẳng bảng ai_agents không thấy dữ liệu nhà xe A');
-- Cùng mã nhưng khác nhà xe phải tạo được: khoá duy nhất là (tenant_id, code)
select lives_ok(
  $$ select public.ai_agent_create('dieu_hanh_b1', 'Điều hành của B', 'dieu_hanh_van_tai') $$,
  'Nhà xe B tạo được nhân viên AI trùng mã với nhà xe A (đúng thiết kế đa nhà xe)');

-- Chéo nhà xe bằng UUID thật của A
reset role;
select set_config('t27.agent_a', (select id::text from public.ai_agents
  where tenant_id = (select id from public.tenants where code = 'p27-a') order by created_at limit 1), true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select throws_ok(
  format($$ select public.ai_agent_revoke(%L::uuid, 'Thu hồi chéo nhà xe') $$, current_setting('t27.agent_a')),
  'P0002', null, 'Chủ B KHÔNG thu hồi được quyền nhân viên AI của A');
select throws_ok(
  format($$ select public.ai_agent_set_capabilities(%L::uuid, array['trip.read']) $$, current_setting('t27.agent_a')),
  'P0002', null, 'Chủ B KHÔNG đổi được nghiệp vụ nhân viên AI của A');
select throws_ok(
  format($$ select public.ai_agent_set_status(%L::uuid, 'tam_dung') $$, current_setting('t27.agent_a')),
  'P0002', null, 'Chủ B KHÔNG đổi được trạng thái nhân viên AI của A');
select ok(
  not app.ai_agent_can(current_setting('t27.agent_a')::uuid, 'trip.read'),
  'app.ai_agent_can trả false với nhân viên AI của nhà xe khác');

-- ------------------------------------------------------------------ 8. Ghi trực tiếp vẫn bị chặn
select throws_ok(
  $$ insert into public.ai_agents (code, name, role, capabilities) values ('lac', 'Lạc', 'X', array['trip.read']) $$,
  '42501', null, 'Trình duyệt không chèn trực tiếp được nhân viên AI');
select throws_ok(
  $$ update public.ai_agents set capabilities = array['cash.read'] $$,
  '42501', null, 'Trình duyệt không sửa trực tiếp được nghiệp vụ');

-- ------------------------------------------------------------------ 9. Trigger ràng buộc nghiệp vụ vẫn chạy với service_role
set local role service_role;
select throws_ok(
  $$ insert into public.ai_agents (tenant_id, code, name, role, capabilities)
     values ((select id from public.tenants where code = 'p27-a'), 'sai_cap', 'Sai nghiệp vụ', 'X',
             array['khong_ton_tai']) $$,
  '22023', null, 'Trigger chặn nghiệp vụ không tồn tại kể cả với service_role');
select throws_ok(
  $$ update public.ai_agents set tenant_id = (select id from public.tenants where code = 'p27-b')
      where tenant_id = (select id from public.tenants where code = 'p27-a') $$,
  '42501', null, 'Trigger chặn đổi nhà xe của nhân viên AI');

select * from finish();
rollback;
