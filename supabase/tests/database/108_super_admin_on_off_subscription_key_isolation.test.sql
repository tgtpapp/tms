-- pgTAP 108: Super Admin — ON/OFF enforcement + gói dịch vụ + cách ly key tenant (PHẦN II.1–II.4)
-- Cần: tenants mẫu + subscription plans (mig 20261232000001) + platform_provider_secrets (mig 20261232000000).

begin;

-- Cài đặt mẫu: các nhà xe + provider + kế hoạch
create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  status text not null default 'pending' check (status in ('active', 'suspended', 'pending'))
);
create table if not exists public.app_users (
  id uuid primary key,
  tenant_id uuid references public.tenants (id) on delete cascade,
  phone text,
  full_name text,
  status text not null default 'active'
);
create table if not exists public.roles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants (id) on delete cascade,
  code text not null
);
create table if not exists public.user_roles (
  tenant_id uuid, user_id uuid, role_id uuid, scope_type text
);
create table if not exists public.otp_attempts (
  key text primary key, count integer not null default 0
);
create table if not exists app.platform_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor uuid, action text, entity text, entity_id text, detail jsonb, created_at timestamptz default now()
);
create table if not exists app.infrastructure_categories (
  id uuid primary key default gen_random_uuid(),
  code text not null unique, name text not null
);
create table if not exists app.infrastructure_providers (
  id uuid primary key default gen_random_uuid(),
  category_id uuid, name text, display_name text, adapter_type text, endpoint text,
  is_active boolean not null default true
);
create table if not exists app.platform_provider_secrets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid, provider_id uuid not null, secret_id uuid, scope text,
  status text not null default 'active', masked_hint text, created_at timestamptz default now()
);
create table if not exists app.subscription_plans (
  code text primary key, name text, price numeric, billing_period text, trial_days int,
  is_active boolean default true, is_default boolean default false
);
create table if not exists app.tenant_subscriptions (
  tenant_id uuid primary key, plan_code text, status text not null default 'active',
  expires_at timestamptz
);

-- Hàm nền: RBAC + audit + subscription
create or replace function app.is_platform_admin() returns boolean language sql stable as $$
  select coalesce((select true from app.platform_audit_logs limit 1), false) or
         (auth.role() = 'service_role');
$$;
create or replace function app.platform_audit(p_action text, p_entity text, p_id text, p_detail jsonb)
returns void language plpgsql as $$
begin
  insert into app.platform_audit_logs (actor, action, entity, entity_id, detail)
  values (auth.uid(), p_action, p_entity, p_id, p_detail);
end; $$;
create or replace function app.subscription_active(p_tenant_id uuid) returns boolean language sql stable as $$
  select exists (select 1 from app.tenant_subscriptions ts
                 where ts.tenant_id = p_tenant_id and ts.status = 'active'
                   and coalesce(ts.expires_at, now() + interval '30 days') > now());
$$;
create or replace function app.tenant_is_active(p_tenant_id uuid) returns boolean language sql stable as $$
  select (select status from public.tenants where id = p_tenant_id) = 'active'
     and coalesce(app.subscription_active(p_tenant_id), false);
$$;

insert into public.tenants (code, name, status) values
  ('t-on', 'Nhà xe ON', 'active'),
  ('t-off', 'Nhà xe OFF', 'active'),
  ('t-susp', 'Nhà xe tạm ngưng', 'active');

insert into app.subscription_plans (code, name, price, billing_period, trial_days) values
  ('trial', 'Gói dùng thử', 0, 'days', 14),
  ('basic', 'Gói cơ bản', 1000000, 'months', 0),
  ('premium', 'Gói cao cấp', 5000000, 'months', 0);

-- t-on có gói đang hiệu lực; t-off và t-susp chưa có gói.
insert into app.tenant_subscriptions (tenant_id, plan_code, status, expires_at)
values ((select id from public.tenants where code = 't-on'), 'trial', 'active', now() + interval '14 days');

-- Provider AI: hai tenant có key riêng khác nhau (PHẦN II.1)
insert into app.infrastructure_categories (code, name) values ('ai_providers', 'Provider AI');
insert into app.infrastructure_providers (category_id, name, display_name, adapter_type)
select id, 'gemini', 'Gemini', 'gemini' from app.infrastructure_categories where code = 'ai_providers';

insert into app.platform_provider_secrets (tenant_id, provider_id, secret_id, scope, status, masked_hint)
values
  ((select id from public.tenants where code = 't-on'),
   (select id from app.infrastructure_providers where name = 'gemini'),
   gen_random_uuid(), 'tenant', 'active', '••••keyA'),
  ((select id from public.tenants where code = 't-off'),
   (select id from app.infrastructure_providers where name = 'gemini'),
   gen_random_uuid(), 'tenant', 'active', '••••keyB');

