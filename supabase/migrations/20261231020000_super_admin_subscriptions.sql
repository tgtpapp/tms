-- =====================================================================
-- Super Admin: quản lý gói dịch vụ và phí sử dụng TMS (Mục 25, PHẦN II.4)
-- ---------------------------------------------------------------------
-- Ba gói chuẩn: Dùng thử (Trial, mặc định 14 ngày), Basic, Premium.
--  - Danh mục gói cấu hình được (không hard-code giá/hạn mức).
--  - Thuê bao theo tenant: gói hiện tại, trạng thái, ngày bắt đầu/hết hạn.
--  - RPC cấp/gia hạn/nâng/hạ cấp; RLS cách ly theo tenant.
--  - backend là nguồn quyết định quyền sử dụng (không chỉ ẩn nút).
-- =====================================================================

-- ---------- 1. Danh mục gói dịch vụ ----------
create table if not exists app.subscription_plans (
  code            text primary key,
  name            text not null,
  description     text,
  price           numeric(12, 2) not null default 0,
  price_currency  text not null default 'VND',
  billing_period  text not null default 'month' check (billing_period in ('month', 'year')),
  -- Trial: thời hạn mặc định (ngày). Basic/Premium: null = không giới hạn thời gian.
  trial_days      integer,
  -- Hạn mức (nullable = không giới hạn). Đơn vị cụ thể theo tính năng.
  max_users        integer,
  max_storage_mb   integer,
  max_ai_requests  integer,
  -- Tính năng được phép.
  features         jsonb not null default '[]'::jsonb,
  is_active        boolean not null default true,
  is_default       boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint subscription_plans_trial_days_valid check (
    trial_days is null or (trial_days > 0 and trial_days <= 90)
  )
);

comment on table app.subscription_plans is
  'Danh mục gói dịch vụ TMS (Trial, Basic, Premium). Giá/hạn mức cấu hình được.';

-- Seed ba gói chuẩn (Trial mặc định 14 ngày, không hard-code giá).
insert into app.subscription_plans (code, name, description, price, trial_days, is_active, is_default)
values
  ('trial', 'Dùng thử', 'Gói dùng thử để trải nghiệm TMS', 0, 14, true, true),
  ('basic', 'Basic', 'Gói dịch vụ cơ bản', 0, null, true, false),
  ('premium', 'Premium', 'Gói dịch vụ cao cấp', 0, null, true, false)
on conflict (code) do update set
  name = excluded.name, description = excluded.description,
  is_active = excluded.is_active;

-- ---------- 2. Thuê bao theo tenant ----------
create table if not exists app.tenant_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null unique references public.tenants (id) on delete cascade,
  plan_code       text not null references app.subscription_plans (code),
  status          text not null default 'active'
                  check (status in ('active', 'expired', 'suspended', 'cancelled')),
  started_at      timestamptz not null default now(),
  expires_at      timestamptz,
  billing_period  text not null default 'month' check (billing_period in ('month', 'year')),
  max_users       integer,
  max_storage_mb  integer,
  max_ai_requests integer,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_by      uuid,
  updated_at      timestamptz not null default now()
);

comment on table app.tenant_subscriptions is
  'Thuê bao gói dịch vụ của từng tenant. Trạng thái thuê bao độc lập với ON/OFF tenant.';

alter table app.tenant_subscriptions enable row level security;

-- Super Admin thấy mọi thuê bao.
drop policy if exists tenant_subscriptions_admin on app.tenant_subscriptions;
create policy tenant_subscriptions_admin on app.tenant_subscriptions
  for select using (app.is_platform_admin());

-- Chủ nhà xe chỉ thấy thuê bao của chính mình.
drop policy if exists tenant_subscriptions_tenant on app.tenant_subscriptions;
create policy tenant_subscriptions_tenant on app.tenant_subscriptions
  for select using (
    app.is_platform_admin()
    or (tenant_id = app.current_tenant_id())
  );

revoke all on app.subscription_plans from public, anon;
grant select on app.subscription_plans to authenticated;
grant select, insert, update, delete on app.subscription_plans to service_role;

revoke all on app.tenant_subscriptions from public, anon;
grant select on app.tenant_subscriptions to authenticated;
grant select, insert, update, delete on app.tenant_subscriptions to service_role;

-- ---------- 3. RPC: cấp/gia hạn/nâng/hạ cấp gói ----------

