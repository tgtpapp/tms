-- SA04 – AI Platform Center: chuẩn hóa provider/model, chính sách điều phối, nhật ký vận hành.
-- Phạm vi: chỉ registry cấp nền tảng (Super Admin). Không đụng khóa/model riêng của tenant,
-- không thay đổi luồng Gemini tenant hiện hữu (svc_platform_ai_approved_models giữ nguyên hợp đồng
-- enabled + free_verified, bổ sung production_allowed đã backfill từ trạng thái đang chạy).
--
-- Nguyên tắc an toàn:
-- * Provider chỉ còn 4 mã được phê duyệt: gemini, groq, cloudflare, mistral.
--   Mọi dòng registry ngoài danh mục bị vô hiệu hóa (không xóa dữ liệu) trước khi thêm CHECK.
-- * Model có phí không tự bật: seed catalog ở trạng thái disabled + production_allowed=false.
-- * free_tier chỉ true khi cost_status='free_verified' kèm nguồn HTTPS và người xác minh (giữ CHECK cũ).

-- ---------------------------------------------------------------------------
-- 1) Vô hiệu hóa dòng ngoài danh mục provider được phê duyệt (nếu có), trước khi khóa CHECK.
-- ---------------------------------------------------------------------------
update public.platform_ai_models
   set enabled = false,
       free_tier = false,
       free_source_url = null,
       free_verified_at = null,
       free_verified_by = null
 where provider not in ('gemini', 'groq', 'cloudflare', 'mistral');

-- ---------------------------------------------------------------------------
-- 2) Mở rộng schema registry.
-- ---------------------------------------------------------------------------
alter table public.platform_ai_models
  add column if not exists display_name text,
  add column if not exists cost_status text not null default 'unknown',
  add column if not exists pricing_source_url text,
  add column if not exists input_price_per_million numeric(14, 4),
  add column if not exists output_price_per_million numeric(14, 4),
  add column if not exists context_window integer,
  add column if not exists max_output_tokens integer,
  add column if not exists production_allowed boolean not null default false,
  add column if not exists connection_status text not null default 'unconfigured',
  add column if not exists last_checked_at timestamptz,
  add column if not exists last_check_latency_ms integer,
  add column if not exists last_check_error_code text;

-- Backfill từ trạng thái đang chạy thật: model miễn phí đã xác minh + đang bật được phép Production.
update public.platform_ai_models
   set cost_status = 'free_verified'
 where free_tier and cost_status = 'unknown';

update public.platform_ai_models
   set production_allowed = true
 where enabled and free_tier;

-- ---------------------------------------------------------------------------
-- 3) Ràng buộc: provider allowlist, model_id mở rộng (cho phép @cf/... và openai/...),
--    đồng bộ free_tier <-> cost_status, giá/kích thước hợp lệ.
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select c.conname
      from pg_constraint c
     where c.conrelid = 'public.platform_ai_models'::regclass
       and c.contype = 'c'
       and pg_get_constraintdef(c.oid) ilike '%model_id%'
  loop
    execute 'alter table public.platform_ai_models drop constraint ' || quote_ident(r.conname);
  end loop;
end $$;

alter table public.platform_ai_models
  drop constraint if exists platform_ai_models_provider_allowlist_check,
  drop constraint if exists platform_ai_models_cost_sync_check,
  drop constraint if exists platform_ai_models_pricing_check,
  drop constraint if exists platform_ai_models_size_check,
  drop constraint if exists platform_ai_models_connection_check;

alter table public.platform_ai_models
  -- Dòng legacy ngoài danh mục (nếu có) chỉ được tồn tại ở trạng thái đã tắt;
  -- RPC quản trị chặn mọi provider ngoài danh mục SA04 ngay từ đầu.
  add constraint platform_ai_models_provider_allowlist_check
    check (provider in ('gemini', 'groq', 'cloudflare', 'mistral')
           or (not enabled and not production_allowed)),
  add constraint platform_ai_models_model_id_check
    check (model_id ~ '^[a-z0-9@][a-z0-9._/@:-]{0,119}$'),
  add constraint platform_ai_models_cost_sync_check
    check (cost_status in ('free_verified', 'free_quota', 'paid', 'trial_quota', 'unknown')
           and ((cost_status = 'free_verified') = free_tier)),
  add constraint platform_ai_models_pricing_check
    check ((input_price_per_million is null or input_price_per_million >= 0)
           and (output_price_per_million is null or output_price_per_million >= 0)
           and (pricing_source_url is null or pricing_source_url ~ '^https://[^[:space:]]+$')),
  add constraint platform_ai_models_size_check
    check ((context_window is null or context_window > 0)
           and (max_output_tokens is null or max_output_tokens > 0)
           and (last_check_latency_ms is null or last_check_latency_ms >= 0)
           and (last_check_error_code is null or length(last_check_error_code) <= 100)),
  add constraint platform_ai_models_connection_check
    check (connection_status in ('unconfigured', 'configured', 'connected', 'failed', 'disabled'));

