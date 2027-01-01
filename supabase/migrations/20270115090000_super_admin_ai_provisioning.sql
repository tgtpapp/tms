-- =====================================================================
-- SA04 – AI Platform: cơ chế cấp phát AI thống nhất từ Super Admin → runtime
--
-- Nguyên nhân gốc được sửa trong migration này:
--  1. Có HAI nguồn sự thật cho danh sách model được phép: danh mục
--     platform_ai_models và một danh sách viết cứng trong RPC
--     platform_set_tenant_gemini_models. Danh sách viết cứng chặn cả model
--     đã đăng ký/đã xác minh và không phản ánh dữ liệu thật của tenant.
--  2. Không có RPC/giao diện nào để Super Admin xem và phân bổ model cho
--     từng nhà xe, nên chức năng "cấp quyền model cho tenant" chỉ tồn tại ở
--     tầng database và không thể vận hành từ ứng dụng.
--  3. Nhà cung cấp chỉ là chuỗi tự do: có thể bật một provider mà runtime
--     không có adapter, khiến giao diện hiển thị cấu hình khác runtime.
--  4. Runtime đọc chính sách không thống nhất (AI Workforce/AI Studio/live
--     không lọc theo allowlist của tenant).
--  5. Không có kiểm tra kết nối AI, không lưu lịch sử kiểm tra, không audit
--     thay đổi danh mục, không có hạn mức và theo dõi sử dụng theo tenant.
--
-- Nguyên tắc:
--  * Additive, không xóa bảng/cột/dữ liệu hiện hữu.
--  * Mọi RPC đều SECURITY DEFINER + kiểm tra app.is_platform_admin() bên trong.
--  * Không trả API Key, không ghi API Key vào log/audit.
--  * Runtime chỉ đọc qua RPC service_role; trình duyệt bị từ chối.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Helper: chặn mọi thao tác cấp phát nếu không phải Super Admin
-- ---------------------------------------------------------------------
create or replace function app.require_platform_admin()
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được quản lý cấp phát AI của nền tảng'
      using errcode = '42501';
  end if;
