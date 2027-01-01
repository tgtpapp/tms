-- SA08 delegated platform-account security contract.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select is((select count(*)::int from public.platform_owner where singleton=true),1,
  'Primary platform owner is anchored exactly once');
select ok(exists (
  select 1 from public.platform_owner po
  where po.owner_email='tgtp.app@gmail.com'
    and (po.user_id is null or exists (
      select 1 from auth.users au
      where au.id=po.user_id and lower(au.email)=po.owner_email
    ))
), 'The primary owner anchor is stable and binds to the Auth user when present');
select ok((select po.user_id is null or exists(select 1 from public.platform_admins pa where pa.user_id=po.user_id)
  from public.platform_owner po where po.singleton=true),
  'The primary owner is always present in the legacy platform membership list when an Auth identity exists');

select ok((select relrowsecurity from pg_class where oid='public.platform_admin_permissions'::regclass),
  'Delegated permission assignments have RLS enabled');
select ok((select relrowsecurity from pg_class where oid='public.platform_admin_permission_catalog'::regclass),
  'Permission catalog has RLS enabled');

select is((select count(*)::int from public.platform_admin_permission_catalog where module_code <> 'SA08'),20,
  'Delegated catalog contains view/manage permissions for SA01-SA07 and SA09-SA11');
select ok(exists(select 1 from public.platform_admin_permission_catalog where permission_code='SA11.view')
  and exists(select 1 from public.platform_admin_permission_catalog where permission_code='SA11.manage'),
  'SA11 Wallet permissions remain available for explicit owner delegation');
select ok(not exists(select 1 from public.platform_admin_permission_catalog_list_placeholder),
  'placeholder');
select ok((select relrowsecurity from pg_class where oid='public.platform_admin_invites'::regclass),
  'Invitation records have RLS enabled');
select ok((select relrowsecurity from pg_class where oid='public.platform_admin_account_locks'::regclass),
  'Temporary account lock records have RLS enabled');
select ok(not has_table_privilege('authenticated','public.platform_admin_permissions','SELECT')
  and not has_table_privilege('authenticated','public.platform_admin_permissions','INSERT')
  and not has_table_privilege('authenticated','public.platform_admin_permissions','UPDATE')
  and not has_table_privilege('authenticated','public.platform_admin_permissions','DELETE'),
  'Browser cannot read or mutate delegated permissions directly');
select ok(not has_table_privilege('authenticated','public.platform_admin_invites','SELECT')
  and not has_table_privilege('authenticated','public.platform_admin_invites','INSERT')
  and not has_table_privilege('authenticated','public.platform_admin_invites','UPDATE')
  and not has_table_privilege('authenticated','public.platform_admin_invites','DELETE'),
  'Browser cannot read or mutate invitations directly');
select ok(not has_table_privilege('authenticated','public.platform_admin_account_locks','SELECT')
  and not has_table_privilege('authenticated','public.platform_admin_account_locks','INSERT')
  and not has_table_privilege('authenticated','public.platform_admin_account_locks','UPDATE')
  and not has_table_privilege('authenticated','public.platform_admin_account_locks','DELETE'),
  'Browser cannot read or mutate temporary account locks directly');

select is((select count(*)::int from public.platform_admin_permission_catalog),20,
  'Permission catalog contains view/manage capabilities for SA01-SA10');
select ok(exists (
  select 1 from pg_trigger
  where tgrelid='public.platform_admins'::regclass
    and tgname='platform_admins_protect_owner_delete'
    and not tgisinternal
), 'Database trigger prevents deletion of the primary owner');
select ok(exists (
  select 1 from pg_trigger
  where tgrelid='public.platform_admins'::regclass
    and tgname='platform_admins_protect_owner_update'
    and not tgisinternal
), 'Database trigger prevents changing the primary owner identity');
select ok(exists (
  select 1 from pg_trigger
  where tgrelid='public.platform_admin_account_locks'::regclass
    and tgname='platform_admin_account_locks_protect_owner'
    and not tgisinternal
), 'Database trigger prevents locking the primary owner');

select ok(position('app.is_platform_owner()' in pg_get_functiondef('public.platform_admins_list()'::regprocedure))>0,
  'Legacy Super Admin list RPC is now owner-only');
select ok(position('app.is_platform_owner()' in pg_get_functiondef('public.platform_lock_admin(uuid,text)'::regprocedure))>0,
  'Legacy revoke RPC is now owner-only');
select ok(position('auth.uid()' in pg_get_functiondef('public.platform_admin_invite_status_for_me()'::regprocedure))>0,
  'Invitee can only query their own invitation status');
select ok(position('email_confirmed_at' in pg_get_functiondef('public.platform_admin_approve_invite(uuid,text[])'::regprocedure))>0,
  'Approval requires a verified email');
