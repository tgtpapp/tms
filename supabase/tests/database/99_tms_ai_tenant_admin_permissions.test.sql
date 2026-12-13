-- TMS AI tenant-admin permissions: runtime authorization and isolation tests.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'platform@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'owner-a@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'admin-a@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'staff-a@test.local'),
  ('00000000-0000-0000-0000-0000000000b4', 'branch-owner-a@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'owner-b@test.local'),
  ('00000000-0000-0000-0000-0000000000c2', 'staff-b@test.local');

-- Provision two isolated tenants through the normal platform bootstrap path.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Bootstrap platform admin');
select lives_ok($$ select public.create_tenant('ai-tenant-a', 'AI Tenant A') $$, 'Create tenant A');
select lives_ok($$ select public.create_tenant('ai-tenant-b', 'AI Tenant B') $$, 'Create tenant B');
reset role;

select lives_ok($$ select public.svc_register_app_user(
  '00000000-0000-0000-0000-0000000000b1',
  (select id from public.tenants where code='ai-tenant-a'),
  '0900000101','Owner A','owner') $$, 'Register active tenant A owner');
select lives_ok($$ select public.svc_register_app_user(
  '00000000-0000-0000-0000-0000000000b2',
  (select id from public.tenants where code='ai-tenant-a'),
  '0900000102','Admin A','admin') $$, 'Register active tenant A admin');
select lives_ok($$ select public.svc_register_app_user(
  '00000000-0000-0000-0000-0000000000b3',
  (select id from public.tenants where code='ai-tenant-a'),
  '0900000103','Staff A',null) $$, 'Register ordinary tenant A user');
select lives_ok($$ select public.svc_register_app_user(
  '00000000-0000-0000-0000-0000000000b4',
  (select id from public.tenants where code='ai-tenant-a'),
  '0900000104','Branch scoped owner A',null) $$, 'Register branch-scoped user');
select lives_ok($$ select public.svc_register_app_user(
  '00000000-0000-0000-0000-0000000000c1',
  (select id from public.tenants where code='ai-tenant-b'),
  '0900000201','Owner B','owner') $$, 'Register active tenant B owner');
select lives_ok($$ select public.svc_register_app_user(
  '00000000-0000-0000-0000-0000000000c2',
  (select id from public.tenants where code='ai-tenant-b'),
  '0900000202','Staff B',null) $$, 'Register tenant B requester');

insert into public.branches (tenant_id, code, name)
select id, 'BR-A', 'Branch A' from public.tenants where code='ai-tenant-a';

insert into public.user_roles (tenant_id, user_id, role_id, scope_type, scope_id)
select t.id, '00000000-0000-0000-0000-0000000000b4', r.id, 'branch', b.id
from public.tenants t
join public.roles r on r.tenant_id=t.id and r.code='owner'
join public.branches b on b.tenant_id=t.id and b.code='BR-A'
where t.code='ai-tenant-a';

-- Seed tenant-owned rows as the migration/test owner.
insert into public.ai_agents (id, tenant_id, code, name, role, status)
select '00000000-0000-0000-0000-00000000aa01', id, 'agent-a', 'Agent A', 'test', 'hoat_dong'
from public.tenants where code='ai-tenant-a';
insert into public.ai_agents (id, tenant_id, code, name, role, status)
select '00000000-0000-0000-0000-00000000bb01', id, 'agent-b', 'Agent B', 'test', 'hoat_dong'
from public.tenants where code='ai-tenant-b';

insert into public.ai_tasks (id, tenant_id, agent_id, title, status, created_by)
select '00000000-0000-0000-0000-00000000aa11', id,
       '00000000-0000-0000-0000-00000000aa01', 'Seed task A', 'cho_giao',
       '00000000-0000-0000-0000-0000000000b3'
from public.tenants where code='ai-tenant-a';
insert into public.ai_tasks (id, tenant_id, agent_id, title, status, created_by)
select '00000000-0000-0000-0000-00000000bb11', id,
       '00000000-0000-0000-0000-00000000bb01', 'Seed task B', 'cho_giao',
       '00000000-0000-0000-0000-0000000000c2'
from public.tenants where code='ai-tenant-b';

insert into public.ai_approvals (id, tenant_id, agent_id, task_id, action, requested_by)
select '00000000-0000-0000-0000-00000000aa21', id,
       '00000000-0000-0000-0000-00000000aa01',
       '00000000-0000-0000-0000-00000000aa11', 'Approve owner action',
       '00000000-0000-0000-0000-0000000000b3'
from public.tenants where code='ai-tenant-a';
insert into public.ai_approvals (id, tenant_id, agent_id, task_id, action, requested_by)
select '00000000-0000-0000-0000-00000000aa22', id,
       '00000000-0000-0000-0000-00000000aa01',
       '00000000-0000-0000-0000-00000000aa11', 'Approve admin action',
       '00000000-0000-0000-0000-0000000000b3'
from public.tenants where code='ai-tenant-a';
insert into public.ai_approvals (id, tenant_id, agent_id, task_id, action, requested_by)
select '00000000-0000-0000-0000-00000000bb21', id,
       '00000000-0000-0000-0000-00000000bb01',
       '00000000-0000-0000-0000-00000000bb11', 'Tenant B action',
       '00000000-0000-0000-0000-0000000000c2'
from public.tenants where code='ai-tenant-b';

insert into public.ai_activity_log (tenant_id, agent_id, task_id, message, actor_id)
select id, '00000000-0000-0000-0000-00000000aa01',
       '00000000-0000-0000-0000-00000000aa11', 'Tenant A activity',
       '00000000-0000-0000-0000-0000000000b3'
from public.tenants where code='ai-tenant-a';
insert into public.ai_activity_log (tenant_id, agent_id, task_id, message, actor_id)
select id, '00000000-0000-0000-0000-00000000bb01',
       '00000000-0000-0000-0000-00000000bb11', 'Tenant B activity',
       '00000000-0000-0000-0000-0000000000c2'
from public.tenants where code='ai-tenant-b';

-- Active tenant owner can read all four tables and execute every guarded write RPC.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.ai_agents), 1, 'Tenant A owner reads only tenant A agents');
select is((select count(*)::int from public.ai_tasks), 1, 'Tenant A owner reads tasks');
select is((select count(*)::int from public.ai_approvals), 2, 'Tenant A owner reads approvals');
select is((select count(*)::int from public.ai_activity_log), 1, 'Tenant A owner reads activity log');
select lives_ok($$ select public.ai_agent_set_status('00000000-0000-0000-0000-00000000aa01','tam_dung') $$, 'Owner can set agent status');
select lives_ok($$ select public.ai_agent_set_status('00000000-0000-0000-0000-00000000aa01','hoat_dong') $$, 'Owner can reactivate agent');
select lives_ok($$ select public.ai_task_assign('00000000-0000-0000-0000-00000000aa01','Owner assigned task',null) $$, 'Owner can assign task');
select lives_ok(format('select public.ai_task_cancel(%L, %L)',
  (select id from public.ai_tasks where title='Owner assigned task'),
  'owner test cancellation'), 'Owner can cancel task');