end;
$$;
revoke all on function app.require_platform_admin() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Danh mục nhà cung cấp AI (một nguồn sự thật cho provider)
-- ---------------------------------------------------------------------
create table if not exists public.platform_ai_providers (
  code                 text primary key check (code ~ '^[a-z][a-z0-9_-]{1,39}$'),
  display_name         text not null check (length(trim(display_name)) between 1 and 80),
  -- Chỉ nhận adapter mà runtime thực sự có. Không cho khai báo provider "trên giấy".
  adapter              text not null check (adapter in ('gemini')),
  runtime_supported    boolean not null default true,
  capabilities         text[] not null default array['text']::text[]
                       check (cardinality(capabilities) > 0
                              and capabilities <@ array['text','image','audio','embedding']::text[]),
  credential_scope     text not null default 'tenant'
                       check (credential_scope in ('platform','tenant','both')),
  free_tier_available  boolean not null default false,
  pricing_source_url   text check (pricing_source_url is null or pricing_source_url ~ '^https://[^[:space:]]+$'),
  status               text not null default 'active' check (status in ('active','disabled')),
  notes                text check (notes is null or length(notes) <= 500),
  last_check_status    text check (last_check_status is null or last_check_status in ('ok','degraded','down')),
  last_check_latency_ms integer check (last_check_latency_ms is null or last_check_latency_ms >= 0),
  last_check_message   text check (last_check_message is null or length(last_check_message) <= 300),
  last_checked_at      timestamptz,
  updated_by           uuid references auth.users(id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

insert into public.platform_ai_providers
  (code, display_name, adapter, runtime_supported, capabilities, credential_scope,
   free_tier_available, pricing_source_url, status, notes)
values
  ('gemini', 'Google Gemini (Developer API)', 'gemini', true,
   array['text','image','audio','embedding']::text[], 'tenant', true,
   'https://aistudio.google.com/docs/pricing', 'active',
   'Adapter runtime duy nhất đang hoạt động. Khóa API thuộc riêng từng nhà xe (Vault).')
on conflict (code) do nothing;

-- Giữ nguyên dữ liệu: provider đã có trong danh mục model nhưng chưa có trong danh mục
-- provider được ghi nhận ở trạng thái tắt (chưa có adapter runtime) thay vì bị xóa.
insert into public.platform_ai_providers (code, display_name, adapter, runtime_supported, status, notes)
select distinct m.provider, m.provider, 'gemini', false, 'disabled',
       'Tự động ghi nhận từ danh mục model cũ; chưa có adapter runtime.'
from public.platform_ai_models m
on conflict (code) do nothing;

alter table public.platform_ai_providers enable row level security;
revoke all on public.platform_ai_providers from public, anon, authenticated;
grant all on public.platform_ai_providers to service_role;
comment on table public.platform_ai_providers is
  'Danh mục nhà cung cấp AI cấp nền tảng. Chỉ Super Admin quản lý qua RPC; trình duyệt không đọc trực tiếp.';

drop trigger if exists platform_ai_providers_touch on public.platform_ai_providers;
create trigger platform_ai_providers_touch before update on public.platform_ai_providers
  for each row execute function app.touch_updated_at();

-- Tắt provider thì mọi model của provider đó phải tắt theo: trạng thái giao diện
-- không được nói "đang bật" trong khi runtime đã ngừng dùng.
create or replace function app.platform_ai_provider_cascade_disable()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'disabled' and (old.status is distinct from new.status or old.runtime_supported is distinct from new.runtime_supported) then
    update public.platform_ai_models m
       set enabled = false, updated_at = now()
     where m.provider = new.code and m.enabled;
  end if;
  return new;
end;
$$;
revoke all on function app.platform_ai_provider_cascade_disable() from public, anon, authenticated;

drop trigger if exists platform_ai_providers_cascade_disable on public.platform_ai_providers;
create trigger platform_ai_providers_cascade_disable
  after update on public.platform_ai_providers
  for each row execute function app.platform_ai_provider_cascade_disable();

-- ---------------------------------------------------------------------
-- 3. Danh mục model: bổ sung phân loại giá, lịch sử kiểm tra, liên kết provider
-- ---------------------------------------------------------------------
-- Cho phép model trả phí/chưa xác minh giá có URL nguồn giá (trước đây URL chỉ dùng cho free).
alter table public.platform_ai_models drop constraint if exists platform_ai_models_check;
alter table public.platform_ai_models
  add constraint platform_ai_models_check check (
    (free_tier
      and free_source_url is not null
      and free_source_url ~ '^https://[^[:space:]]+$'
      and free_verified_at is not null
      and free_verified_by is not null)
    or (not free_tier and free_verified_at is null and free_verified_by is null)
  );

alter table public.platform_ai_models
  add column if not exists price_source_url text
    check (price_source_url is null or price_source_url ~ '^https://[^[:space:]]+$'),
  add column if not exists last_check_status text
    check (last_check_status is null or last_check_status in ('ok','degraded','down')),
  add column if not exists last_check_latency_ms integer
    check (last_check_latency_ms is null or last_check_latency_ms >= 0),
  add column if not exists last_check_message text
    check (last_check_message is null or length(last_check_message) <= 300),
  add column if not exists last_checked_at timestamptz,
  add column if not exists notes text
    check (notes is null or length(notes) <= 500);

-- Phân loại giá là cột sinh: một nguồn sự thật duy nhất, không thể lệch với free_tier.
alter table public.platform_ai_models
  add column if not exists pricing_class text generated always as (
    case
      when free_tier then 'free'
      when price_source_url is not null or free_source_url is not null then 'paid'
      else 'unverified'
    end
  ) stored;

alter table public.platform_ai_models drop constraint if exists platform_ai_models_provider_fk;
alter table public.platform_ai_models
  add constraint platform_ai_models_provider_fk
  foreign key (provider) references public.platform_ai_providers(code)
  on update cascade on delete restrict;

create index if not exists platform_ai_models_capability_allocation_idx
  on public.platform_ai_models (provider, capability, fallback_priority, model_id);

-- Model đang được dùng bởi nhà xe nhưng chưa có trong danh mục (model ảnh/live):
-- ghi nhận minh bạch ở nhóm "chưa xác minh giá" để runtime chỉ dùng khi được
-- Super Admin phân bổ tường minh, không tự đưa vào vòng xoay miễn phí.
insert into public.platform_ai_models
  (provider, model_id, capability, free_tier, enabled, fallback_priority, price_source_url, notes)
values
  ('gemini', 'gemini-2.5-flash-image', 'image', false, true, 100, null,
   'Model tạo/chỉnh ảnh dùng bởi AI Studio. Chưa xác minh giá — cần Super Admin đối chiếu bảng giá chính thức.'),
  ('gemini', 'gemini-3.8-live', 'audio', false, true, 100, null,
   'Model Trợ lý giọng nói (Gemini Live). Chưa xác minh giá — cần Super Admin đối chiếu bảng giá chính thức.')
on conflict (provider, model_id, capability) do nothing;

-- ---------------------------------------------------------------------
-- 4. Chính sách cấp phát của tenant: thêm trạng thái, cờ giá, hạn mức
-- ---------------------------------------------------------------------
alter table public.tenant_gemini_model_policies
  add column if not exists enabled boolean not null default true,
  add column if not exists allow_paid_models boolean not null default false,
  add column if not exists allow_unverified_models boolean not null default false,
  add column if not exists monthly_request_quota integer
    check (monthly_request_quota is null or monthly_request_quota between 1 and 10000000),
  add column if not exists notes text
    check (notes is null or length(notes) <= 500),
  add column if not exists provisioned_by uuid;

-- Giữ nguyên hành vi hiện tại: tenant đang được phân bổ model chưa xác minh giá
-- (ảnh/live) tiếp tục dùng được, nhưng cờ được ghi nhận tường minh để giao diện
-- và runtime cùng nhìn thấy một trạng thái.
update public.tenant_gemini_model_policies p
   set allow_unverified_models = true
 where not p.allow_unverified_models
   and exists (
     select 1 from public.platform_ai_models m
      where m.model_id = any (p.allowed_models)
        and m.pricing_class = 'unverified'
   );

-- ---------------------------------------------------------------------
-- 5. Theo dõi sử dụng và hạn mức theo tenant (không chứa nội dung/prompt)
-- ---------------------------------------------------------------------
create table if not exists public.tenant_ai_usage_daily (
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  usage_date    date not null default ((now() at time zone 'utc')::date),
  capability    text not null check (capability in ('text','image','audio','embedding')),
  provider      text not null check (provider ~ '^[a-z][a-z0-9_-]{1,39}$'),
  model_id      text not null check (model_id ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  success_count bigint not null default 0 check (success_count >= 0),
  failure_count bigint not null default 0 check (failure_count >= 0),
  last_used_at  timestamptz not null default now(),
  primary key (tenant_id, usage_date, capability, provider, model_id)
);
create index if not exists tenant_ai_usage_month_idx
  on public.tenant_ai_usage_daily (tenant_id, usage_date desc);

alter table public.tenant_ai_usage_daily enable row level security;
revoke all on public.tenant_ai_usage_daily from public, anon, authenticated;
grant select, insert, update on public.tenant_ai_usage_daily to service_role;
comment on table public.tenant_ai_usage_daily is
  'Đếm lượt gọi AI theo tenant/ngày/capability/model để thi hành hạn mức. Không chứa prompt, ảnh hay nội dung nghiệp vụ.';

-- Lịch sử kiểm tra kết nối nhà cung cấp AI
create table if not exists public.platform_ai_check_runs (
  id          bigint generated always as identity primary key,
  scope       text not null check (scope in ('provider','model','tenant_key')),
  provider    text not null check (provider ~ '^[a-z][a-z0-9_-]{1,39}$'),
  model_id    text check (model_id is null or model_id ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  tenant_id   uuid references public.tenants(id) on delete cascade,
  status      text not null check (status in ('ok','degraded','down')),
  latency_ms  integer check (latency_ms is null or latency_ms >= 0),
  http_status integer check (http_status is null or http_status between 100 and 599),
  message     text check (message is null or length(message) <= 300),
  checked_by  uuid,
  checked_at  timestamptz not null default now()
);
create index if not exists platform_ai_check_runs_time_idx
  on public.platform_ai_check_runs (checked_at desc);

alter table public.platform_ai_check_runs enable row level security;
revoke all on public.platform_ai_check_runs from public, anon, authenticated;
grant select, insert on public.platform_ai_check_runs to service_role;

-- ---------------------------------------------------------------------
-- 6. RPC Super Admin: danh mục nhà cung cấp
-- ---------------------------------------------------------------------
create or replace function public.platform_ai_provider_list()
returns table (
  code text,
  display_name text,
  adapter text,
  runtime_supported boolean,
  capabilities text[],
  credential_scope text,
  free_tier_available boolean,
  pricing_source_url text,
  status text,
  notes text,
  last_check_status text,
  last_check_latency_ms integer,
  last_check_message text,
  last_checked_at timestamptz,
  model_count integer,
  runtime_model_count integer,
  updated_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
  select p.code, p.display_name, p.adapter, p.runtime_supported, p.capabilities,
         p.credential_scope, p.free_tier_available, p.pricing_source_url, p.status,
         p.notes, p.last_check_status, p.last_check_latency_ms, p.last_check_message,
         p.last_checked_at,
         (select count(*)::int from public.platform_ai_models m where m.provider = p.code),
         (select count(*)::int from public.platform_ai_models m
           where m.provider = p.code and m.enabled) ,
         p.updated_at
  from public.platform_ai_providers p
  order by p.status, p.code;
end;
$$;
revoke all on function public.platform_ai_provider_list() from public, anon, authenticated;
grant execute on function public.platform_ai_provider_list() to authenticated;

create or replace function public.platform_ai_provider_upsert(
  p_code text,
  p_display_name text,
  p_adapter text,
  p_status text default 'active',
  p_notes text default null,
  p_pricing_source_url text default null
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_code text := lower(trim(coalesce(p_code, '')));
  v_source text := nullif(trim(coalesce(p_pricing_source_url, '')), '');
  v_exists boolean;
begin
  perform app.require_platform_admin();
  if v_code !~ '^[a-z][a-z0-9_-]{1,39}$' then
    raise exception 'Mã nhà cung cấp không hợp lệ' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(p_display_name, '')), '') is null then
    raise exception 'Tên hiển thị nhà cung cấp không được để trống' using errcode = '22023';
  end if;
  -- Chỉ nhận adapter mà runtime thật sự hỗ trợ; tránh cấu hình "có giao diện, không có runtime".
  if coalesce(p_adapter, '') not in ('gemini') then
    raise exception 'Adapter "%" chưa có trong runtime AI; không thể bật nhà cung cấp này',
      coalesce(p_adapter, '') using errcode = '22023';
  end if;
  if coalesce(p_status, 'active') not in ('active','disabled') then
    raise exception 'Trạng thái nhà cung cấp không hợp lệ' using errcode = '22023';
  end if;
  if v_source is not null and v_source !~ '^https://[^[:space:]]+$' then
    raise exception 'URL bảng giá phải là HTTPS công khai' using errcode = '22023';
  end if;

  select exists (select 1 from public.platform_ai_providers p where p.code = v_code) into v_exists;
  insert into public.platform_ai_providers
    (code, display_name, adapter, runtime_supported, capabilities, credential_scope,
     free_tier_available, pricing_source_url, status, notes, updated_by)
  values
    (v_code, trim(p_display_name), p_adapter, true,
     array['text','image','audio','embedding']::text[], 'tenant',
     true, v_source, coalesce(p_status, 'active'), nullif(trim(coalesce(p_notes, '')), ''), auth.uid())
  on conflict (code) do update set
    display_name = excluded.display_name,
    adapter = excluded.adapter,
    runtime_supported = true,
    status = excluded.status,
    notes = excluded.notes,
    pricing_source_url = excluded.pricing_source_url,
    updated_by = excluded.updated_by;

  perform public.platform_write_audit(
    case when v_exists then 'update' else 'create' end,
    'platform_ai_provider', v_code,
    jsonb_build_object('display_name', trim(p_display_name), 'adapter', p_adapter,
                       'status', coalesce(p_status, 'active'))
  );
  return v_code;
end;
$$;
revoke all on function public.platform_ai_provider_upsert(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.platform_ai_provider_upsert(text, text, text, text, text, text) to authenticated;

create or replace function public.platform_ai_provider_set_status(
  p_code text,
  p_status text,
  p_reason text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_code text := lower(trim(coalesce(p_code, '')));
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_old text;
begin
  perform app.require_platform_admin();
  if coalesce(p_status, '') not in ('active','disabled') then
    raise exception 'Trạng thái nhà cung cấp không hợp lệ' using errcode = '22023';
  end if;
  if v_reason is null then
    raise exception 'Bắt buộc nhập lý do thay đổi trạng thái nhà cung cấp AI' using errcode = '22023';
  end if;
  select p.status into v_old from public.platform_ai_providers p where p.code = v_code for update;
  if v_old is null then
    raise exception 'Không tìm thấy nhà cung cấp AI' using errcode = 'P0002';
  end if;
  if v_old = p_status then
    return;
  end if;
  update public.platform_ai_providers p
     set status = p_status, updated_by = auth.uid()
   where p.code = v_code;

  -- Provider shutdown is a hard stop: disable its model records as well so the
  -- registry never presents them as enabled. Re-enabling a provider must not
  -- silently re-enable models that an operator may have intentionally disabled.
  if p_status = 'disabled' then
    update public.platform_ai_models
       set enabled = false, updated_by = auth.uid()
     where provider = v_code and enabled;
  end if;

  perform public.platform_write_audit(
    'update', 'platform_ai_provider', v_code,
    jsonb_build_object('status_from', v_old, 'status_to', p_status, 'reason', v_reason)
  );
end;
$$;
revoke all on function public.platform_ai_provider_set_status(text, text, text) from public, anon, authenticated;
grant execute on function public.platform_ai_provider_set_status(text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 7. RPC Super Admin: danh mục model
-- ---------------------------------------------------------------------
create or replace function public.platform_ai_model_registry_upsert(
  p_provider text,
  p_model_id text,
  p_capability text,
  p_free_tier boolean,
  p_enabled boolean,
  p_fallback_priority integer,
  p_free_source_url text default null,
  p_price_source_url text default null,
  p_notes text default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_source text := nullif(trim(coalesce(p_free_source_url, '')), '');
  v_price_source text := nullif(trim(coalesce(p_price_source_url, '')), '');
  v_provider public.platform_ai_providers;
begin
  perform app.require_platform_admin();
  if p_provider is null or p_provider !~ '^[a-z][a-z0-9_-]{1,39}$'
     or p_model_id is null or p_model_id !~ '^[a-z0-9][a-z0-9._-]{0,99}$'
     or p_capability is null or p_capability not in ('text', 'image', 'audio', 'embedding')
     or p_fallback_priority is null or p_fallback_priority not between 0 and 10000 then
    raise exception 'Thông tin provider/model/năng lực/thứ tự không hợp lệ' using errcode = '22023';
  end if;
  if p_free_tier and (v_source is null or v_source !~ '^https://[^[:space:]]+$') then
    raise exception 'Model miễn phí cần nguồn HTTPS để Super Admin xác minh' using errcode = '22023';
  end if;
  if v_price_source is not null and v_price_source !~ '^https://[^[:space:]]+$' then
    raise exception 'URL bảng giá phải là HTTPS công khai' using errcode = '22023';
  end if;

  select * into v_provider from public.platform_ai_providers p where p.code = p_provider;
  if v_provider.code is null then
    raise exception 'Nhà cung cấp AI chưa có trong danh mục nền tảng' using errcode = '22023';
  end if;
  if not (p_capability = any (v_provider.capabilities)) then
    raise exception 'Nhà cung cấp % không hỗ trợ năng lực %', p_provider, p_capability using errcode = '22023';
  end if;
  if coalesce(p_enabled, false) and (v_provider.status <> 'active' or not v_provider.runtime_supported) then
    raise exception 'Không thể bật model khi nhà cung cấp đang tắt hoặc chưa có adapter runtime' using errcode = '22023';
  end if;

  insert into public.platform_ai_models (
    provider, model_id, capability, free_tier, enabled, fallback_priority,
    free_source_url, free_verified_at, free_verified_by, price_source_url, notes, updated_by
  ) values (
    p_provider, p_model_id, p_capability, coalesce(p_free_tier, false), coalesce(p_enabled, false), p_fallback_priority,
    case when p_free_tier then v_source else null end,
    case when p_free_tier then now() else null end,
    case when p_free_tier then auth.uid() else null end,
    v_price_source,
    nullif(trim(coalesce(p_notes, '')), ''),
    auth.uid()
  )
  on conflict (provider, model_id, capability) do update set
    free_tier = excluded.free_tier,
    enabled = excluded.enabled,
    fallback_priority = excluded.fallback_priority,
    free_source_url = excluded.free_source_url,
    free_verified_at = excluded.free_verified_at,
    free_verified_by = excluded.free_verified_by,
    price_source_url = excluded.price_source_url,
    notes = excluded.notes,
    updated_by = excluded.updated_by,
    updated_at = now()
  returning id into v_id;

  perform public.platform_write_audit(
    'update', 'platform_ai_model', p_provider || ':' || p_model_id || ':' || p_capability,
    jsonb_build_object('provider', p_provider, 'model_id', p_model_id,
                       'capability', p_capability, 'free_tier', coalesce(p_free_tier, false),
                       'enabled', coalesce(p_enabled, false),
                       'fallback_priority', p_fallback_priority)
  );
  return v_id;
end;
$$;
revoke all on function public.platform_ai_model_registry_upsert(text, text, text, boolean, boolean, integer, text, text, text) from public, anon, authenticated;
grant execute on function public.platform_ai_model_registry_upsert(text, text, text, boolean, boolean, integer, text, text, text) to authenticated;

-- Chỉ giữ MỘT hàm upsert (một nguồn sự thật). Chữ ký cũ 7 tham số được bỏ để không
-- tồn tại hai đường ghi danh mục; client cũ gọi 7 tham số vẫn khớp nhờ giá trị mặc định.
drop function if exists public.platform_ai_model_registry_upsert(text, text, text, boolean, boolean, integer, text);

create or replace function public.platform_ai_model_registry_set_enabled(
  p_provider text,
  p_model_id text,
  p_capability text,
  p_enabled boolean
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_enabled boolean;
  v_provider_status text;
  v_runtime boolean;
begin
  perform app.require_platform_admin();
  select m.enabled into v_enabled
    from public.platform_ai_models m
   where m.provider = p_provider and m.model_id = p_model_id and m.capability = p_capability
   for update;
  if v_enabled is null then
    raise exception 'Không tìm thấy model trong danh mục' using errcode = 'P0002';
  end if;
  if coalesce(p_enabled, false) then
    select p.status, p.runtime_supported into v_provider_status, v_runtime
      from public.platform_ai_providers p where p.code = p_provider;
    if v_provider_status is distinct from 'active' or not coalesce(v_runtime, false) then
      raise exception 'Không thể bật model khi nhà cung cấp đang tắt hoặc chưa có adapter runtime' using errcode = '22023';
    end if;
  end if;
  update public.platform_ai_models m
     set enabled = coalesce(p_enabled, false), updated_by = auth.uid(), updated_at = now()
   where m.provider = p_provider and m.model_id = p_model_id and m.capability = p_capability;

  perform public.platform_write_audit(
    'update', 'platform_ai_model', p_provider || ':' || p_model_id || ':' || p_capability,
    jsonb_build_object('enabled_from', v_enabled, 'enabled_to', coalesce(p_enabled, false))
  );
end;
$$;
revoke all on function public.platform_ai_model_registry_set_enabled(text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.platform_ai_model_registry_set_enabled(text, text, text, boolean) to authenticated;

create or replace function public.platform_ai_model_registry_remove(
  p_provider text,
  p_model_id text,
  p_capability text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenants text;
begin
  perform app.require_platform_admin();
  -- Model đang được phân bổ cho bất kỳ nhà xe nào thì không được xóa: thu hồi trước,
  -- tránh tình trạng chính sách tenant trỏ tới một model không còn trong danh mục.
  select string_agg(t.code, ', ' order by t.code) into v_tenants
    from public.tenant_gemini_model_policies p
    join public.tenants t on t.id = p.tenant_id
   where p_model_id = any (p.allowed_models);
  if v_tenants is not null then
    raise exception 'Model đang được phân bổ cho nhà xe (%). Hãy thu hồi phân bổ trước khi xóa.', v_tenants
      using errcode = '23503';
  end if;
  delete from public.platform_ai_models m
   where m.provider = p_provider and m.model_id = p_model_id and m.capability = p_capability;
  if not found then
    raise exception 'Không tìm thấy model trong danh mục' using errcode = 'P0002';
  end if;
  perform public.platform_write_audit(
    'delete', 'platform_ai_model', p_provider || ':' || p_model_id || ':' || p_capability,
    jsonb_build_object('provider', p_provider, 'model_id', p_model_id, 'capability', p_capability)
  );
end;
$$;
revoke all on function public.platform_ai_model_registry_remove(text, text, text) from public, anon, authenticated;
grant execute on function public.platform_ai_model_registry_remove(text, text, text) to authenticated;

-- Ghi kết quả kiểm tra kết nối (dùng bởi Edge Function platform-ai-check).
create or replace function public.platform_ai_check_record(
  p_scope text,
  p_provider text,
  p_model_id text,
  p_tenant_id uuid,
  p_status text,
  p_latency_ms integer,
  p_http_status integer,
  p_message text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_message text := left(nullif(trim(coalesce(p_message, '')), ''), 300);
begin
  perform app.require_platform_admin();
  if coalesce(p_scope, '') not in ('provider','model','tenant_key') then
    raise exception 'Phạm vi kiểm tra không hợp lệ' using errcode = '22023';
  end if;
  if coalesce(p_status, '') not in ('ok','degraded','down') then
    raise exception 'Trạng thái kiểm tra không hợp lệ' using errcode = '22023';
  end if;
  if p_provider is null or p_provider !~ '^[a-z][a-z0-9_-]{1,39}$' then
    raise exception 'Nhà cung cấp không hợp lệ' using errcode = '22023';
  end if;
  if p_model_id is not null and p_model_id !~ '^[a-z0-9][a-z0-9._-]{0,99}$' then
    raise exception 'Mã model không hợp lệ' using errcode = '22023';
  end if;

  insert into public.platform_ai_check_runs
    (scope, provider, model_id, tenant_id, status, latency_ms, http_status, message, checked_by)
  values
    (p_scope, p_provider, p_model_id, p_tenant_id, p_status,
     greatest(coalesce(p_latency_ms, 0), 0), p_http_status, v_message, auth.uid());

  update public.platform_ai_providers p
     set last_check_status = p_status,
         last_check_latency_ms = greatest(coalesce(p_latency_ms, 0), 0),
         last_check_message = v_message,
         last_checked_at = now()
   where p.code = p_provider;

  if p_model_id is not null then
    update public.platform_ai_models m
       set last_check_status = p_status,
           last_check_latency_ms = greatest(coalesce(p_latency_ms, 0), 0),
           last_check_message = v_message,
           last_checked_at = now()
     where m.provider = p_provider and m.model_id = p_model_id
       and (p_scope <> 'model' or m.capability is not null);
  end if;

  perform public.platform_write_audit(
    'check', 'platform_ai_connection',
    p_provider || case when p_model_id is null then '' else ':' || p_model_id end,
    jsonb_build_object('scope', p_scope, 'status', p_status, 'http_status', p_http_status,
                       'tenant_id', p_tenant_id, 'latency_ms', p_latency_ms)
  );
end;
$$;
revoke all on function public.platform_ai_check_record(text, text, text, uuid, text, integer, integer, text) from public, anon, authenticated;
grant execute on function public.platform_ai_check_record(text, text, text, uuid, text, integer, integer, text) to authenticated;

-- Lịch sử kiểm tra kết nối: cùng một nguồn dữ liệu cho giao diện SA04 (không đọc bảng trực tiếp).
create or replace function public.platform_ai_check_list(
  p_tenant_id uuid default null,
  p_limit integer default 50
)
returns table (
  id bigint,
  scope text,
  provider text,
  model_id text,
  tenant_id uuid,
  tenant_code text,
  status text,
  latency_ms integer,
  http_status integer,
  message text,
  checked_by uuid,
  checked_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  perform app.require_platform_admin();
  return query
  select r.id, r.scope, r.provider, r.model_id, r.tenant_id, t.code,
         r.status, r.latency_ms, r.http_status, r.message, r.checked_by, r.checked_at
  from public.platform_ai_check_runs r
  left join public.tenants t on t.id = r.tenant_id
  where p_tenant_id is null or r.tenant_id = p_tenant_id
  order by r.checked_at desc, r.id desc
  limit v_limit;
end;
$$;
revoke all on function public.platform_ai_check_list(uuid, integer) from public, anon, authenticated;
grant execute on function public.platform_ai_check_list(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------
-- 8. RPC Super Admin: phân bổ model và hạn mức cho từng nhà xe
-- ---------------------------------------------------------------------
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
         coalesce(u.requests, 0),
         coalesce(u.failures, 0),
         case
           when p.monthly_request_quota is null then false
           else coalesce(u.requests, 0) >= p.monthly_request_quota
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
  order by t.created_at, t.code;
end;
$$;
revoke all on function public.platform_tenant_ai_policy_list() from public, anon, authenticated;
grant execute on function public.platform_tenant_ai_policy_list() to authenticated;

-- Kiểm tra model có được phép phân bổ: phải có trong danh mục, provider đang hoạt động,
-- model đang bật. Trả về bảng model -> pricing_class để RPC kiểm tra cờ giá.
create or replace function app.ai_allocatable_models(p_models text[])
returns table (model_id text, capability text, provider text, pricing_class text, fallback_priority integer)
language sql stable security definer set search_path = ''
as $$
  select m.model_id, m.capability, m.provider, m.pricing_class, m.fallback_priority
  from public.platform_ai_models m
  join public.platform_ai_providers p on p.code = m.provider
  where m.model_id = any (coalesce(p_models, array[]::text[]))
    and m.enabled
    and p.status = 'active'
    and p.runtime_supported
$$;
revoke all on function app.ai_allocatable_models(text[]) from public, anon, authenticated;

create or replace function public.platform_tenant_ai_policy_set(
  p_tenant_id uuid,
  p_allowed_models text[],
  p_allow_paid_models boolean default false,
  p_monthly_request_quota integer default null,
  p_enabled boolean default true,
  p_allow_unverified_models boolean default false,
  p_notes text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_models text[];
  v_missing text;
  v_unlisted_price text;
  v_paid text;
  v_blocked text;
  v_connection_model text;
  v_new_connection_model text;
  v_old_models text[] := array[]::text[];
begin
  perform app.require_platform_admin();
  if p_tenant_id is null then
    raise exception 'Thiếu nhà xe cần phân bổ AI' using errcode = '22023';
  end if;
  if p_monthly_request_quota is not null and p_monthly_request_quota not between 1 and 10000000 then
    raise exception 'Hạn mức phải từ 1 đến 10.000.000 lượt/tháng' using errcode = '22023';
  end if;

  select array_agg(distinct trim(x) order by trim(x)) into v_models
    from unnest(coalesce(p_allowed_models, array[]::text[])) as input(x)
   where nullif(trim(x), '') is not null;
  v_models := coalesce(v_models, array[]::text[]);

  if cardinality(v_models) = 0 then
    raise exception 'Phải chọn ít nhất một model. Muốn ngừng cấp AI, hãy dùng chức năng thu hồi.' using errcode = '22023';
  end if;
  if cardinality(v_models) > 20 then
    raise exception 'Một nhà xe chỉ được phân bổ tối đa 20 model' using errcode = '22023';
  end if;

  perform 1 from public.tenants t where t.id = p_tenant_id for update;
  if not found then
    raise exception 'Không tìm thấy nhà xe' using errcode = 'P0002';
  end if;

  -- Toàn bộ model phải tồn tại trong danh mục và đang bật; không nhận tên tự do.
  select string_agg(x, ', ') into v_missing
    from unnest(v_models) as input(x)
   where not exists (select 1 from public.platform_ai_models m where m.model_id = x);
  if v_missing is not null then
    raise exception 'Model chưa có trong danh mục nền tảng: %', v_missing using errcode = '22023';
  end if;

  select string_agg(x, ', ') into v_blocked
    from unnest(v_models) as input(x)
   where not exists (
     select 1 from app.ai_allocatable_models(array[x]) a
   );
  if v_blocked is not null then
    raise exception 'Model đang tắt hoặc nhà cung cấp chưa hoạt động: %', v_blocked using errcode = '22023';
  end if;

  select string_agg(a.model_id, ', ' order by a.model_id) into v_paid
    from app.ai_allocatable_models(v_models) a
   where a.pricing_class = 'paid';
  if v_paid is not null and not coalesce(p_allow_paid_models, false) then
    raise exception 'Model trả phí (%) chưa được cho phép cho nhà xe này', v_paid using errcode = '22023';
  end if;

  select string_agg(a.model_id, ', ' order by a.model_id) into v_unlisted_price
    from app.ai_allocatable_models(v_models) a
   where a.pricing_class = 'unverified';
  if v_unlisted_price is not null and not coalesce(p_allow_unverified_models, false) then
    raise exception 'Model chưa xác minh giá (%) cần Super Admin xác nhận rõ ràng trước khi phân bổ',
      v_unlisted_price using errcode = '22023';
  end if;

  select coalesce(p.allowed_models, array[]::text[]) into v_old_models
    from public.tenant_gemini_model_policies p where p.tenant_id = p_tenant_id;

  insert into public.tenant_gemini_model_policies
    (tenant_id, allowed_models, enabled, allow_paid_models, allow_unverified_models,
     monthly_request_quota, notes, updated_by, provisioned_by, updated_at)
  values
    (p_tenant_id, v_models, coalesce(p_enabled, true), coalesce(p_allow_paid_models, false),
     coalesce(p_allow_unverified_models, false), p_monthly_request_quota,
     nullif(trim(coalesce(p_notes, '')), ''), auth.uid(), auth.uid(), now())
  on conflict (tenant_id) do update set
    allowed_models = excluded.allowed_models,
    enabled = excluded.enabled,
    allow_paid_models = excluded.allow_paid_models,
    allow_unverified_models = excluded.allow_unverified_models,
    monthly_request_quota = excluded.monthly_request_quota,
    notes = excluded.notes,
    updated_by = excluded.updated_by,
    provisioned_by = excluded.provisioned_by,
    updated_at = now();

  -- Model đang dùng của nhà xe phải nằm trong danh sách vừa cấp. Nếu bị thu hồi thì
  -- chuyển sang model text còn được phép (nếu có) thay vì để runtime dùng model đã thu hồi.
  select model into v_connection_model
    from public.tenant_ai_connections c where c.tenant_id = p_tenant_id for update;
  if v_connection_model is not null and not (v_connection_model = any (v_models)) then
    select a.model_id into v_new_connection_model
      from app.ai_allocatable_models(v_models) a
     where a.capability = 'text'
     order by a.fallback_priority, a.model_id
     limit 1;
    if v_new_connection_model is not null then
      update public.tenant_ai_connections
         set model = v_new_connection_model, updated_at = now()
       where tenant_id = p_tenant_id;
    end if;
  end if;

  perform public.platform_write_audit(
    'update', 'tenant_ai_policy', p_tenant_id::text,
    jsonb_build_object(
      'allowed_models_from', to_jsonb(v_old_models),
      'allowed_models_to', to_jsonb(v_models),
      'enabled', coalesce(p_enabled, true),
      'allow_paid_models', coalesce(p_allow_paid_models, false),
      'allow_unverified_models', coalesce(p_allow_unverified_models, false),
      'monthly_request_quota', p_monthly_request_quota,
      'active_model', coalesce(v_connection_model, '')
    )
  );

  return jsonb_build_object(
    'tenant_id', p_tenant_id,
    'allowed_models', to_jsonb(v_models),
    'enabled', coalesce(p_enabled, true),
    'active_model', coalesce(v_new_connection_model, v_connection_model)
  );
end;
$$;
revoke all on function public.platform_tenant_ai_policy_set(uuid, text[], boolean, integer, boolean, boolean, text) from public, anon, authenticated;
grant execute on function public.platform_tenant_ai_policy_set(uuid, text[], boolean, integer, boolean, boolean, text) to authenticated;

create or replace function public.platform_tenant_ai_policy_revoke(
  p_tenant_id uuid,
  p_reason text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_exists boolean;
begin
  perform app.require_platform_admin();
  if v_reason is null then
    raise exception 'Bắt buộc nhập lý do thu hồi quyền sử dụng AI' using errcode = '22023';
  end if;
  select exists (select 1 from public.tenant_gemini_model_policies p where p.tenant_id = p_tenant_id)
    into v_exists;
  if not v_exists then
    raise exception 'Nhà xe chưa có cấu hình cấp phát AI' using errcode = 'P0002';
  end if;
  -- Thu hồi = tắt quyền sử dụng; không xóa danh sách model để còn truy vết và cấp lại nhanh.
  update public.tenant_gemini_model_policies
     set enabled = false, updated_by = auth.uid(), updated_at = now()
   where tenant_id = p_tenant_id;

  perform public.platform_write_audit(
    'revoke', 'tenant_ai_policy', p_tenant_id::text,
    jsonb_build_object('enabled', false, 'reason', v_reason)
  );
end;
$$;
revoke all on function public.platform_tenant_ai_policy_revoke(uuid, text) from public, anon, authenticated;
grant execute on function public.platform_tenant_ai_policy_revoke(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 9. Runtime: một nguồn cấu hình duy nhất cho mọi luồng AI của tenant
-- ---------------------------------------------------------------------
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

  select coalesce(sum(d.success_count + d.failure_count), 0)::bigint into v_quota_used
    from public.tenant_ai_usage_daily d
   where d.tenant_id = p_tenant
     and d.usage_date >= date_trunc('month', (now() at time zone 'utc'))::date;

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

create or replace function public.svc_tenant_ai_usage_record(
  p_tenant uuid,
  p_capability text,
  p_provider text,
  p_model_id text,
  p_success boolean
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role'
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Chỉ máy chủ được ghi nhận sử dụng AI' using errcode = '42501';
  end if;
  if p_tenant is null
     or coalesce(p_capability, '') not in ('text','image','audio','embedding')
     or p_provider is null or p_provider !~ '^[a-z][a-z0-9_-]{1,39}$'
     or p_model_id is null or p_model_id !~ '^[a-z0-9][a-z0-9._-]{0,99}$' then
    raise exception 'Dữ liệu ghi nhận sử dụng AI không hợp lệ' using errcode = '22023';
  end if;

  insert into public.tenant_ai_usage_daily
    (tenant_id, usage_date, capability, provider, model_id, success_count, failure_count, last_used_at)
  values
    (p_tenant, (now() at time zone 'utc')::date, p_capability, p_provider, p_model_id,
     case when coalesce(p_success, false) then 1 else 0 end,
     case when coalesce(p_success, false) then 0 else 1 end,
     now())
  on conflict (tenant_id, usage_date, capability, provider, model_id) do update set
    success_count = public.tenant_ai_usage_daily.success_count
                    + case when coalesce(p_success, false) then 1 else 0 end,
    failure_count = public.tenant_ai_usage_daily.failure_count
                    + case when coalesce(p_success, false) then 0 else 1 end,
    last_used_at = now();
end;
$$;
revoke all on function public.svc_tenant_ai_usage_record(uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.svc_tenant_ai_usage_record(uuid, text, text, text, boolean) to service_role;

-- ---------------------------------------------------------------------
-- 10. Đồng bộ vòng xoay dự phòng với danh mục provider
-- ---------------------------------------------------------------------
-- Vòng xoay tự động chỉ dùng model miễn phí đã xác minh của provider đang hoạt động.
create or replace function public.svc_platform_ai_approved_models(p_provider text, p_capability text)
returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(m.model_id order by m.fallback_priority, m.model_id), '{}'::text[])
  from public.platform_ai_models m
  join public.platform_ai_providers p on p.code = m.provider
  where m.provider = p_provider and m.capability = p_capability
    and m.enabled and m.free_tier and m.free_verified_at is not null
    and m.free_verified_by is not null and m.free_source_url is not null
    and p.status = 'active' and p.runtime_supported
$$;
revoke all on function public.svc_platform_ai_approved_models(text, text) from public, anon, authenticated;
grant execute on function public.svc_platform_ai_approved_models(text, text) to service_role;

-- ---------------------------------------------------------------------
-- 11. Bỏ danh sách model viết cứng: dùng đúng danh mục nền tảng
-- ---------------------------------------------------------------------
create or replace function public.platform_set_tenant_gemini_models(
  p_tenant uuid,
  p_models text[]
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  -- Giữ hàm cũ cho tương thích; toàn bộ kiểm tra nằm trong một luồng cấp phát duy nhất.
  return public.platform_tenant_ai_policy_set(
    p_tenant,
    p_models,
    true,
    null,
    true,
    true,
    'Cập nhật qua platform_set_tenant_gemini_models (tương thích)'
  );
end;
$$;
revoke execute on function public.platform_set_tenant_gemini_models(uuid, text[]) from public, anon;
grant execute on function public.platform_set_tenant_gemini_models(uuid, text[]) to authenticated;

comment on function public.platform_tenant_ai_policy_set(uuid, text[], boolean, integer, boolean, boolean, text) is
  'Luồng cấp phát AI duy nhất: chọn model từ danh mục, cờ giá, hạn mức và trạng thái cho từng nhà xe.';
comment on function public.svc_tenant_ai_runtime_config(uuid, text) is
  'Cấu hình runtime duy nhất cho mọi luồng AI của tenant (chat, workforce, studio, live). Fail-closed khi chưa cấp quyền/hết hạn mức.';

-- ---------------------------------------------------------------------
-- 12. Danh mục model miễn phí đã xác minh có sẵn ngay khi nền tảng có Super Admin
-- ---------------------------------------------------------------------
-- Vì sao cần: hai migration seed (20270111000000, 20270111010000) chỉ nạp danh mục
-- khi platform_admins ĐÃ có người. Hệ thống mới — hoặc bất kỳ lần cài lại nào khởi tạo
-- Super Admin SAU khi chạy migration, kể cả database CI — vì thế có danh mục rỗng:
-- mọi nhà xe bị chặn 'capability_not_allocated' dù đã kết nối khóa riêng, và Super Admin
-- phải gõ tay từng model. Thứ tự vận hành không được quyết định hành vi của hệ thống.
--
-- Idempotent và tôn trọng quyết định của người vận hành: model đã có (kể cả đang bị tắt
-- có chủ đích) không bị ghi đè hay bật lại.
create or replace function app.seed_platform_ai_free_models(p_admin uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_pricing_url constant text := 'https://ai.google.dev/gemini-api/docs/pricing';
begin
  if p_admin is null or not exists (select 1 from auth.users u where u.id = p_admin) then
    return;
  end if;
  insert into public.platform_ai_models (
    provider, model_id, capability, free_tier, enabled, fallback_priority,
    free_source_url, free_verified_at, free_verified_by, updated_by
  ) values
    ('gemini', 'gemini-helium', 'text', true, true, 10, v_pricing_url, now(), p_admin, p_admin),
    ('gemini', 'gemini-4-hydrogen', 'text', true, true, 20, v_pricing_url, now(), p_admin, p_admin),
    ('gemini', 'gemini-3.8-flash', 'text', true, true, 30, v_pricing_url, now(), p_admin, p_admin),
    ('gemini', 'gemini-3.6-flash', 'text', true, true, 40, v_pricing_url, now(), p_admin, p_admin),
    ('gemini', 'gemini-3.5-flash-lite', 'text', true, true, 50, v_pricing_url, now(), p_admin, p_admin)
  on conflict (provider, model_id, capability) do nothing;
end;
$$;
revoke all on function app.seed_platform_ai_free_models(uuid) from public, anon, authenticated;

-- Khởi tạo Super Admin: giữ nguyên toàn bộ quy tắc bảo mật (một lần, theo allowlist),
-- thêm đúng một bước cấp danh mục model để cấu hình cấp phát dùng được ngay.
create or replace function public.bootstrap_platform_admin()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Chưa đăng nhập' using errcode = '28000';
  end if;

  lock table public.platform_admins in exclusive mode;

  if exists (select 1 from public.platform_admins) then
    raise exception 'Hệ thống đã được khởi tạo' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.platform_bootstrap_allowlist
    where user_id = v_user_id
  ) then
    raise exception 'Tài khoản chưa được cấp quyền khởi tạo Super Admin' using errcode = '42501';
  end if;

  insert into public.platform_admins (user_id) values (v_user_id);
  delete from public.platform_bootstrap_allowlist where user_id = v_user_id;

  perform app.seed_platform_ai_free_models(v_user_id);
end;
$$;

revoke execute on function public.bootstrap_platform_admin() from public, anon;
grant execute on function public.bootstrap_platform_admin() to authenticated;

comment on function app.seed_platform_ai_free_models(uuid) is
  'Cấp danh mục model miễn phí đã xác minh (nguồn giá chính thức) ngay khi nền tảng có Super Admin đầu tiên; idempotent.';
