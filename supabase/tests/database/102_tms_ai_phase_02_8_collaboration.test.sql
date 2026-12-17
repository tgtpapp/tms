-- TMS AI Phase 02.8 — pgTAP integration contract.
-- Two tenants, real Workforce Agents, existing Worker 02.6 RPCs, no mocks.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000002a1', 'platform-p28@test.local'),
  ('00000000-0000-0000-0000-0000000002a2', 'owner-a-p28@test.local'),
  ('00000000-0000-0000-0000-0000000002a3', 'admin-a-p28@test.local'),
  ('00000000-0000-0000-0000-0000000002a4', 'viewer-a-p28@test.local'),
  ('00000000-0000-0000-0000-0000000002a5', 'assigner-a-p28@test.local'),
  ('00000000-0000-0000-0000-0000000002b1', 'owner-b-p28@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Bootstrap platform');
select lives_ok($$ select public.create_tenant('p28-a', 'Nhà xe A 02.8') $$, 'Create tenant A');
select lives_ok($$ select public.create_tenant('p28-b', 'Nhà xe B 02.8') $$, 'Create tenant B');
select set_config('p28.tenant_a', (select id::text from public.tenants where code='p28-a'), true);
select set_config('p28.tenant_b', (select id::text from public.tenants where code='p28-b'), true);
reset role;

select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000002a2', (select id from public.tenants where code='p28-a'), '0900002801', 'Owner A', 'owner') $$, 'Register owner A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000002a3', (select id from public.tenants where code='p28-a'), '0900002802', 'Admin A', 'admin') $$, 'Register admin A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000002a4', (select id from public.tenants where code='p28-a'), '0900002803', 'Viewer A', 'driver') $$, 'Register viewer A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000002a5', (select id from public.tenants where code='p28-a'), '0900002805', 'Assigner A', 'driver') $$, 'Register assigner A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000002b1', (select id from public.tenants where code='p28-b'), '0900002804', 'Owner B', 'owner') $$, 'Register owner B');

insert into public.roles (tenant_id, code, name)
select id, 'p28_ai_viewer', 'AI viewer only' from public.tenants where code='p28-a';
insert into public.role_permissions (tenant_id, role_id, permission_code)
select t.id, r.id, 'ai.use'
  from public.tenants t join public.roles r on r.tenant_id=t.id and r.code='p28_ai_viewer'
 where t.code='p28-a';
insert into public.user_roles (tenant_id, user_id, role_id, scope_type)
select t.id, '00000000-0000-0000-0000-0000000002a4', r.id, 'tenant'
  from public.tenants t join public.roles r on r.tenant_id=t.id and r.code='p28_ai_viewer'
 where t.code='p28-a';

insert into public.roles (tenant_id, code, name)
select id, 'p28_ai_assigner', 'AI assigner without tenant-admin role' from public.tenants where code='p28-a';
insert into public.role_permissions (tenant_id, role_id, permission_code)
select t.id, r.id, p.code
  from public.tenants t
  join public.roles r on r.tenant_id=t.id and r.code='p28_ai_assigner'
  cross join public.permissions p
 where t.code='p28-a' and p.code in ('ai.use','ai.task.assign');
insert into public.user_roles (tenant_id, user_id, role_id, scope_type)
select t.id, '00000000-0000-0000-0000-0000000002a5', r.id, 'tenant'
  from public.tenants t join public.roles r on r.tenant_id=t.id and r.code='p28_ai_assigner'
 where t.code='p28-a';

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select set_config('p28.agent', (public.ai_agent_create('p28_ops', 'Điều hành A', 'dieu_hanh_van_tai')->>'id'), true);
select lives_ok(format($$ select public.ai_agent_set_status(%L::uuid, 'hoat_dong') $$, current_setting('p28.agent')), 'Activate A agent');
select set_config('p28.limited_agent', (public.ai_agent_create('p28_read', 'AI chỉ đọc', 'cham_soc_khach_hang')->>'id'), true);
select lives_ok(format($$ select public.ai_agent_set_status(%L::uuid, 'hoat_dong') $$, current_setting('p28.limited_agent')), 'Activate limited agent');
select set_config('p28.dispatch_agent', (public.ai_agent_create('p28_dispatch', 'AI điều phối', 'dieu_phoi_xe_lai')->>'id'), true);
select lives_ok(format($$ select public.ai_agent_set_status(%L::uuid, 'hoat_dong') $$, current_setting('p28.dispatch_agent')), 'Activate dispatch agent');

-- A real standalone task in B lets the service tests prove tenant/task binding in both directions.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002b1","role":"authenticated"}';
select set_config('p28.agent_b', (public.ai_agent_create('p28_b', 'AI nhà xe B', 'dieu_hanh_van_tai')->>'id'), true);
select lives_ok(format($$ select public.ai_agent_set_status(%L::uuid, 'hoat_dong') $$, current_setting('p28.agent_b')), 'Activate B agent');
select set_config('p28.task_b', (public.ai_task_assign(current_setting('p28.agent_b')::uuid, 'Standalone B')->>'id'), true);
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';