-- Cấp gói cho tenant (tạo thuê bao mới hoặc đổi gói hiện tại).
create or replace function public.subscription_assign(
  p_tenant_id uuid, p_plan_code text, p_reason text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_plan app.subscription_plans;
  v_sub app.tenant_subscriptions;
  v_expires timestamptz;
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được quản lý gói dịch vụ' using errcode = '42501';
  end if;

  select * into v_plan from app.subscription_plans where code = p_plan_code;
  if v_plan.id is null then
    raise exception 'Không tìm thấy gói' using errcode = 'P0002';
  end if;
  if not v_plan.is_active then
    raise exception 'Gói đang ngừng cung cấp' using errcode = '22023';
  end if;

  if not exists (select 1 from public.tenants where id = p_tenant_id) then
    raise exception 'Không tìm thấy nhà xe' using errcode = 'P0002';
  end if;

  -- Trial: thời hạn = trial_days.  gói trả phí: expires null (chưa cấu hình chu kỳ cụ thể).
  if v_plan.trial_days is not null then
    v_expires := now() + make_interval(days => v_plan.trial_days);
  end if;

  select * into v_sub from app.tenant_subscriptions where tenant_id = p_tenant_id;
  if v_sub.id is null then
    insert into app.tenant_subscriptions (
      tenant_id, plan_code, status, started_at, expires_at, billing_period,
      max_users, max_storage_mb, max_ai_requests, created_by
    ) values (
      p_tenant_id, p_plan_code, 'active', now(), v_expires, v_plan.billing_period,
      v_plan.max_users, v_plan.max_storage_mb, v_plan.max_ai_requests, auth.uid()
    );
  else
    update app.tenant_subscriptions
    set plan_code = p_plan_code, status = 'active',
        started_at = now(), expires_at = v_expires, billing_period = v_plan.billing_period,
        max_users = v_plan.max_users, max_storage_mb = v_plan.max_storage_mb,
        max_ai_requests = v_plan.max_ai_requests,
        updated_by = auth.uid(), updated_at = now()
    where id = v_sub.id;
  end if;

  perform app.platform_audit('subscription_assign', 'tenant_subscriptions', p_tenant_id::text,
    jsonb_build_object('plan', p_plan_code, 'reason', p_reason));

  return jsonb_build_object('ok', true, 'plan', p_plan_code, 'expires_at', v_expires);
end;
$$;

revoke execute on function public.subscription_assign(uuid, text, text) from public, anon;
grant execute on function public.subscription_assign(uuid, text, text) to authenticated;

-- Gia hạn gói (kéo dài thời hạn hiện tại hoặc gán thời hạn mới theo trial_days).
create or replace function public.subscription_renew(
  p_tenant_id uuid, p_days integer default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_sub app.tenant_subscriptions;
  v_new_expires timestamptz;
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được gia hạn gói' using errcode = '42501';
  end if;

  select * into v_sub from app.tenant_subscriptions where tenant_id = p_tenant_id;
  if v_sub.id is null then
    raise exception 'Nhà xe chưa có thuê bao' using errcode = 'P0002';
  end if;

  if p_days is not null then
    v_new_expires := greatest(coalesce(v_sub.expires_at, now()), now()) + make_interval(days => p_days);
  else
    -- Gia hạn theo chu kỳ hiện tại (month/year).
    v_new_expires := greatest(coalesce(v_sub.expires_at, now()), now())
      + case v_sub.billing_period when 'year' then make_interval(years => 1) else make_interval(months => 1) end;
  end if;

  update app.tenant_subscriptions
  set status = 'active', expires_at = v_new_expires,
      updated_by = auth.uid(), updated_at = now()
  where id = v_sub.id;

  perform app.platform_audit('subscription_renew', 'tenant_subscriptions', p_tenant_id::text,
    jsonb_build_object('days', p_days));

  return jsonb_build_object('ok', true, 'expires_at', v_new_expires);
end;
$$;

revoke execute on function public.subscription_renew(uuid, integer) from public, anon;
grant execute on function public.subscription_renew(uuid, integer) to authenticated;

-- RPC: xem thuê bao của tenant (Super Admin xem mọi tenant; tenant xem chính mình).
create or replace function public.subscription_status(p_tenant_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_sub app.tenant_subscriptions;
  v_plan app.subscription_plans;
  v_tid uuid := coalesce(p_tenant_id, app.current_tenant_id());
begin
  if not app.is_platform_admin() and v_tid is null then
    raise exception 'Không xác định được tenant' using errcode = '42501';
  end if;

  select * into v_sub from app.tenant_subscriptions where tenant_id = v_tid;
  if v_sub.id is null then
    return jsonb_build_object('ok', true, 'has_subscription', false);
  end if;
  select * into v_plan from app.subscription_plans where code = v_sub.plan_code;

  return jsonb_build_object(
    'ok', true, 'has_subscription', true,
    'plan', v_plan.name, 'plan_code', v_sub.plan_code,
    'status', v_sub.status, 'started_at', v_sub.started_at, 'expires_at', v_sub.expires_at,
    'max_users', v_sub.max_users, 'max_storage_mb', v_sub.max_storage_mb,
    'max_ai_requests', v_sub.max_ai_requests);
end;
$$;

revoke execute on function public.subscription_status(uuid) from public, anon;
grant execute on function public.subscription_status(uuid) to authenticated;

-- ---------- 4. Backend kiểm tra quyền sử dụng (không chỉ ẩn nút) ----------
-- Hàm kiểm tra thuê bao còn hiệu lực; RPC/EF gọi trước khi thực thi tính năng.
create or replace function app.subscription_active(p_tenant_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from app.tenant_subscriptions s
    where s.tenant_id = p_tenant_id
      and s.status = 'active'
      and (s.expires_at is null or s.expires_at > now())
  );
$$;