drop index if exists public.platform_ai_models_runtime_idx;
create index platform_ai_models_runtime_idx
  on public.platform_ai_models (provider, capability, fallback_priority, model_id)
  where enabled and free_tier and production_allowed;

-- ---------------------------------------------------------------------------
-- 4) Upsert registry (thay chữ ký 7 tham số cũ; tham số mới đều có mặc định để
--    caller cũ gọi 7 tham số vẫn chạy). Chặn provider ngoài danh mục SA04.
-- ---------------------------------------------------------------------------
drop function if exists public.platform_ai_model_registry_upsert(text, text, text, boolean, boolean, integer, text);

create function public.platform_ai_model_registry_upsert(
  p_provider text,
  p_model_id text,
  p_capability text,
  p_free_tier boolean,
  p_enabled boolean,
  p_fallback_priority integer,
  p_free_source_url text default null,
  p_display_name text default null,
  p_cost_status text default null,
  p_pricing_source_url text default null,
  p_input_price_per_million numeric default null,
  p_output_price_per_million numeric default null,
  p_context_window integer default null,
  p_max_output_tokens integer default null,
  p_production_allowed boolean default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_source text := nullif(trim(coalesce(p_free_source_url, '')), '');
  v_pricing text := nullif(trim(coalesce(p_pricing_source_url, '')), '');
  v_cost text;
  v_free boolean;
  v_display text := nullif(trim(coalesce(p_display_name, '')), '');
  v_production boolean;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được quản lý danh mục model AI' using errcode = '42501';
  end if;
  if p_provider is null or p_provider not in ('gemini', 'groq', 'cloudflare', 'mistral')
     or p_model_id is null or p_model_id !~ '^[a-z0-9@][a-z0-9._/@:-]{0,119}$'
     or p_capability is null or p_capability not in ('text', 'image', 'audio', 'embedding')
     or p_fallback_priority is null or p_fallback_priority not between 0 and 10000 then
    raise exception 'Nhà cung cấp/model/năng lực/thứ tự không hợp lệ với danh mục SA04' using errcode = '22023';
  end if;

  v_cost := coalesce(nullif(trim(coalesce(p_cost_status, '')), ''),
                     case when coalesce(p_free_tier, false) then 'free_verified' else 'unknown' end);
  if v_cost not in ('free_verified', 'free_quota', 'paid', 'trial_quota', 'unknown') then
    raise exception 'Trạng thái chi phí không hợp lệ' using errcode = '22023';
  end if;
  v_free := (v_cost = 'free_verified');

  if v_free and (v_source is null or v_source !~ '^https://[^[:space:]]+$') then
    raise exception 'Model miễn phí cần nguồn HTTPS để Super Admin xác minh' using errcode = '22023';
  end if;
  if v_pricing is not null and v_pricing !~ '^https://[^[:space:]]+$' then
    raise exception 'URL nguồn giá phải là HTTPS' using errcode = '22023';
  end if;
  if (p_input_price_per_million is not null and p_input_price_per_million < 0)
     or (p_output_price_per_million is not null and p_output_price_per_million < 0)
     or (p_context_window is not null and p_context_window <= 0)
     or (p_max_output_tokens is not null and p_max_output_tokens <= 0) then
    raise exception 'Giá/context/giới hạn đầu ra không hợp lệ' using errcode = '22023';
  end if;

  v_production := coalesce(p_production_allowed, v_free and coalesce(p_enabled, false));
  if v_cost = 'paid' and v_production and v_pricing is null and v_source is null then
    raise exception 'Model có phí cần URL nguồn giá trước khi được phép chạy Production' using errcode = '22023';
  end if;

  insert into public.platform_ai_models (
    provider, model_id, capability, display_name, cost_status,
    free_tier, enabled, production_allowed, fallback_priority,
    free_source_url, pricing_source_url,
    input_price_per_million, output_price_per_million,
    context_window, max_output_tokens,
    free_verified_at, free_verified_by, updated_by
  ) values (
    p_provider, p_model_id, p_capability, coalesce(v_display, p_model_id), v_cost,
    v_free, coalesce(p_enabled, false), v_production, p_fallback_priority,
    case when v_free then v_source else null end,
    coalesce(v_pricing, case when v_free then v_source else null end),
    p_input_price_per_million, p_output_price_per_million,
    p_context_window, p_max_output_tokens,
    case when v_free then now() else null end,
    case when v_free then auth.uid() else null end,
    auth.uid()
  )
  on conflict (provider, model_id, capability) do update set
    display_name = excluded.display_name,
    cost_status = excluded.cost_status,
    free_tier = excluded.free_tier,
    enabled = excluded.enabled,
    production_allowed = excluded.production_allowed,
    fallback_priority = excluded.fallback_priority,
    free_source_url = excluded.free_source_url,
    pricing_source_url = excluded.pricing_source_url,
    input_price_per_million = excluded.input_price_per_million,
    output_price_per_million = excluded.output_price_per_million,
    context_window = excluded.context_window,
    max_output_tokens = excluded.max_output_tokens,
    free_verified_at = excluded.free_verified_at,
    free_verified_by = excluded.free_verified_by,
    updated_by = excluded.updated_by,
    updated_at = now()
  returning id into v_id;

  perform public.platform_write_audit('upsert', 'platform_ai_model', v_id::text,
    jsonb_build_object('provider', p_provider, 'model_id', p_model_id, 'capability', p_capability,
      'cost_status', v_cost, 'enabled', coalesce(p_enabled, false), 'production_allowed', v_production,
      'fallback_priority', p_fallback_priority));
  return v_id;
end;
$$;
revoke all on function public.platform_ai_model_registry_upsert(text, text, text, boolean, boolean, integer, text, text, text, text, numeric, numeric, integer, integer, boolean) from public, anon, authenticated;
grant execute on function public.platform_ai_model_registry_upsert(text, text, text, boolean, boolean, integer, text, text, text, text, numeric, numeric, integer, integer, boolean) to authenticated;

-- Runtime chỉ nhận model đủ ba điều kiện: đã bật + miễn phí đã xác minh + được phép Production.
create or replace function public.svc_platform_ai_approved_models(p_provider text, p_capability text)
returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(m.model_id order by m.fallback_priority, m.model_id), '{}'::text[])
  from public.platform_ai_models m
  where m.provider = p_provider and m.capability = p_capability
    and m.enabled and m.free_tier and m.production_allowed
    and m.free_verified_at is not null
    and m.free_verified_by is not null and m.free_source_url is not null
