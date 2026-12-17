-- TMS AI Phase 02.6 — Agent Execution Worker database contract.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d0', 'platform-a26@test.local'),
  ('00000000-0000-0000-0000-0000000000d1', 'owner-a26@test.local'),
  ('00000000-0000-0000-0000-0000000000d2', 'owner-b26@test.local'),
  ('00000000-0000-0000-0000-0000000000d3', 'dispatch-limited26@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d0","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo platform');
select lives_ok($$ select public.create_tenant('p26-a', 'Nhà xe A 02.6') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('p26-b', 'Nhà xe B 02.6') $$, 'Tạo nhà xe B');
reset role;

select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000d1', (select id from public.tenants where code='p26-a'), '0900002601', 'Chủ A', 'owner') $$, 'Đăng ký chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000d2', (select id from public.tenants where code='p26-b'), '0900002602', 'Chủ B', 'owner')$$, 'Đăng ký chủ B');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000d3', (select id from public.tenants where code='p26-a'), '0900002603', 'Điều phối giới hạn', 'driver')$$, 'Đăng ký điều phối giới hạn');
insert into public.roles (tenant_id, code, name)
select id, 'ai_dieu_phoi_han_che', 'Điều phối chỉ xem chuyến' from public.tenants where code='p26-a';
insert into public.role_permissions (tenant_id, role_id, permission_code)
select t.id, r.id, p.code
  from public.tenants t
  join public.roles r on r.tenant_id=t.id and r.code='ai_dieu_phoi_han_che'
  join public.permissions p on p.code in ('ai.use','ai.task.assign','trip.view')
 where t.code='p26-a';
insert into public.user_roles (tenant_id, user_id, role_id, scope_type)
select t.id, '00000000-0000-0000-0000-0000000000d3', r.id, 'tenant'
  from public.tenants t
  join public.roles r on r.tenant_id=t.id and r.code='ai_dieu_phoi_han_che'
 where t.code='p26-a';

-- Chủ A tạo hai nhân viên AI: một chỉ đọc và một có nghiệp vụ ghi cần duyệt.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select set_config('p26.tenant', (select id::text from public.tenants where code='p26-a'), true);
select set_config('p26.agent_read', (public.ai_agent_create('p26_read', 'AI Điều hành', 'dieu_hanh_van_tai')->>'id'), true);
select lives_ok(
  format($$ select public.ai_agent_set_status(%L::uuid, 'hoat_dong') $$, current_setting('p26.agent_read')),
  'Kích hoạt AI chỉ đọc');
select set_config('p26.agent_write', (public.ai_agent_create('p26_dispatch', 'AI Điều phối', 'dieu_phoi_xe_lai')->>'id'), true);
select lives_ok(
  format($$ select public.ai_agent_set_status(%L::uuid, 'hoat_dong') $$, current_setting('p26.agent_write')),
  'Kích hoạt AI điều phối');

-- Tạo task đọc và xác minh bằng JWT chủ A.
select set_config('p26.task_success',
  (public.ai_task_assign(current_setting('p26.agent_read')::uuid, 'Tổng hợp tình hình chuyến hôm nay')->>'id'), true);
select lives_ok(
  format($$ select public.ai_task_worker_authorize(%L::uuid) $$, current_setting('p26.task_success')),
  'Người có quyền và đúng tenant được authorize task');
select set_config('p26.task_out_of_scope',
  (public.ai_task_assign(current_setting('p26.agent_read')::uuid, 'Yêu cầu ngoài phạm vi')->>'id'), true);
reset role;
set local role service_role;
update public.ai_tasks
   set scope = array['vehicle.maintain']
 where id = current_setting('p26.task_out_of_scope')::uuid;
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select throws_ok(
  format($$ select public.ai_task_worker_authorize(%L::uuid)$$, current_setting('p26.task_out_of_scope')),
  '42501', null, 'Agent không thể thực thi capability chưa được cấp');
select is(
  (public.ai_task_worker_authorize(current_setting('p26.task_success')::uuid)->>'tenant_id'),
  current_setting('p26.tenant'), 'Authorize chỉ trả tenant của phiên đăng nhập');