-- A bounded chain: task two cannot be claimed until task one succeeds.
select set_config('p28.tasks', jsonb_build_array(
  jsonb_build_object('key','first','agent_id',current_setting('p28.agent'),'title','Đọc dữ liệu chuyến'),
  jsonb_build_object('key','second','agent_id',current_setting('p28.agent'),'title','Tổng hợp kết quả','depends_on',jsonb_build_array('first')),
  jsonb_build_object('key','third','agent_id',current_setting('p28.agent'),'title','Kiểm tra độc lập','depends_on',jsonb_build_array('first'))
)::text, true);
select set_config('p28.run', (
  public.ai_collaboration_create('Tổng hợp tình hình vận hành', current_setting('p28.tasks')::jsonb, 'p28-idem-chain', 2)->>'run_id'
), true);
select is(
  (public.ai_collaboration_create('Tổng hợp tình hình vận hành', current_setting('p28.tasks')::jsonb, 'p28-idem-chain', 2)->>'existing'),
  'true', 'Same idempotency key and payload returns the existing run');
select throws_ok(
  $$ select public.ai_collaboration_create('Mục tiêu khác', current_setting('p28.tasks')::jsonb, 'p28-idem-chain', 1) $$,
  '23505', null, 'Idempotency key cannot be reused with a different payload');
select is((select count(*)::int from public.ai_collaboration_tasks where run_id=current_setting('p28.run')::uuid), 3, 'Creates three Agent tasks');
select is((select count(*)::int from public.ai_collaboration_dependencies where run_id=current_setting('p28.run')::uuid), 2, 'Persists both direct dependency edges');
select is((public.ai_collaboration_get(current_setting('p28.run')::uuid)->>'goal'), 'Tổng hợp tình hình vận hành', 'Run detail is readable in its tenant');

