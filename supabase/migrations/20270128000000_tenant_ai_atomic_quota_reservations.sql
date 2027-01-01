-- Atomic tenant AI quota reservations. One logical provider request consumes one unit;
-- concurrent requests serialize on the tenant row before a reservation is accepted.
begin;

create table if not exists public.tenant_ai_usage_reservations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  usage_month date not null,
  capability text not null check (capability in ('text','image','audio','embedding')),
  provider text not null check (provider ~ '^[a-z][a-z0-9_-]{1,39}$'),
  model_id text not null check (model_id ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  reserved_units integer not null check (reserved_units between 1 and 4),
  consumed_units integer not null default 0 check (consumed_units between 0 and reserved_units),
  status text not null default 'reserved' check (status in ('reserved','finalized','released','expired')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  finalized_at timestamptz
);
create index if not exists tenant_ai_usage_reservations_active_idx
  on public.tenant_ai_usage_reservations (tenant_id, usage_month, expires_at)
  where status = 'reserved';
alter table public.tenant_ai_usage_reservations enable row level security;
revoke all on public.tenant_ai_usage_reservations from public, anon, authenticated;
grant select, insert, update on public.tenant_ai_usage_reservations to service_role;

create or replace function public.svc_tenant_ai_quota_reserve(
  p_tenant uuid,
  p_capability text,
  p_provider text,
  p_model_id text,
  p_units integer default 1,
  p_ttl_seconds integer default 300
)
returns table (reservation_id uuid, quota_limit integer, quota_used bigint)
language plpgsql security definer set search_path = ''
as $$
declare
  v_policy public.tenant_gemini_model_policies;
  v_limit integer;
  v_used bigint := 0;
  v_month date := date_trunc('month', (now() at time zone 'utc'))::date;
  v_id uuid;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role'
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Chỉ máy chủ được đặt trước hạn mức AI' using errcode = '42501';
  end if;
  if p_tenant is null or coalesce(p_capability, '') not in ('text','image','audio','embedding')
     or p_provider is null or p_provider !~ '^[a-z][a-z0-9_-]{1,39}$'
     or p_model_id is null or p_model_id !~ '^[a-z0-9][a-z0-9._-]{0,99}$'
     or p_units is null or p_units not between 1 and 4
     or p_ttl_seconds is null or p_ttl_seconds not between 30 and 1800 then
    raise exception 'Dữ liệu đặt trước hạn mức AI không hợp lệ' using errcode = '22023';
  end if;

  -- All reservations for one tenant serialize here, preventing concurrent quota overspend.
  perform 1 from public.tenants t where t.id = p_tenant for update;
  if not found then raise exception 'Không tìm thấy nhà xe' using errcode = 'P0002'; end if;

  select * into v_policy
    from public.tenant_gemini_model_policies p
   where p.tenant_id = p_tenant
   for update;
  if not found or not coalesce(v_policy.enabled, false) then
    raise exception 'policy_disabled' using errcode = '42501';
  end if;
  if not exists (
    select 1 from app.ai_allocatable_models(v_policy.allowed_models) a
     where a.provider = p_provider
       and a.capability = p_capability
       and a.model_id = p_model_id
       and (a.pricing_class = 'free'
            or (a.pricing_class = 'paid' and v_policy.allow_paid_models)
            or (a.pricing_class = 'unverified' and v_policy.allow_unverified_models))
  ) then
    raise exception 'model_not_allocated' using errcode = '42501';
  end if;

  update public.tenant_ai_usage_reservations r
     set status = 'expired', finalized_at = now()
   where r.tenant_id = p_tenant and r.status = 'reserved' and r.expires_at <= now();

  v_limit := v_policy.monthly_request_quota;
  select
    coalesce((select sum(d.success_count + d.failure_count)
                from public.tenant_ai_usage_daily d
               where d.tenant_id = p_tenant and d.usage_date >= v_month), 0)
    + coalesce((select sum(r.reserved_units)
                  from public.tenant_ai_usage_reservations r
                 where r.tenant_id = p_tenant and r.usage_month = v_month
                   and r.status = 'reserved' and r.expires_at > now()), 0)
    into v_used;

  if v_limit is not null and v_used + p_units > v_limit then
    raise exception 'quota_exceeded' using errcode = 'P0001';
  end if;

  insert into public.tenant_ai_usage_reservations
    (tenant_id, usage_month, capability, provider, model_id, reserved_units, expires_at)
  values (p_tenant, v_month, p_capability, p_provider, p_model_id, p_units, now() + make_interval(secs => p_ttl_seconds))
  returning id into v_id;

  return query select v_id, v_limit, v_used;
end;
$$;
revoke all on function public.svc_tenant_ai_quota_reserve(uuid, text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.svc_tenant_ai_quota_reserve(uuid, text, text, text, integer, integer) to service_role;

create or replace function public.svc_tenant_ai_quota_finalize(
  p_reservation_id uuid,
  p_success boolean,
  p_provider text,
  p_model_id text,
  p_consumed_units integer default null
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_reservation public.tenant_ai_usage_reservations;
  v_policy public.tenant_gemini_model_policies;
  v_units integer;
  v_day date;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role'
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Chỉ máy chủ được chốt hạn mức AI' using errcode = '42501';
  end if;
  if p_reservation_id is null or p_provider is null or p_model_id is null
     or p_provider !~ '^[a-z][a-z0-9_-]{1,39}$'
     or p_model_id !~ '^[a-z0-9][a-z0-9._-]{0,99}$' then
    raise exception 'Dữ liệu chốt hạn mức AI không hợp lệ' using errcode = '22023';
  end if;

  select * into v_reservation
    from public.tenant_ai_usage_reservations r
   where r.id = p_reservation_id
   for update;
  if not found then raise exception 'Không tìm thấy lượt đặt trước AI' using errcode = 'P0002'; end if;
  if v_reservation.status <> 'reserved' then return false; end if;
  if v_reservation.expires_at <= now() then
    update public.tenant_ai_usage_reservations set status = 'expired', finalized_at = now()
     where id = p_reservation_id;
    return false;
  end if;
  -- Charge the UTC day/month in which the request was reserved, even across month rollover.
  v_day := (v_reservation.created_at at time zone 'utc')::date;
  if p_provider <> v_reservation.provider then
    raise exception 'Provider không khớp lượt đặt trước AI' using errcode = '22023';
  end if;
  -- The initially selected model is stored with the reservation. A provider fallback
  -- may finish on another model, but only within the same tenant allocation,
  -- provider and capability; arbitrary model attribution is rejected.
  if p_model_id <> v_reservation.model_id then
    select * into v_policy
      from public.tenant_gemini_model_policies p
     where p.tenant_id = v_reservation.tenant_id;
    if not found then
      raise exception 'Không tìm thấy chính sách cấp phát của lượt đặt trước AI' using errcode = '22023';
    end if;
    if not exists (
      select 1 from app.ai_allocatable_models(v_policy.allowed_models) a
       where a.provider = p_provider
         and a.capability = v_reservation.capability
         and a.model_id = p_model_id
         and (a.pricing_class = 'free'
              or (a.pricing_class = 'paid' and v_policy.allow_paid_models)
              or (a.pricing_class = 'unverified' and v_policy.allow_unverified_models))
    ) then
      raise exception 'Model không thuộc cấp phát của lượt đặt trước AI' using errcode = '22023';
    end if;
  end if;

  v_units := coalesce(p_consumed_units, v_reservation.reserved_units);
  if v_units < 0 or v_units > v_reservation.reserved_units then
    raise exception 'Số lượt chốt vượt số lượt đặt trước' using errcode = '22023';
  end if;

  if v_units > 0 then
    insert into public.tenant_ai_usage_daily
      (tenant_id, usage_date, capability, provider, model_id, success_count, failure_count, last_used_at)
    values
      (v_reservation.tenant_id, v_day, v_reservation.capability, p_provider, p_model_id,
       case when coalesce(p_success, false) then v_units else 0 end,
       case when coalesce(p_success, false) then 0 else v_units end, now())
    on conflict (tenant_id, usage_date, capability, provider, model_id) do update set
      success_count = public.tenant_ai_usage_daily.success_count
        + case when coalesce(p_success, false) then excluded.success_count else 0 end,
      failure_count = public.tenant_ai_usage_daily.failure_count
        + case when coalesce(p_success, false) then 0 else excluded.failure_count end,
      last_used_at = now();
  end if;

  update public.tenant_ai_usage_reservations
     set status = case when v_units = 0 then 'released' else 'finalized' end,
         consumed_units = v_units, finalized_at = now()
   where id = p_reservation_id;
  return true;
end;
$$;
revoke all on function public.svc_tenant_ai_quota_finalize(uuid, boolean, text, text, integer) from public, anon, authenticated;
grant execute on function public.svc_tenant_ai_quota_finalize(uuid, boolean, text, text, integer) to service_role;

create or replace function public.svc_tenant_ai_quota_release(p_reservation_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_changed integer;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role'
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Chỉ máy chủ được giải phóng hạn mức AI' using errcode = '42501';
  end if;
  update public.tenant_ai_usage_reservations
     set status = 'released', finalized_at = now()
   where id = p_reservation_id and status = 'reserved';
  get diagnostics v_changed = row_count;
  return v_changed = 1;
end;
$$;
revoke all on function public.svc_tenant_ai_quota_release(uuid) from public, anon, authenticated;
grant execute on function public.svc_tenant_ai_quota_release(uuid) to service_role;

create or replace function public.svc_tenant_ai_runtime_config(
  p_tenant uuid,
  p_capability text default 'text'
)
returns table (
  api_key text,
  provider text,
  configured_model text,
  allocated_models text[],
  fallback_models text[],
  policy_enabled boolean,
  quota_limit integer,
  quota_used bigint,
  blocked boolean,
  block_reason text
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_policy public.tenant_gemini_model_policies;
  v_connection public.tenant_ai_connections;
  v_secret text;
  v_allocated text[] := array[]::text[];
  v_fallback text[] := array[]::text[];
  v_configured text;
  v_quota_used bigint := 0;
  v_reason text;
begin
  if coalesce(current_setting('role', true), '') <> 'service_role'
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Chỉ máy chủ được đọc cấu hình cấp phát AI của nhà xe' using errcode = '42501';
  end if;
  if p_tenant is null then
    return query select null::text, null::text, null::text, array[]::text[], array[]::text[],
                        false, null::integer, 0::bigint, true, 'tenant_missing'::text;
    return;
  end if;
  if coalesce(p_capability, 'text') not in ('text','image','audio','embedding') then
    raise exception 'Năng lực AI không hợp lệ' using errcode = '22023';
  end if;

  select * into v_policy from public.tenant_gemini_model_policies p where p.tenant_id = p_tenant;
  select c.* into v_connection
    from public.tenant_ai_connections c
    join vault.decrypted_secrets s on s.id = c.secret_id
   where c.tenant_id = p_tenant;

  select s.decrypted_secret into v_secret
    from public.tenant_ai_connections c
    join vault.decrypted_secrets s on s.id = c.secret_id
   where c.tenant_id = p_tenant;

  select
      coalesce((select sum(d.success_count + d.failure_count)
                  from public.tenant_ai_usage_daily d
                 where d.tenant_id = p_tenant
                   and d.usage_date >= date_trunc('month', (now() at time zone 'utc'))::date), 0)
      + coalesce((select sum(r.reserved_units)
                    from public.tenant_ai_usage_reservations r
                   where r.tenant_id = p_tenant
                     and r.usage_month = date_trunc('month', (now() at time zone 'utc'))::date
                     and r.status = 'reserved' and r.expires_at > now()), 0)
    into v_quota_used;

  if v_policy.tenant_id is null then
    v_reason := 'policy_missing';
  elsif not v_policy.enabled then
    v_reason := 'policy_disabled';
  elsif v_secret is null then
    v_reason := 'no_connection';
  elsif v_policy.monthly_request_quota is not null
        and v_quota_used >= v_policy.monthly_request_quota then
    v_reason := 'quota_exceeded';
  end if;

  if v_reason is null then
    select coalesce(array_agg(a.model_id order by a.fallback_priority, a.model_id), array[]::text[])
      into v_allocated
      from app.ai_allocatable_models(v_policy.allowed_models) a
     where a.capability = coalesce(p_capability, 'text')
       and a.provider = v_connection.provider
       and (a.pricing_class = 'free'
            or (a.pricing_class = 'paid' and v_policy.allow_paid_models)
            or (a.pricing_class = 'unverified' and v_policy.allow_unverified_models));

    -- Vòng xoay dự phòng chỉ gồm model miễn phí đã xác minh trong tập vừa được cấp.
    select coalesce(array_agg(x.model_id order by x.priority, x.model_id), array[]::text[])
      into v_fallback
      from (
        select a.model_id, min(a.fallback_priority) as priority
          from app.ai_allocatable_models(v_allocated) a
         where a.pricing_class = 'free'
         group by a.model_id
      ) x;

    if cardinality(v_allocated) = 0 then
      -- Phân biệt rõ: provider đang tắt/chưa có adapter (sự cố hạ tầng) với việc
      -- nhà xe thật sự chưa được cấp model cho năng lực này.
      if v_connection.provider is not null
         and exists (
           select 1 from public.platform_ai_providers ap
            where ap.code = v_connection.provider
              and (ap.status <> 'active' or not ap.runtime_supported)
         ) then
        v_reason := 'provider_disabled';
      else
        v_reason := 'capability_not_allocated';
      end if;
    else
      if v_connection.model = any (v_allocated) then
        v_configured := v_connection.model;
      else
        v_configured := v_allocated[1];
      end if;
    end if;
  end if;

  if v_reason is not null then
    -- Fail-closed: không trả khóa khi chưa được cấp quyền/hết hạn mức để runtime
    -- không thể vô tình gọi AI ngoài phạm vi cho phép.
    return query select null::text, v_connection.provider, null::text, array[]::text[],
                        array[]::text[], coalesce(v_policy.enabled, false),
                        v_policy.monthly_request_quota, v_quota_used, true, v_reason;
    return;
  end if;

  return query select v_secret, v_connection.provider, v_configured, v_allocated, v_fallback,
                      v_policy.enabled, v_policy.monthly_request_quota, v_quota_used,
                      false, null::text;
end;
$$;
revoke all on function public.svc_tenant_ai_runtime_config(uuid, text) from public, anon, authenticated;
grant execute on function public.svc_tenant_ai_runtime_config(uuid, text) to service_role;

-- Super Admin quota display includes active reservations, not only finalized calls.
create or replace function public.platform_tenant_ai_policy_list()
returns table (
  tenant_id uuid,
  code text,
  name text,
  tenant_status text,
  policy_enabled boolean,
  allowed_models text[],
  allow_paid_models boolean,
  allow_unverified_models boolean,
  monthly_request_quota integer,
  policy_updated_at timestamptz,
  connected boolean,
  active_model text,
  month_requests bigint,
  month_failures bigint,
  quota_blocked boolean
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
  select t.id, t.code, t.name, t.status,
         coalesce(p.enabled, false),
         coalesce(p.allowed_models, array[]::text[]),
         coalesce(p.allow_paid_models, false),
         coalesce(p.allow_unverified_models, false),
         p.monthly_request_quota,
         p.updated_at,
         exists (
           select 1 from public.tenant_ai_connections c
             join vault.decrypted_secrets s on s.id = c.secret_id
            where c.tenant_id = t.id
         ),
         (select c.model from public.tenant_ai_connections c
            join vault.decrypted_secrets s on s.id = c.secret_id
           where c.tenant_id = t.id),
         coalesce(u.requests, 0) + coalesce(r.reserved, 0),
         coalesce(u.failures, 0),
         case
           when p.monthly_request_quota is null then false
           else coalesce(u.requests, 0) + coalesce(r.reserved, 0) >= p.monthly_request_quota
         end
  from public.tenants t
  left join public.tenant_gemini_model_policies p on p.tenant_id = t.id
  left join lateral (
    select sum(d.success_count + d.failure_count)::bigint as requests,
           sum(d.failure_count)::bigint as failures
      from public.tenant_ai_usage_daily d
     where d.tenant_id = t.id
       and d.usage_date >= date_trunc('month', (now() at time zone 'utc'))::date
  ) u on true
  left join lateral (
    select coalesce(sum(r.reserved_units), 0)::bigint as reserved
      from public.tenant_ai_usage_reservations r
     where r.tenant_id = t.id
       and r.usage_month = date_trunc('month', (now() at time zone 'utc'))::date
       and r.status = 'reserved' and r.expires_at > now()
  ) r on true
  order by t.created_at, t.code;
end;
$$;
revoke all on function public.platform_tenant_ai_policy_list() from public, anon, authenticated;
grant execute on function public.platform_tenant_ai_policy_list() to authenticated;

commit;