-- Người giao có ít quyền hơn agent: mặc định chỉ nhận đúng capability đọc được phép.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d3","role":"authenticated"}';
select is(
  (public.ai_task_worker_authorize(current_setting('p26.task_success')::uuid)->'capabilities'),
  '["dispatch.read","trip.read"]'::jsonb,
  'Mặc định chỉ cấp capability đọc mà người gọi có quyền; không yêu cầu toàn bộ quyền của agent');

-- Chủ B không thể authorize task của A.
reset role;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated"}';
select throws_ok(
  format($$ select public.ai_task_worker_authorize(%L::uuid) $$, current_setting('p26.task_success')),
  'P0002', null, 'Không thể authorize task chéo tenant');

-- Service role chỉ: claim -> start -> heartbeat -> succeed.
set local role service_role;
select ok(not has_function_privilege('authenticated', 'public.ai_task_worker_claim(uuid,uuid,text)', 'EXECUTE'),
  'Authenticated không gọi trực tiếp được RPC claim nội bộ');
select ok(not has_function_privilege('anon', 'public.ai_task_worker_succeed(uuid,uuid,uuid,jsonb,boolean,text,text)', 'EXECUTE'),
  'Anon không gọi được RPC hoàn tất nội bộ');
select set_config('p26.token_success',
  (public.ai_task_worker_claim(current_setting('p26.tenant')::uuid, current_setting('p26.task_success')::uuid, 'test-worker-1')->>'claim_token'), true);
select is(
  (public.ai_task_worker_claim(current_setting('p26.tenant')::uuid, current_setting('p26.task_success')::uuid, 'duplicate-worker')->>'reason'),
  'already_claimed', 'Hai Worker không thể claim trùng một lease còn hiệu lực');
select ok(has_function_privilege('service_role', 'public.ai_task_worker_claim(uuid,uuid,text)', 'EXECUTE'),
  'Service role có quyền gọi RPC claim nội bộ');
select is(
  (public.ai_task_worker_start(current_setting('p26.tenant')::uuid, current_setting('p26.task_success')::uuid, current_setting('p26.token_success')::uuid))::text,
  'true', 'Worker claim hợp lệ chuyển sang running');
select is(
  (public.ai_task_worker_heartbeat(current_setting('p26.tenant')::uuid, current_setting('p26.task_success')::uuid, current_setting('p26.token_success')::uuid, 60))::text,
  'true', 'Heartbeat cập nhật tiến độ');
select is(
  (public.ai_task_worker_succeed(current_setting('p26.tenant')::uuid, current_setting('p26.task_success')::uuid, current_setting('p26.token_success')::uuid,
    '{"reply":"Báo cáo đã tổng hợp","execution_mode":"read_only_assistance"}'::jsonb)->>'succeeded'),
  'true', 'Worker lưu kết quả thật');
select is(
  (select status from public.ai_tasks where id=current_setting('p26.task_success')::uuid),
  'xong', 'Task hoàn tất theo trạng thái UI cũ');
select is(
  (select execution_state from public.ai_tasks where id=current_setting('p26.task_success')::uuid),
  'succeeded', 'Execution state chuyển succeeded');
select is(
  (select progress from public.ai_tasks where id=current_setting('p26.task_success')::uuid),
  100, 'Task hoàn tất ở 100 phần trăm');
select is(
  (select attempt_count from public.ai_tasks where id=current_setting('p26.task_success')::uuid),
  1, 'Claim tăng attempt count đúng một lần');

-- Lease hết hạn được reclaim; token cũ không còn quyền ghi kết quả.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select set_config('p26.task_lease',
  (public.ai_task_assign(current_setting('p26.agent_read')::uuid, 'Kiểm tra reclaim lease')->>'id'), true);
reset role;
set local role service_role;
select set_config('p26.token_lease_old',
  (public.ai_task_worker_claim(current_setting('p26.tenant')::uuid, current_setting('p26.task_lease')::uuid, 'test-worker-old')->>'claim_token'), true);
update public.ai_tasks set lease_expires_at = now() - interval '1 second'
 where id=current_setting('p26.task_lease')::uuid;
select set_config('p26.token_lease_new',
  (public.ai_task_worker_claim(current_setting('p26.tenant')::uuid, current_setting('p26.task_lease')::uuid, 'test-worker-new')->>'claim_token'), true);