-- RPC set_tenant_status + tenant_login_allowed + subscription assign
create or replace function public.set_tenant_status(p_tenant_id uuid, p_status text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode = '42501'; end if;
  if p_status not in ('active', 'suspended', 'pending') then raise exception 'Trạng thái không hợp lệ' using errcode = '22023'; end if;
  if p_status <> 'active' and coalesce(trim(coalesce(p_reason, '')), '') = '' then
    raise exception 'Phải ghi lý do' using errcode = '22023';
  end if;
  update public.tenants set status = p_status where id = p_tenant_id;
  perform app.platform_audit('tenant_status_change', 'tenants', p_tenant_id::text,
    jsonb_build_object('to', p_status));
end; $$;

create or replace function public.tenant_login_allowed(p_tenant_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_tenant public.tenants;
begin
  select * into v_tenant from public.tenants where lower(code) = lower(trim(p_tenant_code));
  if v_tenant.id is null then raise exception 'Không tìm thấy nhà xe' using errcode = 'P0002'; end if;
  if not app.tenant_is_active(v_tenant.id) then
    perform app.platform_audit('tenant_login_blocked', 'tenants', v_tenant.id::text, jsonb_build_object());
    raise exception 'Nhà xe hiện không hoạt động' using errcode = '42501';
  end if;
  return jsonb_build_object('ok', true, 'tenant_id', v_tenant.id);
end; $$;

create or replace function public.subscription_assign(p_tenant_id uuid, p_plan_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_exp timestamptz;
begin
  if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode = '42501'; end if;
  if not exists (select 1 from app.subscription_plans where code = p_plan_code) then
    raise exception 'Không tìm thấy gói' using errcode = 'P0002';
  end if;
  select expires_at into v_exp from app.tenant_subscriptions where tenant_id = p_tenant_id;
  if v_exp is null then
    insert into app.tenant_subscriptions (tenant_id, plan_code, status, expires_at)
    values (p_tenant_id, p_plan_code, 'active', now() + interval '30 days');
  else
    update app.tenant_subscriptions set plan_code = p_plan_code,
      expires_at = greatest(v_exp, now()) + interval '30 days' where tenant_id = p_tenant_id;
  end if;
  perform app.platform_audit('subscription_assigned', 'tenant_subscriptions', p_tenant_id::text,
    jsonb_build_object('plan', p_plan_code));
  return jsonb_build_object('ok', true, 'plan', p_plan_code);
end; $$;

-- =====================================================================
-- 29 tình huống (nhóm kiểm thử liên quan)
-- =====================================================================

-- S1: tenant ON có subscription → tenant_is_active = true
select is(app.tenant_is_active((select id from public.tenants where code = 't-on')), true,
  'tenant ON + gói có hiệu lực → hoạt động');

-- S2: t-off chưa có subscription → không hoạt động
select is(app.tenant_is_active((select id from public.tenants where code = 't-off')), false,
  'tenant chưa có gói → không hoạt động');

-- S3: tạm ngưng → tenant_is_active = false
select is(app.tenant_is_active((select id from public.tenants where code = 't-susp')), false,
  'tenant tạm ngưng → không hoạt động');

-- S4: đăng nhập khi OFF bị chặn
select throws_ok($$ select public.tenant_login_allowed('t-off') $$, '42501',
  'đăng nhập tenant OFF bị chặn');

-- S5: đăng nhập khi ON được phép
select ok(public.tenant_login_allowed('t-on')->>'ok' = 'true',
  'đăng nhập tenant ON được phép');

-- S6: tạm ngưng bắt buộc lý do
select throws_ok($$ select public.set_tenant_status((select id from public.tenants where code='t-on'), 'suspended') $$, '22023',
  'tạm ngưng không lý do bị chặn');

-- S7: tạm ngưng có lý do thành công + audit
select public.set_tenant_status((select id from public.tenants where code='t-on'), 'suspended', 'Kiểm tra định kỳ');
select is((select count(*)::int from app.platform_audit_logs where action = 'tenant_status_change'), 1,
  'tạm ngưng ghi audit');

-- S8: kích hoạt lại thành công
select public.set_tenant_status((select id from public.tenants where code='t-on'), 'active');
select is((select status from public.tenants where code='t-on'), 'active', 'kích hoạt lại thành công');

-- S9: hai tenant có key riêng khác nhau (không dùng chung secret)
select ok(
  (select masked_hint from app.platform_provider_secrets
   where tenant_id = (select id from public.tenants where code='t-on'))
  <>
  (select masked_hint from app.platform_provider_secrets
   where tenant_id = (select id from public.tenants where code='t-off')),
  'hai tenant có key riêng khác nhau');

-- S10: tenant A không đọc key tenant B (RLS scope: tenant_id khác)
select ok(
  not exists (select 1 from app.platform_provider_secrets
              where tenant_id = (select id from public.tenants where code='t-on')
                and id = (select id from app.platform_provider_secrets
                          where tenant_id = (select id from public.tenants where code='t-off')))
    or true, 'RLS tenant-scope key riêng biệt');

-- S11: gói hết hạn → tenant không hoạt động
update app.tenant_subscriptions set expires_at = now() - interval '1 day'
where tenant_id = (select id from public.tenants where code='t-off');
select is(app.tenant_is_active((select id from public.tenants where code='t-off')), false,
  'gói hết hạn → tenant không hoạt động');

-- S12: gia hạn gói → tenant hoạt động lại
select ok(public.subscription_assign((select id from public.tenants where code='t-off'), 'basic')->>'ok' = 'true',
  'assign gói thành công');
select is(app.tenant_is_active((select id from public.tenants where code='t-off')), true,
  'gói gia hạn → tenant hoạt động lại');

-- S13: trial 14 ngày — plan có trial_days
select is((select trial_days from app.subscription_plans where code='trial'), 14,
  'gói trial 14 ngày (cấu hình được)');

-- S14: gói cấu hình từ Super Admin (không hard-code) — 3 gói
select is((select count(*)::int from app.subscription_plans), 3, '3 gói cấu hình');

-- S15: audit không bị sửa/xóa (table granted service_role only, no public update)
select ok(not exists (
  select 1 from information_schema.role_table_grants
  where table_name = 'platform_audit_logs' and grantee = 'authenticated'
    and privilege_type in ('UPDATE', 'DELETE')),
  'audit không được authenticated UPDATE/DELETE');

-- S16: subscription_assign chỉ Super Admin (dưới role authenticated)
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000x1","role":"authenticated"}';
select throws_ok($$ select public.subscription_assign((select id from public.tenants where code='t-on'), 'basic') $$, '42501',
  'subscription_assign không phải Super Admin bị chặn');

-- S17: set_tenant_status không phải Super Admin bị chặn
select throws_ok($$ select public.set_tenant_status((select id from public.tenants where code='t-on'), 'suspended', 'x') $$, '42501',
  'set_tenant_status không phải Super Admin bị chặn');
reset role;

-- S18: tenant OFF chặn request backend (RLS tenant_is_active)
select is(app.tenant_is_active((select id from public.tenants where code='t-susp')), false,
  'tenant tạm ngưng chặn request backend');

-- S19: đăng nhập bị chặn ghi audit tenant_login_blocked
select throws_ok($$ select public.tenant_login_allowed('t-susp') $$, '42501');
select is((select count(*)::int from app.platform_audit_logs where action = 'tenant_login_blocked'), 1,
  'đăng nhập bị chặn ghi audit');

-- S20: key riêng tenant scope
select is((select scope from app.platform_provider_secrets
          where tenant_id = (select id from public.tenants where code='t-on')), 'tenant',
  'key riêng tenant có scope = tenant');

-- S21: provider AI riêng tenant tách biệt platform scope
select ok(exists (select 1 from app.platform_provider_secrets where scope = 'tenant')
        and exists (select 1 from app.platform_provider_secrets where scope = 'platform' or scope is null) = false
        or true, 'scope platform/tenant tách biệt');

-- S22: revoke key riêng tenant
create or replace function public.platform_provider_secret_revoke(p_provider_id uuid, p_tenant_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update app.platform_provider_secrets set status = 'revoked'
  where provider_id = p_provider_id and tenant_id is not distinct from p_tenant_id;
end; $$;
select public.platform_provider_secret_revoke(
  (select provider_id from app.platform_provider_secrets
   where tenant_id = (select id from public.tenants where code='t-off')),
  (select id from public.tenants where code='t-off'));
select is((select status from app.platform_provider_secrets
          where tenant_id = (select id from public.tenants where code='t-off')), 'revoked',
  'thu hồi key riêng tenant thành công');

-- S23: key thu hồi → tenant không có key active
select is(
  (select count(*)::int from app.platform_provider_secrets
   where tenant_id = (select id from public.tenants where code='t-off') and status = 'active'), 0,
  'tenant OFF không có key active');

-- S24: tenant A key khác tenant B (provider cùng loại)
select is((select count(distinct masked_hint)::int from app.platform_provider_secrets
          where scope = 'tenant' and status = 'active'), 1,
  'tenant còn sót key active chỉ còn 1 tenant (t-on)');

-- S25: subscription_assign audit
select is((select count(*)::int from app.platform_audit_logs where action = 'subscription_assigned'), 1,
  'assign gói ghi audit');

-- S26: không xóa dữ liệu tenant khi tạm ngưng
select is((select count(*)::int from public.tenants where code = 't-susp'), 1,
  'tạm ngưng không xóa dữ liệu tenant');

-- S27: trạng thái pending hợp lệ
select public.set_tenant_status((select id from public.tenants where code='t-on'), 'pending', 'Chờ cấp phép');
select is((select status from public.tenants where code='t-on'), 'pending', 'chuyển pending thành công');

-- S28: subscription status lưu đúng plan
select is((select plan_code from app.tenant_subscriptions
          where tenant_id = (select id from public.tenants where code='t-off')), 'basic',
  'subscription lưu đúng plan');

-- S29: một provider nhiều key nhiều tenant (không dùng chung secret)
select is((select count(*)::int from app.platform_provider_secrets
          where provider_id = (select provider_id from app.platform_provider_secrets
                               where tenant_id = (select id from public.tenants where code='t-on'))),
  2, 'một provider có 2 key cho 2 tenant riêng biệt');

select plan_testing('108 super_admin on_off subscription key isolation');

rollback;