select ok(position('app.is_platform_owner()' in pg_get_functiondef('public.platform_admin_permissions_set(uuid,text[])'::regprocedure))>0,
  'Only primary owner can grant or change secondary permissions');
select ok(position('app.is_platform_owner()' in pg_get_functiondef('public.platform_admin_account_lock(uuid,text)'::regprocedure))>0
  and position('app.is_platform_owner()' in pg_get_functiondef('public.platform_admin_account_unlock(uuid,text)'::regprocedure))>0,
  'Only primary owner can temporarily lock or unlock a secondary account');
select ok(position('app.is_platform_owner()' in pg_get_functiondef('public.platform_admin_account_revoke(uuid,text)'::regprocedure))>0
  and position('delete from public.platform_admins' in pg_get_functiondef('public.platform_admin_account_revoke(uuid,text)'::regprocedure))>0
  and position('insert into public.audit_logs' in pg_get_functiondef('public.platform_admin_account_revoke(uuid,text)'::regprocedure))>0
  and position('platform_lock_admin' in pg_get_functiondef('public.platform_admin_account_revoke(uuid,text)'::regprocedure))=0,
  'Dedicated account revocation RPC is owner-only, removes membership and writes its own audit event');
select ok(position('platform_admin_account_locks' in pg_get_functiondef('app.is_platform_admin()'::regprocedure))>0,
  'A temporarily locked secondary account fails the central platform-admin identity check');
select ok(position('module_code <> ''SA08''' in pg_get_functiondef('public.platform_admin_permission_catalog_list()'::regprocedure))>0
  and position('module_code <> ''SA08''' in pg_get_functiondef('public.platform_admin_approve_invite(uuid,text[])'::regprocedure))>0
  and position('module_code <> ''SA08''' in pg_get_functiondef('public.platform_admin_permissions_set(uuid,text[])'::regprocedure))>0,
  'Secondary account management permissions remain reserved to the primary owner');

select ok(
  exists(select 1 from pg_policies where schemaname='public' and tablename='tenants' and policyname='tenants_select' and qual like '%has_platform_admin_permission%' and qual like '%SA02.view%')
  and exists(select 1 from pg_policies where schemaname='app' and tablename='infrastructure_components' and policyname='infra_components_select' and qual like '%SA05.view%')
  and exists(select 1 from pg_policies where schemaname='app' and tablename='migration_jobs' and policyname='migration_jobs_select' and qual like '%SA07.view%')
  and exists(select 1 from pg_policies where schemaname='app' and tablename='provider_credentials' and policyname='provider_credentials_platform_select' and qual like '%SA05.view%')
  and exists(select 1 from pg_policies where schemaname='app' and tablename='provider_credentials' and policyname='provider_credentials_platform_update' and qual like '%SA05.manage%' and with_check like '%SA05.manage%'),
  'Direct RLS access to tenants, infrastructure, migrations and platform credentials uses delegated permissions'
);

select is(array(
  select n.nspname||'.'||p.proname
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','app') and p.prokind='f'
    and pg_get_functiondef(p.oid) like '%app.is_platform_admin()%'
    and not (n.nspname='app' and p.proname in ('is_platform_admin','has_platform_admin_permission','has_any_platform_admin_permission'))
    and not (n.nspname='public' and p.proname in ('my_account_context','platform_admin_my_permissions'))
  order by 1
), '{}'::text[], 'No platform operation is left on the broad all-admin guard');

select ok(position('app.has_platform_admin_permission' in pg_get_functiondef('public.platform_create_tenant(text,text,text,text,text,integer)'::regprocedure))>0,
  'Tenant creation uses explicit SA02 manage permission');
select ok(position('app.has_platform_admin_permission' in pg_get_functiondef('public.platform_ai_model_registry_list()'::regprocedure))>0,
  'AI model listing uses explicit SA04 view permission');
select ok(position('app.has_platform_admin_permission' in pg_get_functiondef('public.platform_infrastructure_list()'::regprocedure))>0,
  'Infrastructure listing uses explicit SA05 view permission');
select ok(position('app.has_platform_admin_permission' in pg_get_functiondef('public.platform_audit_logs_list(integer,integer)'::regprocedure))>0,
  'Platform audit listing uses explicit SA06 view permission');
select ok(position('app.has_platform_admin_permission' in pg_get_functiondef('public.platform_migration_list_jobs()'::regprocedure))>0,
  'Platform migration listing uses explicit SA07 view permission');
select ok(position('app.has_platform_admin_permission(''SA11.view'')' in pg_get_functiondef('public.platform_wallet_summary()'::regprocedure))>0
  and position('app.has_platform_admin_permission(''SA11.view'')' in pg_get_functiondef('public.platform_wallet_ledger_list(integer)'::regprocedure))>0
  and position('app.has_platform_admin_permission(''SA11.view'')' in pg_get_functiondef('public.platform_wallet_sms_pricing_get()'::regprocedure))>0,
  'SA11 wallet reads require explicit view permission');