select lives_ok($$ select public.ai_approval_decide('00000000-0000-0000-0000-00000000aa21',true,'owner approved') $$,
  'Owner can decide approval');
reset role;

-- Active tenant admin receives the same tenant-bounded AI Workforce permissions.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select is((select count(*)::int from public.ai_agents), 1, 'Tenant A admin reads tenant A agents');
select is((select count(*)::int from public.ai_tasks), 2, 'Tenant A admin reads tenant A tasks');
select is((select count(*)::int from public.ai_approvals where status='cho_duyet'), 1, 'Tenant A admin sees remaining pending approval');
select is((select count(*)::int from public.ai_activity_log), 3, 'Tenant A admin reads tenant A activity log');
select lives_ok($$ select public.ai_agent_set_status('00000000-0000-0000-0000-00000000aa01','tam_dung') $$, 'Admin can set agent status');
select lives_ok($$ select public.ai_agent_set_status('00000000-0000-0000-0000-00000000aa01','hoat_dong') $$, 'Admin can reactivate agent');
select lives_ok($$ select public.ai_task_assign('00000000-0000-0000-0000-00000000aa01','Admin assigned task',null) $$, 'Admin can assign task');
select lives_ok(format('select public.ai_task_cancel(%L, %L)',
  (select id from public.ai_tasks where title='Admin assigned task'),
  'admin test cancellation'), 'Admin can cancel task');
select lives_ok($$ select public.ai_approval_decide('00000000-0000-0000-0000-00000000aa22',true,'admin approved') $$,
  'Admin can decide approval');
reset role;