select is(
  (public.ai_task_worker_start(current_setting('p26.tenant')::uuid, current_setting('p26.task_lease')::uuid, current_setting('p26.token_lease_old')::uuid))::text,
  'false', 'Token lease cũ bị vô hiệu sau reclaim');
select is(
  (public.ai_task_worker_start(current_setting('p26.tenant')::uuid, current_setting('p26.task_lease')::uuid, current_setting('p26.token_lease_new')::uuid))::text,
  'true', 'Worker mới nhận được lease đã hết hạn');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok(
  format($$ select public.ai_task_cancel(%L::uuid, 'Hủy trong khi Worker đang chạy') $$, current_setting('p26.task_lease')),
  'Người quản lý hủy được task đang chạy');
reset role;
set local role service_role;
select is(
  (select execution_state from public.ai_tasks where id=current_setting('p26.task_lease')::uuid),
  'cancelled', 'Hủy task đang chạy đồng bộ worker state');
select is(
  (select claim_token from public.ai_tasks where id=current_setting('p26.task_lease')::uuid)::text,
  null, 'Hủy task đang chạy vô hiệu hóa claim token');
select throws_ok(
  format($$ select public.ai_task_worker_succeed(current_setting('p26.tenant')::uuid, %L::uuid, %L::uuid, '{"reply":"late"}'::jsonb) $$,
    current_setting('p26.task_lease'), current_setting('p26.token_lease_new')),
  'P0002', null, 'Worker cũ không thể ghi kết quả sau khi task đã hủy');

-- Tạm dừng agent trong khi chạy: Worker không được commit kết quả sau khi trạng thái đổi.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select set_config('p26.task_paused',
  (public.ai_task_assign(current_setting('p26.agent_read')::uuid, 'Kiểm tra tạm dừng agent')->>'id'), true);
reset role;
set local role service_role;
select set_config('p26.token_paused',
  (public.ai_task_worker_claim(current_setting('p26.tenant')::uuid, current_setting('p26.task_paused')::uuid, 'test-worker-paused')->>'claim_token'), true);
select public.ai_task_worker_start(current_setting('p26.tenant')::uuid, current_setting('p26.task_paused')::uuid, current_setting('p26.token_paused')::uuid);
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok(
  format($$ select public.ai_agent_set_status(%L::uuid, 'tam_dung') $$, current_setting('p26.agent_read')),
  'Quản lý tạm dừng được agent đang chạy');
reset role;
set local role service_role;
select throws_ok(
  format($$ select public.ai_task_worker_succeed(current_setting('p26.tenant')::uuid, %L::uuid, %L::uuid, '{"reply":"late"}'::jsonb) $$,
    current_setting('p26.task_paused'), current_setting('p26.token_paused')),
  'P0002', null, 'Agent đã tạm dừng không thể ghi kết quả');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok(
  format($$ select public.ai_agent_set_status(%L::uuid, 'hoat_dong') $$, current_setting('p26.agent_read')),
  'Quản lý kích hoạt lại agent sau kiểm thử');

-- Task có capability ghi phải tạo approval, nhưng không tự chạy thao tác ghi.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select set_config('p26.task_approval',
  (public.ai_task_assign(current_setting('p26.agent_write')::uuid, 'Điều phối xe cho chuyến', array['dispatch.assign'])->>'id'), true);
reset role;
set local role service_role;
select set_config('p26.token_approval',
  (public.ai_task_worker_claim(current_setting('p26.tenant')::uuid, current_setting('p26.task_approval')::uuid, 'test-worker-2')->>'claim_token'), true);
select lives_ok(
  $$ select public.ai_task_worker_start(current_setting('p26.tenant')::uuid, current_setting('p26.task_approval')::uuid, current_setting('p26.token_approval')::uuid) $$,
  'Task có nghiệp vụ ghi bắt đầu được');
select is(
  (public.ai_task_worker_succeed(current_setting('p26.tenant')::uuid, current_setting('p26.task_approval')::uuid, current_setting('p26.token_approval')::uuid,
    '{"reply":"Đề xuất xếp xe; chưa thay đổi dữ liệu","execution_mode":"proposal_requires_human_review"}'::jsonb,
    true, 'Xem xét đề xuất điều phối xe', 'AI chưa thực hiện thay đổi dữ liệu') ->>'succeeded'),
  'true', 'Worker lưu bản đề xuất và không tự thực hiện');