select ok(position('app.has_platform_admin_permission(''SA11.manage'')' in pg_get_functiondef('public.platform_wallet_deposit_intent_create(bigint,text)'::regprocedure))>0
  and position('app.has_platform_admin_permission(''SA11.manage'')' in pg_get_functiondef('public.platform_wallet_sms_pricing_set(integer,text)'::regprocedure))>0,
  'SA11 wallet writes require explicit manage permission');


-- Behavioral tests with three disposable Auth identities.
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-4000-8000-0000000000a1','tgtp.app@gmail.com',now()),
 ('00000000-0000-4000-8000-0000000000a2','secondary-sa@test.local',now()),
 ('00000000-0000-4000-8000-0000000000a3','invitee-sa@test.local',now());
update public.platform_owner set user_id='00000000-0000-4000-8000-0000000000a1' where singleton=true;
insert into public.platform_admins(user_id) values
 ('00000000-0000-4000-8000-0000000000a1'),
 ('00000000-0000-4000-8000-0000000000a2');
insert into public.platform_admin_permissions(user_id,permission_code,granted_by)
values ('00000000-0000-4000-8000-0000000000a2','SA05.manage','00000000-0000-4000-8000-0000000000a1');
insert into public.platform_admin_invites(id,email,user_id,status,invited_by,expires_at)
values ('00000000-0000-4000-8000-0000000000a4','invitee-sa@test.local',
        '00000000-0000-4000-8000-0000000000a3','sent',
        '00000000-0000-4000-8000-0000000000a1',now()+interval '1 day');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-0000000000a2';
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000a2","role":"authenticated"}';
select ok(not app.is_platform_owner(), 'Secondary account is not the primary owner');
select ok(app.is_platform_admin(), 'Approved secondary remains a platform admin identity');
select ok(app.has_platform_admin_permission('SA05.manage'), 'Secondary receives explicitly granted manage permission');
select ok(app.has_platform_admin_permission('SA05.view'), 'Manage permission also grants view');
select ok(not app.has_platform_admin_permission('SA02.view'), 'Secondary cannot read an unassigned module');
select ok(app.has_any_platform_admin_permission(), 'A delegated account can write audit events for its assigned work');

select throws_ok('select public.platform_wallet_ledger_list(10)', '42501', null,
  'Secondary without SA11.view cannot read the platform wallet');
select throws_ok('select public.platform_wallet_deposit_intent_create(10000,''sa11-view-001'')', '42501', null,
  'Secondary without SA11.manage cannot create a wallet deposit intent');
insert into public.platform_admin_permissions(user_id,permission_code,granted_by)
values ('00000000-0000-4000-8000-0000000000a2','SA11.view','00000000-0000-4000-8000-0000000000a1');
select lives_ok('select count(*) from public.platform_wallet_ledger_list(10)',
  'SA11.view permits wallet ledger reads');
select throws_ok('select public.platform_wallet_deposit_intent_create(10000,''sa11-view-002'')', '42501', null,
  'SA11.view alone cannot create wallet deposit intents');
insert into public.platform_admin_permissions(user_id,permission_code,granted_by)
values ('00000000-0000-4000-8000-0000000000a2','SA11.manage','00000000-0000-4000-8000-0000000000a1');
select ok(app.has_platform_admin_permission('SA11.view'),
  'SA11.manage also grants the corresponding view capability');
select lives_ok('select public.platform_wallet_deposit_intent_create(10000,''sa11-manage-001'')',
  'SA11.manage permits wallet deposit intent creation');
select throws_ok('select public.platform_admin_accounts_list()', '42501', null,
  'Secondary cannot list platform accounts');
select throws_ok('select public.platform_admin_invite_create(''blocked@example.test'')', '42501', null,
  'Secondary cannot invite new platform accounts');
select throws_ok('select public.platform_admin_permissions_set(''00000000-0000-4000-8000-0000000000a1''::uuid, ARRAY[''SA02.view''])', '42501', null,
  'Secondary cannot grant or modify permissions');
select throws_ok('select public.platform_lock_admin(''00000000-0000-4000-8000-0000000000a1''::uuid, ''attempt'')', '42501', null,
  'Secondary cannot revoke the primary owner');
select throws_ok('select public.platform_admin_account_revoke(''00000000-0000-4000-8000-0000000000a1''::uuid, ''attempt'')', '42501', null,
  'Secondary cannot use the explicit revoke RPC');
select throws_ok('select public.platform_admin_account_revoke(''00000000-0000-4000-8000-0000000000a2''::uuid, ''self revoke'')', '42501', null,
  'Secondary cannot revoke its own platform membership');