-- Ordinary authenticated user has no AI visibility and no guarded write privileges.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select is((select count(*)::int from public.ai_agents), 0, 'Ordinary user cannot read agents');
select is((select count(*)::int from public.ai_tasks), 0, 'Ordinary user cannot read tasks');
select is((select count(*)::int from public.ai_approvals), 0, 'Ordinary user cannot read approvals');
select is((select count(*)::int from public.ai_activity_log), 0, 'Ordinary user cannot read activity');
select throws_ok($$ select public.ai_agent_set_status('00000000-0000-0000-0000-00000000aa01','tam_dung') $$,
  '42501', null, 'Ordinary user cannot set agent status');
select throws_ok($$ select public.ai_task_assign('00000000-0000-0000-0000-00000000aa01','Unauthorized task',null) $$,
  '42501', null, 'Ordinary user cannot assign task');
select throws_ok($$ select public.ai_task_cancel('00000000-0000-0000-0000-00000000aa11','unauthorized') $$,
  '42501', null, 'Ordinary user cannot cancel task');
select throws_ok($$ select public.ai_approval_decide('00000000-0000-0000-0000-00000000aa21',true,'unauthorized') $$,
  '42501', null, 'Ordinary user cannot decide approval');
reset role;

-- Tenant A owner cannot see or mutate tenant B rows through any of the four RPCs.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.ai_agents where id='00000000-0000-0000-0000-00000000bb01'), 0,
  'Tenant A owner cannot read tenant B agent');
select is((select count(*)::int from public.ai_tasks where id='00000000-0000-0000-0000-00000000bb11'), 0,
  'Tenant A owner cannot read tenant B task');
select is((select count(*)::int from public.ai_approvals where id='00000000-0000-0000-0000-00000000bb21'), 0,
  'Tenant A owner cannot read tenant B approval');
select throws_ok($$ select public.ai_agent_set_status('00000000-0000-0000-0000-00000000bb01','tam_dung') $$,
  'P0002', null, 'Tenant A owner cannot mutate tenant B agent');
select throws_ok($$ select public.ai_task_assign('00000000-0000-0000-0000-00000000bb01','Cross tenant task',null) $$,
  'P0002', null, 'Tenant A owner cannot assign task to tenant B agent');
select throws_ok($$ select public.ai_task_cancel('00000000-0000-0000-0000-00000000bb11','cross tenant') $$,
  'P0002', null, 'Tenant A owner cannot cancel tenant B task');
select throws_ok($$ select public.ai_approval_decide('00000000-0000-0000-0000-00000000bb21',true,'cross tenant') $$,
  'P0002', null, 'Tenant A owner cannot decide tenant B approval');
reset role;

-- Locked owner has no active tenant context, despite retained tenant role rows.
update public.app_users set status='locked' where id='00000000-0000-0000-0000-0000000000b1';
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(app.current_tenant_id(), null::uuid, 'Locked owner has no active tenant context');
select is((select count(*)::int from public.ai_agents), 0, 'Locked owner cannot read AI agents');
select throws_ok($$ select public.ai_agent_set_status('00000000-0000-0000-0000-00000000aa01','tam_dung') $$,
  '42501', null, 'Locked owner cannot set agent status');
select throws_ok($$ select public.ai_task_assign('00000000-0000-0000-0000-00000000aa01','Locked task',null) $$,
  '42501', null, 'Locked owner cannot assign task');
select throws_ok($$ select public.ai_task_cancel('00000000-0000-0000-0000-00000000aa11','locked') $$,
  '42501', null, 'Locked owner cannot cancel task');
select throws_ok($$ select public.ai_approval_decide('00000000-0000-0000-0000-00000000aa21',true,'locked') $$,
  '42501', null, 'Locked owner cannot decide approval');
reset role;

-- A role named owner assigned only at branch scope is not a tenant-wide admin.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b4","role":"authenticated"}';
select ok(app.current_tenant_id() is not null, 'Branch-scoped user belongs to active tenant');
select ok(not app.is_tenant_admin(), 'Branch-scoped owner is not tenant admin');
select is((select count(*)::int from public.ai_agents), 0, 'Branch-scoped owner cannot read tenant-wide AI agents');
select throws_ok($$ select public.ai_agent_set_status('00000000-0000-0000-0000-00000000aa01','tam_dung') $$,
  '42501', null, 'Branch-scoped owner cannot use tenant-wide AI RPC');
reset role;

select * from finish();
rollback;
