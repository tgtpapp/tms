-- TMS AI Backend Phase 02.4 — behavior tests with real authenticated JWT claims.
-- Covers two-tenant isolation, least-privilege actions, self-approval, and immutable logs.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Two tenants and users with deliberately different permission sets.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'platform@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'owner-a@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'admin-a@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'viewer-a@test.local'),
  ('00000000-0000-0000-0000-0000000000b4', 'assigner-a@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'owner-b@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Bootstrap platform admin');
select lives_ok($$ select public.create_tenant('ai-test-a', 'AI Test A') $$, 'Create tenant A');
select lives_ok($$ select public.create_tenant('ai-test-b', 'AI Test B') $$, 'Create tenant B');
reset role;

select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'ai-test-a'), '0900001001', 'Owner A', 'owner') $$, 'Register owner A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b2', (select id from public.tenants where code = 'ai-test-a'), '0900001002', 'Admin A', 'admin') $$, 'Register admin A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b3', (select id from public.tenants where code = 'ai-test-a'), '0900001003', 'Viewer A', 'driver') $$, 'Register viewer A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b4', (select id from public.tenants where code = 'ai-test-a'), '0900001004', 'Assigner A', 'driver') $$, 'Register assigner A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'ai-test-b'), '0900002001', 'Owner B', 'owner') $$, 'Register owner B');

-- Custom roles prove that view, assignment, and approval are independent capabilities.
insert into public.roles (tenant_id, code, name)
select id, 'ai_view_only', 'AI view only' from public.tenants where code = 'ai-test-a';
insert into public.roles (tenant_id, code, name)
select id, 'ai_assign_no_approve', 'AI assign without approval' from public.tenants where code = 'ai-test-a';
insert into public.role_permissions (tenant_id, role_id, permission_code)
select t.id, r.id, 'ai.use' from public.tenants t
join public.roles r on r.tenant_id = t.id and r.code = 'ai_view_only'
where t.code = 'ai-test-a';
insert into public.role_permissions (tenant_id, role_id, permission_code)
select t.id, r.id, p.code from public.tenants t
join public.roles r on r.tenant_id = t.id and r.code = 'ai_assign_no_approve'
cross join public.permissions p
where t.code = 'ai-test-a' and p.code in ('ai.use', 'ai.agent.edit', 'ai.task.assign');
insert into public.user_roles (tenant_id, user_id, role_id, scope_type)
select t.id, '00000000-0000-0000-0000-0000000000b3', r.id, 'tenant'
from public.tenants t join public.roles r on r.tenant_id = t.id and r.code = 'ai_view_only'
where t.code = 'ai-test-a';
insert into public.user_roles (tenant_id, user_id, role_id, scope_type)
select t.id, '00000000-0000-0000-0000-0000000000b4', r.id, 'tenant'
from public.tenants t join public.roles r on r.tenant_id = t.id and r.code = 'ai_assign_no_approve'
where t.code = 'ai-test-a';

