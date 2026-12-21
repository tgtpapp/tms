-- Platform-level AI model allowlist and pricing attestations.
-- No tenant data or credentials are stored here. Only platform admins manage the registry;
-- runtime workers receive only enabled models explicitly attested as free for a capability.
create table if not exists public.platform_ai_models (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider ~ '^[a-z][a-z0-9_-]{1,39}$'),
  model_id text not null check (model_id ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  capability text not null check (capability in ('text', 'image', 'audio', 'embedding')),
  free_tier boolean not null default false,
  enabled boolean not null default false,
  fallback_priority integer not null default 100 check (fallback_priority between 0 and 10000),
  free_source_url text,
  free_verified_at timestamptz,
  free_verified_by uuid references auth.users(id) on delete restrict,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, model_id, capability),
  check (
    (free_tier
      and free_source_url is not null
      and free_source_url ~ '^https://[^[:space:]]+$'
      and free_verified_at is not null
      and free_verified_by is not null)
    or (not free_tier and free_source_url is null and free_verified_at is null and free_verified_by is null)
  )
);
create index if not exists platform_ai_models_runtime_idx
  on public.platform_ai_models (provider, capability, fallback_priority, model_id)
  where enabled and free_tier;
drop trigger if exists platform_ai_models_touch on public.platform_ai_models;
create trigger platform_ai_models_touch before update on public.platform_ai_models
  for each row execute function app.touch_updated_at();

alter table public.platform_ai_models enable row level security;
revoke all on public.platform_ai_models from public, anon, authenticated;
grant all on public.platform_ai_models to service_role;

create or replace function public.platform_ai_model_registry_list()
returns setof public.platform_ai_models
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được quản lý danh mục model AI' using errcode = '42501';
  end if;
  return query select m.* from public.platform_ai_models m order by m.provider, m.capability, m.fallback_priority, m.model_id;
end;
$$;
revoke all on function public.platform_ai_model_registry_list() from public, anon, authenticated;
grant execute on function public.platform_ai_model_registry_list() to authenticated;

create or replace function public.platform_ai_model_registry_upsert(
  p_provider text,
  p_model_id text,
  p_capability text,
  p_free_tier boolean,
  p_enabled boolean,
  p_fallback_priority integer,
  p_free_source_url text default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_source text := nullif(trim(coalesce(p_free_source_url, '')), '');
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được quản lý danh mục model AI' using errcode = '42501';
  end if;
  if p_provider is null or p_provider !~ '^[a-z][a-z0-9_-]{1,39}$'
     or p_model_id is null or p_model_id !~ '^[a-z0-9][a-z0-9._-]{0,99}$'
     or p_capability is null or p_capability not in ('text', 'image', 'audio', 'embedding')
     or p_fallback_priority is null or p_fallback_priority not between 0 and 10000 then
    raise exception 'Thông tin provider/model/năng lực/thứ tự không hợp lệ' using errcode = '22023';
  end if;
  if p_free_tier and (v_source is null or v_source !~ '^https://[^[:space:]]+$') then
    raise exception 'Model miễn phí cần nguồn HTTPS để Super Admin xác minh' using errcode = '22023';
  end if;
  insert into public.platform_ai_models (
    provider, model_id, capability, free_tier, enabled, fallback_priority,
    free_source_url, free_verified_at, free_verified_by, updated_by
  ) values (
    p_provider, p_model_id, p_capability, coalesce(p_free_tier, false), coalesce(p_enabled, false), p_fallback_priority,
    case when p_free_tier then v_source else null end,
    case when p_free_tier then now() else null end,
    case when p_free_tier then auth.uid() else null end,
    auth.uid()
  )
  on conflict (provider, model_id, capability) do update set
    free_tier = excluded.free_tier,
    enabled = excluded.enabled,
    fallback_priority = excluded.fallback_priority,
    free_source_url = excluded.free_source_url,
    free_verified_at = excluded.free_verified_at,
    free_verified_by = excluded.free_verified_by,
    updated_by = excluded.updated_by,
    updated_at = now()
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.platform_ai_model_registry_upsert(text, text, text, boolean, boolean, integer, text) from public, anon, authenticated;
grant execute on function public.platform_ai_model_registry_upsert(text, text, text, boolean, boolean, integer, text) to authenticated;

-- Service-only runtime query. It returns a model list only; no secret, tenant ID, or billing data.
create or replace function public.svc_platform_ai_approved_models(p_provider text, p_capability text)
returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(m.model_id order by m.fallback_priority, m.model_id), '{}'::text[])
  from public.platform_ai_models m
  where m.provider = p_provider and m.capability = p_capability
    and m.enabled and m.free_tier and m.free_verified_at is not null
    and m.free_verified_by is not null and m.free_source_url is not null
$$;
revoke all on function public.svc_platform_ai_approved_models(text, text) from public, anon, authenticated;
grant execute on function public.svc_platform_ai_approved_models(text, text) to service_role;

-- Preserve image runtime provenance per saved creation; additive columns keep older rows valid.
alter table public.ai_studio_creations
  add column configured_model text check (configured_model is null or length(configured_model) between 1 and 100),
  add column fallback_attempts integer not null default 0 check (fallback_attempts between 0 and 2),
  add column fallback_reason text check (fallback_reason is null or length(fallback_reason) <= 100);