select set_config('p28.first_task', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.run')::uuid and task_key='first'), true);
select set_config('p28.second_task', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.run')::uuid and task_key='second'), true);
select set_config('p28.third_task', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.run')::uuid and task_key='third'), true);

reset role;
set local role service_role;
select is(
  (public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.second_task')::uuid, 'p28-worker')->>'reason'),
  'dependency_pending', 'Dependent task two is blocked before its prerequisite succeeds');
select is(
  (public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.third_task')::uuid, 'p28-worker')->>'reason'),
  'dependency_pending', 'Dependent task three is also blocked before its prerequisite succeeds');
select throws_ok(format($$ select public.ai_task_worker_handoff_internal(%L::uuid, %L::uuid, gen_random_uuid()) $$, current_setting('p28.tenant_a'), current_setting('p28.second_task')), '42501', null, 'A queued task with no stored claim cannot hand off data');
select set_config('p28.token_first', (
  public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.first_task')::uuid, 'p28-worker')->>'claim_token'
), true);
select is(public.ai_task_worker_start(current_setting('p28.tenant_a')::uuid, current_setting('p28.first_task')::uuid, current_setting('p28.token_first')::uuid)::text, 'true', 'Worker 02.6 starts first child');
select is((public.ai_task_worker_succeed(current_setting('p28.tenant_a')::uuid, current_setting('p28.first_task')::uuid, current_setting('p28.token_first')::uuid, '{"reply":"first complete"}'::jsonb)->>'succeeded'), 'true', 'Worker 02.6 completes first child');
select set_config('p28.token_second', (
  public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.second_task')::uuid, 'p28-worker')->>'claim_token'
), true);
select ok(current_setting('p28.token_second') <> '', 'Dependent task two becomes claimable after prerequisite success');
select is(public.ai_task_worker_start(current_setting('p28.tenant_a')::uuid, current_setting('p28.second_task')::uuid, current_setting('p28.token_second')::uuid)::text, 'true', 'Worker starts dependent task before authenticated handoff');
select set_config('p28.token_third', (
  public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.third_task')::uuid, 'p28-worker')->>'claim_token'
), true);
select ok(current_setting('p28.token_third') <> '', 'Sibling task becomes claimable after root completion');
select is(public.ai_task_worker_start(current_setting('p28.tenant_a')::uuid, current_setting('p28.third_task')::uuid, current_setting('p28.token_third')::uuid)::text, 'true', 'Worker starts sibling task before authenticated handoff');
select set_config('p28.token_b', (public.ai_task_worker_claim(current_setting('p28.tenant_b')::uuid, current_setting('p28.task_b')::uuid, 'p28-worker-b')->>'claim_token'), true);
select is(public.ai_task_worker_start(current_setting('p28.tenant_b')::uuid, current_setting('p28.task_b')::uuid, current_setting('p28.token_b')::uuid)::text, 'true', 'Worker starts standalone B task');

-- The internal RPC works without a user JWT, even when the outer role is
-- service_role and auth.uid() is NULL. It returns only the direct parent.
set local request.jwt.claims = '{"role":"service_role"}';
select is(auth.uid(), null::uuid, 'Service handoff has no collaboration creator JWT');
select is((public.ai_task_worker_handoff_internal(current_setting('p28.tenant_a')::uuid, current_setting('p28.second_task')::uuid, current_setting('p28.token_second')::uuid)->'dependencies'->0->'result'->>'reply'), 'first complete', 'Service Worker receives the direct parent result without creator JWT');
set local request.jwt.claims = '{}';
select is((public.ai_task_worker_handoff_internal(current_setting('p28.tenant_a')::uuid, current_setting('p28.second_task')::uuid, current_setting('p28.token_second')::uuid)->'dependencies'->0->'result'->>'reply'), 'first complete', 'The outer PostgreSQL service role is verified without relying on a JWT role claim');
set local request.jwt.claims = '{"role":"service_role"}';
select is(jsonb_array_length(public.ai_task_worker_handoff_internal(current_setting('p28.tenant_a')::uuid, current_setting('p28.third_task')::uuid, current_setting('p28.token_third')::uuid)->'dependencies'), 1, 'Service handoff exposes exactly one direct parent for a sibling');
select is((public.ai_task_worker_handoff_internal(current_setting('p28.tenant_a')::uuid, current_setting('p28.third_task')::uuid, current_setting('p28.token_third')::uuid)->'dependencies'->0->>'key'), 'first', 'Service handoff never includes the sibling or full run');
select is((public.ai_task_worker_handoff_internal(current_setting('p28.tenant_b')::uuid, current_setting('p28.task_b')::uuid, current_setting('p28.token_b')::uuid)->>'collaboration'), 'false', 'Standalone Worker handoff is still false after claim proof');
select is((select actor_id from public.ai_activity_log where task_id=current_setting('p28.second_task')::uuid and message like 'Đã nhận bàn giao%' order by id desc limit 1), null::uuid, 'Service handoff is not attributed to a human');
select throws_ok(format($$ select public.ai_task_worker_handoff_internal(%L::uuid, %L::uuid, null) $$, current_setting('p28.tenant_a'), current_setting('p28.second_task')), '42501', null, 'Service handoff refuses a missing claim token');
select throws_ok(format($$ select public.ai_task_worker_handoff_internal(%L::uuid, %L::uuid, %L::uuid) $$, current_setting('p28.tenant_a'), current_setting('p28.second_task'), current_setting('p28.token_third')), '42501', null, 'A sibling claim token cannot be reused for another task');
select throws_ok(format($$ select public.ai_task_worker_handoff_internal(%L::uuid, %L::uuid, %L::uuid) $$, current_setting('p28.tenant_b'), current_setting('p28.second_task'), current_setting('p28.token_second')), 'P0002', null, 'Service cannot use Tenant B plus Tenant A task and token');
select throws_ok(format($$ select public.ai_task_worker_handoff_internal(%L::uuid, %L::uuid, %L::uuid) $$, current_setting('p28.tenant_a'), current_setting('p28.task_b'), current_setting('p28.token_b')), 'P0002', null, 'Service cannot use Tenant A plus Tenant B task and token');
select throws_ok(format($$ select public.ai_task_worker_handoff_internal(null, %L::uuid, %L::uuid) $$, current_setting('p28.second_task'), current_setting('p28.token_second')), '22023', null, 'Service handoff requires an explicit tenant');
select throws_ok(format($$ select public.ai_task_worker_handoff_internal(%L::uuid, null, %L::uuid) $$, current_setting('p28.tenant_a'), current_setting('p28.token_second')), '22023', null, 'Service handoff requires an explicit task');
select throws_ok(format($$ select public.ai_task_worker_handoff(%L::uuid) $$, current_setting('p28.second_task')), '42501', null, 'Service role cannot call the human handoff wrapper');
select ok(not has_function_privilege('authenticated','public.ai_task_worker_handoff_internal(uuid,uuid,uuid)','EXECUTE') and not has_function_privilege('anon','public.ai_task_worker_handoff_internal(uuid,uuid,uuid)','EXECUTE') and not has_function_privilege('service_role','app.ai_task_worker_handoff_data(uuid,uuid,uuid)','EXECUTE'), 'Only service role can execute the internal wrapper; shared helper is private');

-- A forged service-role claim from a privileged SQL session is not an internal
-- PostgreSQL role. The outer role, not current_user inside the definer, is used.
reset role;
set local request.jwt.claim.role = 'service_role';
select throws_ok(format($$ select public.ai_task_worker_handoff_internal(%L::uuid, %L::uuid, %L::uuid) $$, current_setting('p28.tenant_a'), current_setting('p28.second_task'), current_setting('p28.token_second')), '42501', null, 'A spoofed service-role JWT claim without the outer service role is denied');
set local request.jwt.claim.role = '';
update public.ai_tasks set lease_expires_at = now() - interval '1 second' where id=current_setting('p28.second_task')::uuid;
set local role service_role;
select throws_ok(format($$ select public.ai_task_worker_handoff_internal(%L::uuid, %L::uuid, %L::uuid) $$, current_setting('p28.tenant_a'), current_setting('p28.second_task'), current_setting('p28.token_second')), '40001', null, 'Service handoff refuses an expired lease even with a matching token');
reset role;
update public.ai_tasks set lease_expires_at = null where id=current_setting('p28.second_task')::uuid;
set local role service_role;
select throws_ok(format($$ select public.ai_task_worker_handoff_internal(%L::uuid, %L::uuid, %L::uuid) $$, current_setting('p28.tenant_a'), current_setting('p28.second_task'), current_setting('p28.token_second')), '40001', null, 'Service handoff refuses a missing lease');
reset role;
update public.ai_tasks set lease_expires_at = now() + interval '90 seconds' where id=current_setting('p28.second_task')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a5","role":"authenticated"}';
select is((public.ai_task_worker_authorize(current_setting('p28.second_task')::uuid)->>'tenant_id'), current_setting('p28.tenant_a'), 'An assigner can authorize the Worker for the same tenant without being the creator');
select throws_ok(format($$ select public.ai_task_worker_handoff_internal(%L::uuid, %L::uuid, %L::uuid) $$, current_setting('p28.tenant_a'), current_setting('p28.second_task'), current_setting('p28.token_second')), '42501', null, 'An authenticated assigner cannot call the internal service RPC even with a valid token');
select is((public.ai_collaboration_get(current_setting('p28.run')::uuid)->>'can_execute'), 'false', 'Another assigner cannot operate a run created by someone else');
select throws_ok(
  format($$ select public.ai_task_worker_handoff(%L::uuid) $$, current_setting('p28.second_task')),
  '42501', null, 'Another assigner cannot read a run handoff created by someone else');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select is((public.ai_collaboration_get(current_setting('p28.run')::uuid)->>'can_execute'), 'true', 'Run creator can operate own collaboration run');
select is(
  (public.ai_task_worker_handoff(current_setting('p28.second_task')::uuid)->'dependencies'->0->'result'->>'reply'),
  'first complete', 'Dependent Agent receives only the direct prerequisite result');
select is(
  (public.ai_task_worker_handoff(current_setting('p28.third_task')::uuid)->'dependencies'->0->'result'->>'reply'),
  'first complete', 'Sibling dependent receives the root output directly, without waiting for its sibling');
select is((select actor_id from public.ai_activity_log where task_id=current_setting('p28.second_task')::uuid and message like 'Đã nhận bàn giao%' order by id desc limit 1), '00000000-0000-0000-0000-0000000002a2'::uuid, 'Human handoff audit remains attributed to the creator');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a3","role":"authenticated"}';
select is((public.ai_task_worker_handoff(current_setting('p28.second_task')::uuid)->'dependencies'->0->'result'->>'reply'), 'first complete', 'A tenant administrator can still read a run created by someone else');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a4","role":"authenticated"}';
select throws_ok(format($$ select public.ai_task_worker_handoff(%L::uuid) $$, current_setting('p28.second_task')), '42501', null, 'A viewer without assignment permission cannot read a handoff');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002b1","role":"authenticated"}';
select throws_ok(format($$ select public.ai_task_worker_handoff(%L::uuid) $$, current_setting('p28.second_task')), 'P0002', null, 'Human handoff cannot cross tenant boundaries');
reset role;
set local role service_role;
select is((public.ai_task_worker_succeed(current_setting('p28.tenant_a')::uuid, current_setting('p28.second_task')::uuid, current_setting('p28.token_second')::uuid, '{"reply":"second complete"}'::jsonb)->>'succeeded'), 'true', 'Worker completes dependent task two');
select is((public.ai_task_worker_handoff_internal(current_setting('p28.tenant_a')::uuid, current_setting('p28.third_task')::uuid, current_setting('p28.token_third')::uuid)->'dependencies'->0->'result'->>'reply'), 'first complete', 'A finished sibling is still excluded from the third task handoff');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select is((select status from public.ai_collaboration_runs where id=current_setting('p28.run')::uuid), 'running', 'Run remains running while the third Agent task is unfinished');
reset role;
set local role service_role;
select is((public.ai_task_worker_succeed(current_setting('p28.tenant_a')::uuid, current_setting('p28.third_task')::uuid, current_setting('p28.token_third')::uuid, '{"reply":"third complete"}'::jsonb)->>'succeeded'), 'true', 'Worker completes the second branch task');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select is((select status from public.ai_collaboration_runs where id=current_setting('p28.run')::uuid), 'succeeded', 'Run aggregates to succeeded only after all three Agent tasks complete');

-- The 128 KB cap is aggregate, not per parent. Three valid Worker results can
-- exceed it together; rejection must not corrupt the DAG or the child claim.
select set_config('p28.limit_tasks', jsonb_build_array(
  jsonb_build_object('key','one','agent_id',current_setting('p28.agent'),'title','Limit parent one'),
  jsonb_build_object('key','two','agent_id',current_setting('p28.agent'),'title','Limit parent two'),
  jsonb_build_object('key','three','agent_id',current_setting('p28.agent'),'title','Limit parent three'),
  jsonb_build_object('key','child','agent_id',current_setting('p28.agent'),'title','Limit child','depends_on',jsonb_build_array('one','two','three'))
)::text, true);
select set_config('p28.limit_run', (public.ai_collaboration_create('Aggregate handoff limit', current_setting('p28.limit_tasks')::jsonb, 'p28-idem-limit', 3)->>'run_id'), true);
select set_config('p28.limit_parent', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.limit_run')::uuid and task_key='one'), true);
select set_config('p28.limit_child', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.limit_run')::uuid and task_key='child'), true);
select set_config('p28.limit_parents', (select jsonb_agg(task_id order by ordinal)::text from public.ai_collaboration_tasks where run_id=current_setting('p28.limit_run')::uuid and task_key in ('one','two','three')), true);
reset role;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
do $$ declare v_task uuid; v_token uuid; begin
  for v_task in select value::uuid from jsonb_array_elements_text(current_setting('p28.limit_parents')::jsonb) loop
    v_token := (public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, v_task, 'p28-limit-worker')->>'claim_token')::uuid;
    if v_token is null or not public.ai_task_worker_start(current_setting('p28.tenant_a')::uuid, v_task, v_token) then raise exception 'Limit fixture could not start parent'; end if;
    perform public.ai_task_worker_succeed(current_setting('p28.tenant_a')::uuid, v_task, v_token, jsonb_build_object('reply', repeat('x', 43000)));
  end loop;
end $$;
select set_config('p28.limit_token', (public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.limit_child')::uuid, 'p28-limit-worker')->>'claim_token'), true);
select is(public.ai_task_worker_start(current_setting('p28.tenant_a')::uuid, current_setting('p28.limit_child')::uuid, current_setting('p28.limit_token')::uuid)::text, 'true', 'Child can start after all three large parents succeed');
select ok(pg_column_size(public.ai_task_worker_handoff_internal(current_setting('p28.tenant_a')::uuid, current_setting('p28.limit_child')::uuid, current_setting('p28.limit_token')::uuid)->'dependencies') between 120000 and 131072, 'Aggregate dependency data below 128 KB is allowed');
reset role;
update public.ai_tasks set result=jsonb_build_object('reply', repeat('y', 48000)) where id=current_setting('p28.limit_parent')::uuid;
select ok((select pg_column_size(result) < 65536 from public.ai_tasks where id=current_setting('p28.limit_parent')::uuid), 'Oversize fixture still respects the 64 KB per-task result limit');
set local role service_role;
select throws_ok(format($$ select public.ai_task_worker_handoff_internal(%L::uuid, %L::uuid, %L::uuid) $$, current_setting('p28.tenant_a'), current_setting('p28.limit_child'), current_setting('p28.limit_token')), '22023', null, 'Aggregate dependency results above 128 KB are rejected');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select throws_ok(format($$ select public.ai_task_worker_handoff(%L::uuid) $$, current_setting('p28.limit_child')), '22023', null, 'Human handoff also enforces the same 128 KB aggregate limit');
reset role;
update public.ai_tasks set result=jsonb_build_object('reply', repeat('x', 43000)) where id=current_setting('p28.limit_parent')::uuid;
set local role service_role;
select is(jsonb_array_length(public.ai_task_worker_handoff_internal(current_setting('p28.tenant_a')::uuid, current_setting('p28.limit_child')::uuid, current_setting('p28.limit_token')::uuid)->'dependencies'), 3, 'Handoff recovers without losing the child claim or DAG edges');
select is((public.ai_task_worker_succeed(current_setting('p28.tenant_a')::uuid, current_setting('p28.limit_child')::uuid, current_setting('p28.limit_token')::uuid, '{"reply":"limit recovered"}'::jsonb)->>'succeeded'), 'true', 'Child can still complete after an oversized handoff is corrected');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select is((select status from public.ai_collaboration_runs where id=current_setting('p28.limit_run')::uuid), 'succeeded', 'Aggregate handoff limit does not corrupt run completion');

-- Cycle, unknown dependency, excessive depth, and unauthorized capability are rejected atomically.
select throws_ok(
  format($$ select public.ai_collaboration_create('Cycle', jsonb_build_array(
    jsonb_build_object('key','a','agent_id',%L,'title','A','depends_on',jsonb_build_array('b')),
    jsonb_build_object('key','b','agent_id',%L,'title','B','depends_on',jsonb_build_array('a'))
  )) $$, current_setting('p28.agent'), current_setting('p28.agent')),
  '22023', null, 'Rejects a cyclic dependency graph');
select throws_ok(
  format($$ select public.ai_collaboration_create('Unknown dependency', jsonb_build_array(
    jsonb_build_object('key','a','agent_id',%L,'title','A','depends_on',jsonb_build_array('missing'))
  )) $$, current_setting('p28.agent')),
  '22023', null, 'Rejects a dependency that references a missing task');
select throws_ok(
  format($$ select public.ai_collaboration_create('Capability escalation', jsonb_build_array(
    jsonb_build_object('key','a','agent_id',%L,'title','A','scope',jsonb_build_array('vehicle.maintain'))
  )) $$, current_setting('p28.limited_agent')),
  '42501', null, 'Rejects capability not assigned to the selected Agent');

-- Parallelism is serialized by a transaction-scoped advisory lock; the second independent task is held.
select set_config('p28.parallel_tasks', jsonb_build_array(
  jsonb_build_object('key','one','agent_id',current_setting('p28.agent'),'title','Task one'),
  jsonb_build_object('key','two','agent_id',current_setting('p28.agent'),'title','Task two')
)::text, true);
select set_config('p28.parallel_run', (
  public.ai_collaboration_create('Parallel limit', current_setting('p28.parallel_tasks')::jsonb, 'p28-idem-parallel', 1)->>'run_id'
), true);
select set_config('p28.parallel_one', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.parallel_run')::uuid and task_key='one'), true);
select set_config('p28.parallel_two', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.parallel_run')::uuid and task_key='two'), true);
reset role;
set local role service_role;
select set_config('p28.parallel_token', (
  public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.parallel_one')::uuid, 'p28-worker')->>'claim_token'
), true);
select is(
  (public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.parallel_two')::uuid, 'p28-worker')->>'reason'),
  'parallel_limit', 'Enforces max_parallel_tasks');
update public.ai_tasks set lease_expires_at = now() - interval '1 second'
 where id = current_setting('p28.parallel_one')::uuid;
select set_config('p28.parallel_two_token', (
  public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.parallel_two')::uuid, 'p28-worker')->>'claim_token'
), true);
select ok(current_setting('p28.parallel_two_token') <> '', 'Expired lease releases a parallel slot');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select lives_ok(format($$ select public.ai_collaboration_cancel(%L::uuid, 'Test cancellation') $$, current_setting('p28.parallel_run')), 'Authorized user cancels a run');
select is((select status from public.ai_collaboration_runs where id=current_setting('p28.parallel_run')::uuid), 'cancelled', 'Cancellation is durable');
select is((select count(*)::int from public.ai_tasks t join public.ai_collaboration_tasks ct on ct.tenant_id=t.tenant_id and ct.task_id=t.id where ct.run_id=current_setting('p28.parallel_run')::uuid and t.execution_state='cancelled'), 2, 'Cancellation invalidates every nonterminal child');

-- Failed prerequisite propagates cancellation to descendants and closes the run.
select set_config('p28.failure_tasks', jsonb_build_array(
  jsonb_build_object('key','root','agent_id',current_setting('p28.agent'),'title','Root task'),
  jsonb_build_object('key','child','agent_id',current_setting('p28.agent'),'title','Dependent task','depends_on',jsonb_build_array('root'))
)::text, true);
select set_config('p28.failure_run', (
  public.ai_collaboration_create('Failure propagation', current_setting('p28.failure_tasks')::jsonb, 'p28-idem-failure', 1)->>'run_id'
), true);
select set_config('p28.failure_root', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.failure_run')::uuid and task_key='root'), true);
select set_config('p28.failure_child', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.failure_run')::uuid and task_key='child'), true);
reset role;
set local role service_role;
select set_config('p28.failure_token', (
  public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.failure_root')::uuid, 'p28-worker')->>'claim_token'
), true);
select public.ai_task_worker_start(current_setting('p28.tenant_a')::uuid, current_setting('p28.failure_root')::uuid, current_setting('p28.failure_token')::uuid);
select is((public.ai_task_worker_fail(current_setting('p28.tenant_a')::uuid, current_setting('p28.failure_root')::uuid, current_setting('p28.failure_token')::uuid, 'Permanent failure', false)->>'retry_scheduled'), 'false', 'Non-retryable failure is terminal');
select is((select execution_state from public.ai_tasks where id=current_setting('p28.failure_child')::uuid), 'cancelled', 'Failure blocks and cancels dependent descendants');
-- A caller-controlled GUC cannot suppress dependency propagation; the internal
-- cancellation marker is private to the SECURITY DEFINER transaction.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select is((select status from public.ai_collaboration_runs where id=current_setting('p28.failure_run')::uuid), 'failed', 'All-failed run is marked failed');
select set_config('p28.guc_tasks', jsonb_build_array(
  jsonb_build_object('key','root','agent_id',current_setting('p28.agent'),'title','GUC root'),
  jsonb_build_object('key','child','agent_id',current_setting('p28.agent'),'title','GUC child','depends_on',jsonb_build_array('root'))
)::text, true);
select set_config('p28.guc_run', (
  public.ai_collaboration_create('Caller GUC cannot bypass triggers', current_setting('p28.guc_tasks')::jsonb, 'p28-idem-guc', 1)->>'run_id'
), true);
select set_config('p28.guc_root', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.guc_run')::uuid and task_key='root'), true);
select set_config('p28.guc_child', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.guc_run')::uuid and task_key='child'), true);
select set_config('app.ai_collaboration_cancelling', current_setting('p28.guc_run'), true);
select lives_ok(format($$ select public.ai_task_cancel(%L::uuid, 'Cancel parent task') $$, current_setting('p28.guc_root')), 'Owner can cancel a child task');
select is((select execution_state from public.ai_tasks where id=current_setting('p28.guc_child')::uuid), 'cancelled', 'Untrusted caller GUC cannot suppress descendant cancellation');
select is((select status from public.ai_collaboration_runs where id=current_setting('p28.guc_run')::uuid), 'failed', 'Run aggregate remains truthful despite caller GUC');
select ok(
  not has_table_privilege('authenticated','app.ai_collaboration_internal_flags','INSERT')
  and not has_table_privilege('service_role','app.ai_collaboration_internal_flags','INSERT'),
  'Internal transaction marker is not writable by browser or service role');

-- A write capability only creates an approval; a different human must decide it.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select set_config('p28.approval_tasks', jsonb_build_array(
  jsonb_build_object('key','proposal','agent_id',current_setting('p28.dispatch_agent'),'title','Đề xuất điều phối','scope',jsonb_build_array('dispatch.assign')),
  jsonb_build_object('key','after_approval','agent_id',current_setting('p28.agent'),'title','Chỉ chạy sau khi duyệt','depends_on',jsonb_build_array('proposal'))
)::text, true);
select set_config('p28.approval_run', (
  public.ai_collaboration_create('Approval boundary', current_setting('p28.approval_tasks')::jsonb, 'p28-idem-approval', 1)->>'run_id'
), true);
select set_config('p28.approval_task', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.approval_run')::uuid and task_key='proposal'), true);
select set_config('p28.approval_child', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.approval_run')::uuid and task_key='after_approval'), true);
reset role;
set local role service_role;
select set_config('p28.approval_token', (
  public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.approval_task')::uuid, 'p28-worker')->>'claim_token'
), true);
select public.ai_task_worker_start(current_setting('p28.tenant_a')::uuid, current_setting('p28.approval_task')::uuid, current_setting('p28.approval_token')::uuid);
select set_config('p28.approval_id', (
  public.ai_task_worker_succeed(current_setting('p28.tenant_a')::uuid, current_setting('p28.approval_task')::uuid, current_setting('p28.approval_token')::uuid, '{"reply":"Đề xuất, chưa thực hiện"}'::jsonb, true, 'Xem xét đề xuất', 'Không có dữ liệu nghiệp vụ nào bị thay đổi')->>'approval_id'
), true);
select is(
  public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.approval_child')::uuid, 'p28-worker')->>'reason',
  'dependency_pending', 'Dependent Agent cannot start before human approval');
select is((public.ai_task_worker_succeed(current_setting('p28.tenant_a')::uuid,current_setting('p28.approval_task')::uuid,current_setting('p28.approval_token')::uuid,'{"reply":"Đề xuất, chưa thực hiện"}'::jsonb,true,'Xem xét đề xuất','Không có dữ liệu nghiệp vụ nào bị thay đổi')->>'approval_id'),current_setting('p28.approval_id'),'Replay with the same proposal result returns the existing approval');
select is((select count(*)::int from public.ai_approvals where task_id=current_setting('p28.approval_task')::uuid),1,'Replay does not duplicate a proposal approval');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select is((select status from public.ai_collaboration_runs where id=current_setting('p28.approval_run')::uuid), 'waiting_approval', 'Run waits for human approval');
select throws_ok(format($$ select public.ai_approval_decide(%L::uuid, true, 'Self approval') $$, current_setting('p28.approval_id')), '42501', null, 'Requester cannot approve own Agent proposal');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a3","role":"authenticated"}';
select lives_ok(format($$ select public.ai_approval_decide(%L::uuid, true, 'Reviewed by admin') $$, current_setting('p28.approval_id')), 'Another authorized human approves the proposal');
reset role;
set local role service_role;
select is((public.ai_task_worker_succeed(current_setting('p28.tenant_a')::uuid,current_setting('p28.approval_task')::uuid,current_setting('p28.approval_token')::uuid,'{"reply":"Đề xuất, chưa thực hiện"}'::jsonb,true,'Xem xét đề xuất')->>'approval_id'),current_setting('p28.approval_id'),'Approved proposal replay is still idempotent');
select set_config('p28.approval_child_token', (
  public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.approval_child')::uuid, 'p28-worker')->>'claim_token'
), true);
select ok(current_setting('p28.approval_child_token') <> '', 'Dependent Agent can claim after approval');
select public.ai_task_worker_start(current_setting('p28.tenant_a')::uuid, current_setting('p28.approval_child')::uuid, current_setting('p28.approval_child_token')::uuid);
select public.ai_task_worker_succeed(current_setting('p28.tenant_a')::uuid, current_setting('p28.approval_child')::uuid, current_setting('p28.approval_child_token')::uuid, '{"reply":"Approved dependency completed"}'::jsonb, false);
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select is((select status from public.ai_collaboration_runs where id=current_setting('p28.approval_run')::uuid), 'succeeded', 'Run completes after approval and dependent task');

-- Cancelling a run expires pending approvals and prevents stale approval decisions.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select set_config('p28.expire_tasks', jsonb_build_array(
  jsonb_build_object('key','proposal','agent_id',current_setting('p28.dispatch_agent'),'title','Đề xuất cần hết hạn','scope',jsonb_build_array('dispatch.assign'))
)::text, true);
select set_config('p28.expire_run', (
  public.ai_collaboration_create('Expire pending approval', current_setting('p28.expire_tasks')::jsonb, 'p28-idem-expire', 1)->>'run_id'
), true);
select set_config('p28.expire_task', (select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.expire_run')::uuid), true);
reset role;
set local role service_role;
select set_config('p28.expire_token', (
  public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid, current_setting('p28.expire_task')::uuid, 'p28-worker')->>'claim_token'
), true);
select public.ai_task_worker_start(current_setting('p28.tenant_a')::uuid, current_setting('p28.expire_task')::uuid, current_setting('p28.expire_token')::uuid);
select set_config('p28.expire_approval', (
  public.ai_task_worker_succeed(current_setting('p28.tenant_a')::uuid, current_setting('p28.expire_task')::uuid, current_setting('p28.expire_token')::uuid, '{"reply":"Proposal pending"}'::jsonb, true, 'Review proposal', 'No business write performed')->>'approval_id'
), true);
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select lives_ok(format($$ select public.ai_collaboration_cancel(%L::uuid, 'Cancel pending approval') $$, current_setting('p28.expire_run')), 'Cancelling run is allowed while approval is pending');
select is((select status from public.ai_approvals where id=current_setting('p28.expire_approval')::uuid), 'het_han', 'Run cancellation expires its pending approval');
reset role;
set local role service_role;
select throws_ok(format($$ select public.ai_task_worker_succeed(%L::uuid,%L::uuid,%L::uuid,'{"reply":"Proposal pending"}',true,'Review proposal') $$,current_setting('p28.tenant_a'),current_setting('p28.expire_task'),current_setting('p28.expire_token')),'P0002',null,'Cancelled task cannot replay an expired approval as success');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a3","role":"authenticated"}';
select throws_ok(format($$ select public.ai_approval_decide(%L::uuid, true, 'Stale approval') $$, current_setting('p28.expire_approval')), 'P0002', null, 'Expired proposal cannot be approved after run cancellation');

-- An expired proposal is durably marked expired even when the decision RPC is called.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select set_config('p28.ttl_tasks',jsonb_build_array(jsonb_build_object('key','proposal','agent_id',current_setting('p28.dispatch_agent'),'title','TTL proposal','scope',jsonb_build_array('dispatch.assign')))::text,true);
select set_config('p28.ttl_run',(public.ai_collaboration_create('TTL expiry',current_setting('p28.ttl_tasks')::jsonb,'p28-idem-ttl',1)->>'run_id'),true);
select set_config('p28.ttl_task',(select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.ttl_run')::uuid),true);
reset role;
set local role service_role;
select set_config('p28.ttl_token',(public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid,current_setting('p28.ttl_task')::uuid,'p28-worker')->>'claim_token'),true);
select public.ai_task_worker_start(current_setting('p28.tenant_a')::uuid,current_setting('p28.ttl_task')::uuid,current_setting('p28.ttl_token')::uuid);
select set_config('p28.ttl_approval',(public.ai_task_worker_succeed(current_setting('p28.tenant_a')::uuid,current_setting('p28.ttl_task')::uuid,current_setting('p28.ttl_token')::uuid,'{"reply":"TTL"}'::jsonb,true,'TTL action','No business write')->>'approval_id'),true);
select ok((select expires_at>now() and expires_at<=now()+interval '24 hours' from public.ai_approvals where id=current_setting('p28.ttl_approval')::uuid),'Proposal approval has a 24-hour TTL');
reset role;
update public.ai_approvals set expires_at=now()-interval '1 second' where id=current_setting('p28.ttl_approval')::uuid;
set local role service_role;
select throws_ok(format($$ select public.ai_task_worker_succeed(%L::uuid,%L::uuid,%L::uuid,'{"reply":"TTL"}',true,'TTL action') $$,current_setting('p28.tenant_a'),current_setting('p28.ttl_task'),current_setting('p28.ttl_token')),'P0002',null,'Expired pending approval cannot be replayed before lazy expiry');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a3","role":"authenticated"}';
select lives_ok(format($$ select public.ai_approval_decide(%L::uuid,true,'Too late') $$,current_setting('p28.ttl_approval')),'Expired approval decision returns normally so expiry commits');
select is((select status from public.ai_approvals where id=current_setting('p28.ttl_approval')::uuid),'het_han','Expired proposal is durably marked het_han');
select is((select decided_by from public.ai_approvals where id=current_setting('p28.ttl_approval')::uuid),null::uuid,'System expiry does not attribute a human decision');
select is((select status from public.ai_tasks where id=current_setting('p28.ttl_task')::uuid),'huy','Expired proposal cancels its waiting task');
select is((select execution_state from public.ai_tasks where id=current_setting('p28.ttl_task')::uuid),'cancelled','Expired proposal synchronizes worker cancellation');
select throws_ok(format($$ select public.ai_approval_decide(%L::uuid,true,'Again') $$,current_setting('p28.ttl_approval')),'P0002',null,'Expired approval cannot be decided again');

-- A user with ai.use but without assignment permission cannot create a run.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a4","role":"authenticated"}';
select throws_ok(
  format($$ select public.ai_collaboration_create('Forbidden', jsonb_build_array(jsonb_build_object('key','x','agent_id',%L,'title','x'))) $$, current_setting('p28.agent')),
  '42501', null, 'Viewer cannot create a collaboration run');
select ok(not has_table_privilege('authenticated','public.ai_collaboration_runs','INSERT')
      and not has_table_privilege('authenticated','public.ai_collaboration_tasks','INSERT')
      and not has_table_privilege('authenticated','public.ai_collaboration_dependencies','INSERT')
      and not has_table_privilege('service_role','public.ai_collaboration_runs','INSERT')
      and not has_table_privilege('service_role','public.ai_collaboration_tasks','UPDATE')
      and not has_table_privilege('service_role','public.ai_collaboration_dependencies','DELETE'),
  'Browser and service roles cannot write collaboration tables directly');

-- Tenant B cannot read Tenant A's run, either through RPC or RLS.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002b1","role":"authenticated"}';
select throws_ok(format($$ select public.ai_collaboration_get(%L::uuid) $$, current_setting('p28.run')), 'P0002', null, 'Cross-tenant run detail is denied');
select is((select count(*)::int from public.ai_collaboration_runs), 0, 'RLS hides every Tenant A collaboration run from Tenant B');

-- Rejected proposal must not be returned as an existing success.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a2","role":"authenticated"}';
select set_config('p28.reject_run',(public.ai_collaboration_create('Rejected replay',jsonb_build_array(jsonb_build_object('key','proposal','agent_id',current_setting('p28.dispatch_agent'),'title','Rejected replay','scope',jsonb_build_array('dispatch.assign'))),'p28-idem-reject',1)->>'run_id'),true);
select set_config('p28.reject_task',(select task_id::text from public.ai_collaboration_tasks where run_id=current_setting('p28.reject_run')::uuid),true);
reset role;
set local role service_role;
select set_config('p28.reject_token',(public.ai_task_worker_claim(current_setting('p28.tenant_a')::uuid,current_setting('p28.reject_task')::uuid,'p28-worker')->>'claim_token'),true);
select public.ai_task_worker_start(current_setting('p28.tenant_a')::uuid,current_setting('p28.reject_task')::uuid,current_setting('p28.reject_token')::uuid);
select set_config('p28.reject_approval',(public.ai_task_worker_succeed(current_setting('p28.tenant_a')::uuid,current_setting('p28.reject_task')::uuid,current_setting('p28.reject_token')::uuid,'{"reply":"Rejected"}',true,'Reject action')->>'approval_id'),true);
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000002a3","role":"authenticated"}';
select lives_ok(format($$ select public.ai_approval_decide(%L::uuid,false,'Rejected') $$,current_setting('p28.reject_approval')),'A different human rejects proposal');
reset role;
set local role service_role;
select throws_ok(format($$ select public.ai_task_worker_succeed(%L::uuid,%L::uuid,%L::uuid,'{"reply":"Rejected"}',true,'Reject action') $$,current_setting('p28.tenant_a'),current_setting('p28.reject_task'),current_setting('p28.reject_token')),'P0002',null,'Rejected proposal replay is not successful');
select * from finish();
rollback;