select throws_ok('select public.platform_admin_account_lock(''00000000-0000-4000-8000-0000000000a1''::uuid, ''attempt'')', '42501', null,
  'Secondary cannot temporarily lock the primary owner');
select throws_ok('select public.platform_admin_account_unlock(''00000000-0000-4000-8000-0000000000a1''::uuid, ''attempt'')', '42501', null,
  'Secondary cannot unlock the primary owner');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-0000000000a1';
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}';
select ok(app.is_platform_owner(), 'The anchored primary owner is recognized by immutable user id');
select is((select count(*)::int from public.platform_admin_accounts_list()), 2,
  'Primary owner can list the owner and approved secondary account');
select ok((select is_owner from public.platform_admin_accounts_list()
           where user_id='00000000-0000-4000-8000-0000000000a1'),
  'Account listing marks the primary owner from the server-side anchor');
select throws_ok('select public.platform_admin_approve_invite(''00000000-0000-4000-8000-0000000000a4''::uuid, ARRAY[]::text[])',
  '22023', null, 'Owner cannot approve a secondary account without explicit permissions');
select is(public.platform_admin_approve_invite('00000000-0000-4000-8000-0000000000a4', ARRAY['SA02.manage']),
  '00000000-0000-4000-8000-0000000000a3'::uuid,
  'Primary owner can approve a verified invite and grant selected permissions');
select lives_ok('select public.platform_admin_permissions_set(''00000000-0000-4000-8000-0000000000a2''::uuid, ARRAY[''SA04.view''])',
  'Primary owner can change a secondary account permission set');
select throws_ok('select public.platform_admin_account_lock(''00000000-0000-4000-8000-0000000000a1''::uuid, ''Cannot lock root'')',
  '42501', null, 'Even the primary owner cannot temporarily lock the root account');
select lives_ok('select public.platform_admin_account_lock(''00000000-0000-4000-8000-0000000000a2''::uuid, ''Temporary security review'')',
  'Primary owner can temporarily lock a secondary account');
select ok((select is_locked from public.platform_admin_accounts_list()
           where user_id='00000000-0000-4000-8000-0000000000a2'),
  'Account list exposes temporary lock state to the owner');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-0000000000a2';
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000a2","role":"authenticated"}';
select ok(not app.is_platform_admin(), 'Locked secondary account loses platform identity immediately');
select ok(not app.has_platform_admin_permission('SA04.view'), 'Locked secondary account loses every module permission');
select ok(not app.has_any_platform_admin_permission(), 'Locked secondary account cannot write platform audit events');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-0000000000a1';
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}';
select lives_ok('select public.platform_admin_account_unlock(''00000000-0000-4000-8000-0000000000a2''::uuid, ''Security review cleared'')',
  'Primary owner can unlock the secondary account');
select ok(not (select is_locked from public.platform_admin_accounts_list()
               where user_id='00000000-0000-4000-8000-0000000000a2'),
  'Account list clears the temporary lock after unlock');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-0000000000a2';
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000a2","role":"authenticated"}';
select ok(app.is_platform_admin(), 'Unlocked secondary account regains its platform identity');
select ok(app.has_platform_admin_permission('SA04.view'), 'Unlocked secondary account regains its prior permissions');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-0000000000a1';
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}';
select throws_ok('select public.platform_admin_account_revoke(''00000000-0000-4000-8000-0000000000a1''::uuid, ''Cannot revoke root'')',
  '42501', null, 'Primary owner cannot revoke their own root account');
select lives_ok('select public.platform_admin_account_revoke(''00000000-0000-4000-8000-0000000000a2''::uuid, ''End of security test'')',
  'Primary owner can revoke a secondary account through the dedicated revoke RPC');
select ok(not exists(select 1 from public.platform_admins where user_id='00000000-0000-4000-8000-0000000000a2'),
  'Revocation removes secondary membership');
select ok(exists(select 1 from public.platform_audit_logs_list(200,0)
                 where actor_id='00000000-0000-4000-8000-0000000000a1'
                   and action='revoke' and entity='platform_admins'
                   and entity_id='00000000-0000-4000-8000-0000000000a2'),
  'Revocation is recorded and visible through the platform audit RPC');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-0000000000a3';
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000a3","role":"authenticated"}';
select ok(app.is_platform_admin(), 'Approved invitee receives platform membership only after owner approval');
select ok(app.has_platform_admin_permission('SA02.view'), 'Approved invitee receives the selected module permission');
select is(public.platform_admin_invite_status_for_me(), 'approved',
  'Invitee can read only their own final invitation status');
reset role;

select throws_ok(
  'delete from public.platform_admins where user_id = ''00000000-0000-4000-8000-0000000000a1''::uuid',
  '42501', null, 'Database trigger prevents direct deletion of the primary owner membership');

select * from finish();
rollback;