select is(
  (select count(*)::int from public.ai_approvals where task_id=current_setting('p26.task_approval')::uuid and status='cho_duyet'),
  1, 'Có đúng một yêu cầu phê duyệt cho đề xuất ghi');
select is(
  (select requested_by from public.ai_approvals where task_id=current_setting('p26.task_approval')::uuid),
  '00000000-0000-0000-0000-0000000000d1'::uuid, 'Yêu cầu phê duyệt gắn với người giao task');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok(format($$ select public.ai_task_cancel(%L::uuid,'Human cancellation') $$,current_setting('p26.task_approval')),'Standalone pending proposal can be cancelled');
select is((select status from public.ai_approvals where task_id=current_setting('p26.task_approval')::uuid),'het_han','Standalone cancellation expires pending approval');

-- Failure retry: retryable lỗi quay về queue; non-retryable lỗi kết thúc.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select set_config('p26.task_retry',
  (public.ai_task_assign(current_setting('p26.agent_read')::uuid, 'Kiểm tra retry worker')->>'id'), true);
reset role;
set local role service_role;
select set_config('p26.token_retry1',
  (public.ai_task_worker_claim(current_setting('p26.tenant')::uuid, current_setting('p26.task_retry')::uuid, 'test-worker-3')->>'claim_token'), true);
select public.ai_task_worker_start(current_setting('p26.tenant')::uuid, current_setting('p26.task_retry')::uuid, current_setting('p26.token_retry1')::uuid);
select is(
  (public.ai_task_worker_fail(current_setting('p26.tenant')::uuid, current_setting('p26.task_retry')::uuid, current_setting('p26.token_retry1')::uuid, 'Tạm thời quá tải', true)->>'retry_scheduled'),
  'true', 'Lỗi tạm thời được xếp retry');
select is(
  (select execution_state from public.ai_tasks where id=current_setting('p26.task_retry')::uuid),
  'queued', 'Retry đưa task về queue');
select is(
  (select progress from public.ai_tasks where id=current_setting('p26.task_retry')::uuid),
  0, 'Retry đặt lại tiến độ để không giữ số phần trăm cũ');
select ok(
  (select retry_after > now() from public.ai_tasks where id=current_setting('p26.task_retry')::uuid),
  'Retry có backoff trước khi chạy lại');
update public.ai_tasks set retry_after = now() - interval '1 second' where id=current_setting('p26.task_retry')::uuid;
select set_config('p26.token_retry2',
  (public.ai_task_worker_claim(current_setting('p26.tenant')::uuid, current_setting('p26.task_retry')::uuid, 'test-worker-4')->>'claim_token'), true);
select public.ai_task_worker_start(current_setting('p26.tenant')::uuid, current_setting('p26.task_retry')::uuid, current_setting('p26.token_retry2')::uuid);
select is(
  (public.ai_task_worker_fail(current_setting('p26.tenant')::uuid, current_setting('p26.task_retry')::uuid, current_setting('p26.token_retry2')::uuid, 'Lỗi cấu hình', false)->>'retry_scheduled'),
  'false', 'Lỗi không retry kết thúc task');
select is(
  (select execution_state from public.ai_tasks where id=current_setting('p26.task_retry')::uuid),
  'failed', 'Task lỗi chuyển failed');
select is(
  (select status from public.ai_tasks where id=current_setting('p26.task_retry')::uuid),
  'loi', 'Task lỗi giữ trạng thái tương thích UI');

-- Cancel via existing RPC synchronizes worker state and invalidates the lease.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select set_config('p26.task_cancel',
  (public.ai_task_assign(current_setting('p26.agent_read')::uuid, 'Dừng nhiệm vụ kiểm thử')->>'id'), true);
select lives_ok(
  format($$ select public.ai_task_cancel(%L::uuid, 'Người quản lý dừng') $$, current_setting('p26.task_cancel')),
  'Người quản lý hủy được task');
select is(
  (select execution_state from public.ai_tasks where id=current_setting('p26.task_cancel')::uuid),
  'cancelled', 'Trigger đồng bộ hủy task vào worker state');

select * from finish();
rollback;