-- Seed test records as trusted server role; browser cannot write these tables directly.
set local role service_role;
insert into public.ai_agents (id, tenant_id, code, name, role, status, scope) values
  ('10000000-0000-0000-0000-0000000000a1', (select id from public.tenants where code='ai-test-a'), 'agent_a', 'Agent A', 'Điều phối', 'hoat_dong', array['dieu_phoi']),
  ('10000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code='ai-test-b'), 'agent_b', 'Agent B', 'Điều phối', 'hoat_dong', array['dieu_phoi']);
insert into public.ai_tasks (id, tenant_id, agent_id, title, status, created_by) values
  ('20000000-0000-0000-0000-0000000000a1', (select id from public.tenants where code='ai-test-a'), '10000000-0000-0000-0000-0000000000a1', 'Task A', 'cho_giao', '00000000-0000-0000-0000-0000000000b1'),
  ('20000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code='ai-test-b'), '10000000-0000-0000-0000-0000000000b1', 'Task B', 'cho_giao', '00000000-0000-0000-0000-0000000000c1');
insert into public.ai_approvals (id, tenant_id, agent_id, task_id, action, requested_by) values
  ('30000000-0000-0000-0000-0000000000a1', (select id from public.tenants where code='ai-test-a'), '10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'Self approval test', '00000000-0000-0000-0000-0000000000b1'),
  ('30000000-0000-0000-0000-0000000000a2', (select id from public.tenants where code='ai-test-a'), '10000000-0000-0000-0000-0000000000a1', null, 'Approval by another user', '00000000-0000-0000-0000-0000000000b1'),
  ('30000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code='ai-test-b'), '10000000-0000-0000-0000-0000000000b1', '20000000-0000-0000-0000-0000000000b1', 'Tenant B approval', '00000000-0000-0000-0000-0000000000c1');
insert into public.ai_activity_log (tenant_id, agent_id, task_id, message, actor_id)
values ((select id from public.tenants where code='ai-test-a'), '10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'Seed activity A', '00000000-0000-0000-0000-0000000000b1');
reset role;

-- Owner A: sees only tenant A; can manage within tenant A.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.ai_agents), 1, 'Owner A reads only tenant A agents');
select is((select count(*)::int from public.ai_tasks), 1, 'Owner A reads only tenant A tasks');
select is((select count(*)::int from public.ai_approvals), 2, 'Owner A reads only tenant A approvals');
select lives_ok($$ select public.ai_agent_set_status('10000000-0000-0000-0000-0000000000a1', 'tam_dung') $$, 'Owner A can change own agent status');
select lives_ok($$ select public.ai_agent_set_status('10000000-0000-0000-0000-0000000000a1', 'hoat_dong') $$, 'Owner A can reactivate own agent');
select lives_ok($$ select public.ai_task_assign('10000000-0000-0000-0000-0000000000a1', 'Task created by owner A', array['dieu_phoi']) $$, 'Owner A can assign task');
select throws_ok($$ select public.ai_approval_decide('30000000-0000-0000-0000-0000000000a1', true, 'self') $$,
  '42501', null, 'Requester cannot approve own approval');
reset role;

-- Viewer with ai.use only: can read tenant A but every write RPC is denied.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select is((select count(*)::int from public.ai_agents), 1, 'Viewer A can read tenant A agents');
select throws_ok($$ select public.ai_agent_set_status('10000000-0000-0000-0000-0000000000a1', 'tam_dung') $$, '42501', null, 'ai.use alone cannot edit agent');
select throws_ok($$ select public.ai_task_assign('10000000-0000-0000-0000-0000000000a1', 'Denied task', null) $$, '42501', null, 'ai.use alone cannot assign task');
select throws_ok($$ select public.ai_task_cancel('20000000-0000-0000-0000-0000000000a1', 'Denied cancel') $$, '42501', null, 'ai.use alone cannot cancel task');
select throws_ok($$ select public.ai_approval_decide('30000000-0000-0000-0000-0000000000a2', true, 'Denied approval') $$, '42501', null, 'ai.use alone cannot approve');
select throws_ok($$ insert into public.ai_agents (code, name, role) values ('direct_write', 'Direct write', 'Role') $$, '42501', null, 'Browser cannot insert directly into ai_agents');
select throws_ok($$ update public.ai_activity_log set message = 'tampered' $$, '42501', null, 'Browser cannot update activity log');
select throws_ok($$ delete from public.ai_activity_log $$, '42501', null, 'Browser cannot delete activity log');
reset role;

-- Assigner has ai.agent.edit + ai.task.assign but deliberately lacks ai.task.approve.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b4","role":"authenticated"}';
select lives_ok($$ select public.ai_agent_set_status('10000000-0000-0000-0000-0000000000a1', 'tam_dung') $$, 'Assigner can edit agent status');
select lives_ok($$ select public.ai_agent_set_status('10000000-0000-0000-0000-0000000000a1', 'hoat_dong') $$, 'Assigner can reactivate agent');
select lives_ok($$ select public.ai_task_assign('10000000-0000-0000-0000-0000000000a1', 'Task by assigner', null) $$, 'Assigner can assign task');
select throws_ok($$ select public.ai_approval_decide('30000000-0000-0000-0000-0000000000a2', true, 'No approval permission') $$,
  '42501', null, 'Assigner without ai.task.approve cannot approve');
reset role;

-- Admin A can approve another user's request; finished_at is set on cancellation.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select lives_ok($$ select public.ai_approval_decide('30000000-0000-0000-0000-0000000000a2', true, 'Approved by admin A') $$, 'Admin A can approve another user request');
select is((select status from public.ai_approvals where id='30000000-0000-0000-0000-0000000000a2'), 'da_duyet', 'Approval status is updated');
select is((select decided_by from public.ai_approvals where id='30000000-0000-0000-0000-0000000000a2'), '00000000-0000-0000-0000-0000000000b2'::uuid, 'Approval records authenticated decider');
select lives_ok($$ select public.ai_task_cancel('20000000-0000-0000-0000-0000000000a1', 'Cancelled by admin A') $$, 'Admin A can cancel tenant A task');
select isnt((select finished_at from public.ai_tasks where id='20000000-0000-0000-0000-0000000000a1'), null, 'Cancellation sets finished_at');
reset role;

-- Tenant B cannot read or mutate tenant A records even when given valid UUIDs.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.ai_agents), 1, 'Owner B reads only tenant B agents');
select is((select count(*)::int from public.ai_tasks), 1, 'Owner B reads only tenant B tasks');
select is((select count(*)::int from public.ai_approvals), 1, 'Owner B reads only tenant B approvals');
select throws_ok($$ select public.ai_agent_set_status('10000000-0000-0000-0000-0000000000a1', 'tam_dung') $$, 'P0002', null, 'Tenant B cannot edit tenant A agent');
select throws_ok($$ select public.ai_task_assign('10000000-0000-0000-0000-0000000000a1', 'Cross tenant task', null) $$, 'P0002', null, 'Tenant B cannot assign task to tenant A agent');
select throws_ok($$ select public.ai_task_cancel('20000000-0000-0000-0000-0000000000a1', 'Cross tenant cancel') $$, 'P0002', null, 'Tenant B cannot cancel tenant A task');
select throws_ok($$ select public.ai_approval_decide('30000000-0000-0000-0000-0000000000a2', true, 'Cross tenant approve') $$, 'P0002', null, 'Tenant B cannot decide tenant A approval');
select throws_ok($$ insert into public.ai_tasks (agent_id, title) values ('10000000-0000-0000-0000-0000000000a1', 'Direct cross-tenant insert') $$, '42501', null, 'Browser cannot insert cross-tenant task');
reset role;

-- Trusted service role also cannot rewrite append-only activity history.
set local role service_role;
select throws_ok($$ update public.ai_activity_log set message = 'tampered by service' $$, '42501', null, 'Immutable trigger blocks service_role UPDATE');
select throws_ok($$ delete from public.ai_activity_log $$, '42501', null, 'Immutable trigger blocks service_role DELETE');
reset role;

select * from finish();
rollback;