$$;
revoke all on function public.svc_platform_ai_approved_models(text, text) from public, anon, authenticated;
grant execute on function public.svc_platform_ai_approved_models(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 5) Đăng ký 4 nhà cung cấp AI vào hạ tầng (để khóa Vault cấp nền tảng có chỗ gắn).
--    Chỉ là bản ghi danh mục; không chứa khóa, không tự bật kết nối.
-- ---------------------------------------------------------------------------
insert into app.infrastructure_providers (category_id, name, display_name, adapter_type, endpoint, is_active)
select c.id, v.name, v.display_name, v.adapter_type, v.endpoint, true
  from app.infrastructure_categories c
  cross join (values
    ('gemini',    'Google Gemini',          'gemini',    'https://generativelanguage.googleapis.com'),
    ('groq',      'Groq',                   'groq',      'https://api.groq.com/openai/v1'),
    ('cloudflare','Cloudflare Workers AI', 'cloudflare','https://api.cloudflare.com/client/v4'),
    ('mistral',   'Mistral AI',             'mistral',   'https://api.mistral.ai/v1')
  ) as v(name, display_name, adapter_type, endpoint)
 where c.code = 'ai_providers'
   and not exists (select 1 from app.infrastructure_providers p where p.name = v.name);

-- ---------------------------------------------------------------------------
-- 6) Seed catalog model theo nhà cung cấp: TẤT CẢ disabled + chưa được phép Production.
--    Chỉ các model đã có bằng chứng trong repo/cổng chính thức; chi phí chưa xác minh
--    thì để 'unknown' (trừ ghi chú free quota đã có trong repo cho Cloudflare).
--    Chỉ seed khi nền tảng đã có Super Admin thật (đúng quy ước của các seed 20270111):
--    DB kiểm thử sạch không bị nhiễm dòng catalog, còn Production có admin sẽ được seed.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from public.platform_admins) then
    raise notice 'SA04: chưa có Super Admin thật; bỏ qua seed catalog model.';
    return;
  end if;
  insert into public.platform_ai_models (
    provider, model_id, capability, display_name, cost_status, pricing_source_url,
    free_tier, enabled, production_allowed, fallback_priority
  ) values
    ('gemini', 'gemini-flash-latest', 'text', 'Gemini Flash (latest)', 'unknown',
     'https://ai.google.dev/gemini-api/docs/pricing', false, false, false, 100),
    ('gemini', 'gemini-2.5-flash-image', 'image', 'Gemini 2.5 Flash Image', 'unknown',
     'https://ai.google.dev/gemini-api/docs/pricing', false, false, false, 100),
    ('groq', 'openai/gpt-oss-120b', 'text', 'GPT OSS 120B (Groq)', 'unknown',
     'https://console.groq.com/docs/models', false, false, false, 100),
    ('groq', 'openai/gpt-oss-20b', 'text', 'GPT OSS 20B (Groq)', 'unknown',
     'https://console.groq.com/docs/models', false, false, false, 100),
    ('cloudflare', '@cf/meta/llama-3.1-8b-instruct', 'text', 'Llama 3.1 8B Instruct (Workers AI)', 'free_quota',
     'https://developers.cloudflare.com/workers-ai/platform/pricing', false, false, false, 100),
    ('cloudflare', '@cf/black-forest-labs/flux-1-schnell', 'image', 'FLUX.1 Schnell (Workers AI)', 'free_quota',
     'https://developers.cloudflare.com/workers-ai/platform/pricing', false, false, false, 100),
    ('mistral', 'mistral-small-latest', 'text', 'Mistral Small (latest)', 'paid',
     'https://docs.mistral.ai/inference/pricing', false, false, false, 100),
    ('mistral', 'mistral-medium-latest', 'text', 'Mistral Medium (latest)', 'paid',
     'https://docs.mistral.ai/inference/pricing', false, false, false, 100)
  on conflict (provider, model_id, capability) do nothing;
end $$;

-- ---------------------------------------------------------------------------
-- 7) Chính sách điều phối theo năng lực (model chính + dự phòng theo thứ tự).
-- ---------------------------------------------------------------------------
create table if not exists public.platform_ai_dispatch_policies (
  capability text primary key check (capability in ('text', 'image', 'audio', 'embedding')),
  primary_model_id text,
  fallback_model_ids text[] not null default '{}'::text[],
  allow_paid_fallback boolean not null default false,
  free_first boolean not null default true,
  max_attempts integer not null default 3 check (max_attempts between 1 and 6),
  timeout_ms integer not null default 30000 check (timeout_ms between 5000 and 120000),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.platform_ai_dispatch_policies enable row level security;
revoke all on public.platform_ai_dispatch_policies from public, anon, authenticated;
grant all on public.platform_ai_dispatch_policies to service_role;
drop trigger if exists platform_ai_dispatch_policies_touch on public.platform_ai_dispatch_policies;
create trigger platform_ai_dispatch_policies_touch before update on public.platform_ai_dispatch_policies
  for each row execute function app.touch_updated_at();

create or replace function public.platform_ai_dispatch_policy_get()
returns setof public.platform_ai_dispatch_policies
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được xem chính sách điều phối AI' using errcode = '42501';
  end if;
  return query select p.* from public.platform_ai_dispatch_policies p;
end;
$$;
revoke all on function public.platform_ai_dispatch_policy_get() from public, anon, authenticated;
grant execute on function public.platform_ai_dispatch_policy_get() to authenticated;

create or replace function public.platform_ai_dispatch_policy_set(
  p_capability text,
  p_primary_model_id text default null,
  p_fallback_model_ids text[] default '{}'::text[],
  p_allow_paid_fallback boolean default false,
  p_free_first boolean default true,
  p_max_attempts integer default 3,
  p_timeout_ms integer default 30000
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_primary text := nullif(trim(coalesce(p_primary_model_id, '')), '');
  v_fallbacks text[] := coalesce(p_fallback_model_ids, '{}'::text[]);
  v_model text;
  v_requires_paid_approval boolean;
  v_idx integer := 0;
  v_provider text;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được đặt chính sách điều phối AI' using errcode = '42501';
  end if;
  if p_capability is null or p_capability not in ('text', 'image', 'audio', 'embedding')
     or p_max_attempts is null or p_max_attempts not between 1 and 6
     or p_timeout_ms is null or p_timeout_ms not between 5000 and 120000 then
    raise exception 'Chính sách điều phối không hợp lệ' using errcode = '22023';
  end if;
  if v_primary is not null and v_primary = any (v_fallbacks) then
    raise exception 'Model chính không được xuất hiện lại trong danh sách dự phòng' using errcode = '22023';
  end if;
  if (select count(distinct x) <> count(*) from unnest(v_fallbacks) as x) then
    raise exception 'Danh sách dự phòng bị trùng model' using errcode = '22023';
  end if;

  foreach v_model in array coalesce(array[v_primary], '{}'::text[]) || v_fallbacks
  loop
    if v_model is null or trim(v_model) = '' then continue; end if;
    select m.provider, (m.cost_status not in ('free_verified', 'free_quota')) into v_provider, v_requires_paid_approval
      from public.platform_ai_models m
     where m.model_id = trim(v_model) and m.capability = p_capability
       and m.enabled and m.production_allowed
     order by m.fallback_priority, m.provider
     limit 1;
    if v_provider is null then
      raise exception 'Model % chưa bật hoặc chưa được phép chạy Production cho năng lực %', trim(v_model), p_capability using errcode = '22023';
    end if;
    if v_provider <> 'gemini' then
      raise exception 'Provider % chưa có adapter runtime M09 được nghiệm thu; chưa thể đưa vào điều phối', v_provider using errcode = '22023';
    end if;
    if v_requires_paid_approval and not coalesce(p_allow_paid_fallback, false) then
      raise exception 'Model % chưa được xác minh miễn phí hoặc có thể phát sinh phí; chỉ được điều phối khi bật allow_paid_fallback', trim(v_model) using errcode = '22023';
    end if;
  end loop;

  insert into public.platform_ai_dispatch_policies (
    capability, primary_model_id, fallback_model_ids, allow_paid_fallback,
    free_first, max_attempts, timeout_ms, updated_by
  ) values (
    p_capability, v_primary, v_fallbacks, coalesce(p_allow_paid_fallback, false),
    coalesce(p_free_first, true), p_max_attempts, p_timeout_ms, auth.uid()
  )
  on conflict (capability) do update set
    primary_model_id = excluded.primary_model_id,
    fallback_model_ids = excluded.fallback_model_ids,
    allow_paid_fallback = excluded.allow_paid_fallback,
    free_first = excluded.free_first,
    max_attempts = excluded.max_attempts,
    timeout_ms = excluded.timeout_ms,
    updated_by = excluded.updated_by,
    updated_at = now();

  -- Đồng bộ thứ tự ưu tiên registry theo đúng thứ tự điều phối đã lưu (10, 20, 30...).
  foreach v_model in array coalesce(array[v_primary], '{}'::text[]) || v_fallbacks
  loop
    if v_model is null or trim(v_model) = '' then continue; end if;
    v_idx := v_idx + 1;
    select m.provider into v_provider
      from public.platform_ai_models m
     where m.model_id = trim(v_model) and m.capability = p_capability
     order by m.fallback_priority, m.provider
     limit 1;
    update public.platform_ai_models
       set fallback_priority = v_idx * 10, updated_by = auth.uid(), updated_at = now()
     where provider = v_provider and model_id = trim(v_model) and capability = p_capability;
  end loop;

  perform public.platform_write_audit('update', 'platform_ai_dispatch_policy', p_capability,
    jsonb_build_object('primary_model_id', v_primary, 'fallback_model_ids', v_fallbacks,
      'allow_paid_fallback', coalesce(p_allow_paid_fallback, false),
      'free_first', coalesce(p_free_first, true),
      'max_attempts', p_max_attempts, 'timeout_ms', p_timeout_ms));
end;
$$;
revoke all on function public.platform_ai_dispatch_policy_set(text, text, text[], boolean, boolean, integer, integer) from public, anon, authenticated;
grant execute on function public.platform_ai_dispatch_policy_set(text, text, text[], boolean, boolean, integer, integer) to authenticated;

create or replace function public.svc_platform_ai_dispatch_policy(p_capability text)
returns setof public.platform_ai_dispatch_policies
language sql stable security definer set search_path = ''
as $$
  select p.* from public.platform_ai_dispatch_policies p where p.capability = p_capability
$$;
revoke all on function public.svc_platform_ai_dispatch_policy(text) from public, anon, authenticated;
grant execute on function public.svc_platform_ai_dispatch_policy(text) to service_role;

-- ---------------------------------------------------------------------------
-- 8) Trạng thái nhà cung cấp (tổng hợp registry + Vault cấp nền tảng, không lộ khóa).
-- ---------------------------------------------------------------------------
create or replace function public.platform_ai_provider_status_list()
returns table (
  provider text,
  infra_provider_id uuid,
  infra_is_active boolean,
  has_platform_key boolean,
  platform_key_updated_at timestamptz,
  registered_models integer,
  enabled_models integer,
  production_models integer,
  connected_models integer,
  last_checked_at timestamptz,
  connection_status text
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được xem trạng thái nhà cung cấp AI' using errcode = '42501';
  end if;
  return query
  select
    v.provider,
    p.id,
    p.is_active,
    exists(select 1 from app.provider_credentials c where c.provider_id = p.id and c.tenant_id is null),
    (select max(c.updated_at) from app.provider_credentials c where c.provider_id = p.id and c.tenant_id is null),
    (select count(*)::int from public.platform_ai_models m where m.provider = v.provider),
    (select count(*)::int from public.platform_ai_models m where m.provider = v.provider and m.enabled),
    (select count(*)::int from public.platform_ai_models m where m.provider = v.provider and m.enabled and m.production_allowed),
    (select count(*)::int from public.platform_ai_models m where m.provider = v.provider and m.connection_status = 'connected'),
    (select max(m.last_checked_at) from public.platform_ai_models m where m.provider = v.provider),
    case
      when p.id is null then 'unconfigured'
      when p.is_active = false then 'disabled'
      when exists(select 1 from app.provider_credentials c where c.provider_id = p.id and c.tenant_id is null) = false then 'unconfigured'
      when exists(select 1 from public.platform_ai_models m where m.provider = v.provider and m.connection_status = 'connected') then 'connected'
      when exists(select 1 from public.platform_ai_models m where m.provider = v.provider and m.connection_status = 'failed') then 'failed'
      else 'configured'
    end
  from unnest(array['gemini', 'groq', 'cloudflare', 'mistral']::text[]) as v(provider)
  left join app.infrastructure_categories cat
    on cat.code = 'ai_providers'
  left join app.infrastructure_providers p
    on p.category_id = cat.id and p.name = v.provider
  order by v.provider;
end;
$$;
revoke all on function public.platform_ai_provider_status_list() from public, anon, authenticated;
grant execute on function public.platform_ai_provider_status_list() to authenticated;

-- Ghi kết quả kiểm tra kết nối (Edge Function gọi bằng JWT Super Admin sau probe chi phí thấp).
create or replace function public.platform_ai_connection_record(
  p_provider text,
  p_connected boolean,
  p_latency_ms integer default null,
  p_error_code text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được ghi kết quả kiểm tra kết nối' using errcode = '42501';
  end if;
  if p_provider is null or p_provider not in ('gemini', 'groq', 'cloudflare', 'mistral') then
    raise exception 'Nhà cung cấp không nằm trong danh mục SA04' using errcode = '22023';
  end if;
  update public.platform_ai_models
     set connection_status = case when p_connected then 'connected' else 'failed' end,
         last_checked_at = now(),
         last_check_latency_ms = p_latency_ms,
         last_check_error_code = case when p_connected then null
                                      else nullif(left(trim(coalesce(p_error_code, 'provider_error')), 100), '') end,
         updated_at = now()
   where provider = p_provider and enabled;
  perform public.platform_write_audit('update', 'platform_ai_connection', p_provider,
    jsonb_build_object('connected', p_connected, 'latency_ms', p_latency_ms,
      'error_code', case when p_connected then null else left(trim(coalesce(p_error_code, 'provider_error')), 100) end));
end;
$$;
revoke all on function public.platform_ai_connection_record(text, boolean, integer, text) from public, anon, authenticated;
grant execute on function public.platform_ai_connection_record(text, boolean, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 9) Nhật ký vận hành AI (chỉ mã đã làm sạch; tuyệt đối không prompt/key/dữ liệu tenant).
-- ---------------------------------------------------------------------------
create table if not exists public.platform_ai_operation_logs (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  tenant_id uuid references public.tenants(id) on delete set null,
  provider text not null check (provider in ('gemini', 'groq', 'cloudflare', 'mistral')),
  model_id text not null check (length(model_id) between 1 and 120),
  capability text not null check (capability in ('text', 'image', 'audio', 'embedding')),
  status text not null check (status in ('success', 'failed')),
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  fallback_count integer not null default 0 check (fallback_count between 0 and 20),
  fallback_reason text check (fallback_reason is null or length(fallback_reason) <= 100),
  error_code text check (error_code is null or length(error_code) <= 100)
);
create index if not exists platform_ai_oplog_time_idx
  on public.platform_ai_operation_logs (created_at desc);
create index if not exists platform_ai_oplog_provider_time_idx
  on public.platform_ai_operation_logs (provider, created_at desc);
alter table public.platform_ai_operation_logs enable row level security;
revoke all on public.platform_ai_operation_logs from public, anon, authenticated;
grant all on public.platform_ai_operation_logs to service_role;

create or replace function public.svc_platform_ai_operation_log(
  p_tenant_id uuid default null,
  p_provider text default null,
  p_model_id text default null,
  p_capability text default null,
  p_status text default null,
  p_latency_ms integer default null,
  p_fallback_count integer default 0,
  p_fallback_reason text default null,
  p_error_code text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := left(regexp_replace(trim(coalesce(p_fallback_reason, '')), 'AIza[^[:space:]]*|sk-[^[:space:]]*', '***', 'g'), 100);
  v_error text := left(regexp_replace(trim(coalesce(p_error_code, '')), 'AIza[^[:space:]]*|sk-[^[:space:]]*', '***', 'g'), 100);
begin
  if coalesce(current_setting('role', true), '') <> 'service_role'
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Chỉ máy chủ được ghi nhật ký AI' using errcode = '42501';
  end if;
  if p_provider is null or p_provider not in ('gemini', 'groq', 'cloudflare', 'mistral')
     or p_model_id is null or length(trim(p_model_id)) not between 1 and 120
     or p_capability is null or p_capability not in ('text', 'image', 'audio', 'embedding')
     or p_status is null or p_status not in ('success', 'failed') then
    raise exception 'Nhật ký AI không hợp lệ' using errcode = '22023';
  end if;
  insert into public.platform_ai_operation_logs (
    tenant_id, provider, model_id, capability, status, latency_ms,
    fallback_count, fallback_reason, error_code
  ) values (
    p_tenant_id, p_provider, trim(p_model_id), p_capability, p_status,
    case when p_latency_ms is not null and p_latency_ms >= 0 then p_latency_ms else null end,
    least(greatest(coalesce(p_fallback_count, 0), 0), 20),
    nullif(v_reason, ''), nullif(v_error, '')
  );
end;
$$;
revoke all on function public.svc_platform_ai_operation_log(uuid, text, text, text, text, integer, integer, text, text) from public, anon, authenticated;
grant execute on function public.svc_platform_ai_operation_log(uuid, text, text, text, text, integer, integer, text, text) to service_role;

create or replace function public.platform_ai_operation_logs_list(p_limit integer default 50)
returns setof public.platform_ai_operation_logs
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được xem nhật ký vận hành AI' using errcode = '42501';
  end if;
  return query
  select l.*
    from public.platform_ai_operation_logs l
   order by l.created_at desc, l.id desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;
revoke all on function public.platform_ai_operation_logs_list(integer) from public, anon, authenticated;
grant execute on function public.platform_ai_operation_logs_list(integer) to authenticated;
