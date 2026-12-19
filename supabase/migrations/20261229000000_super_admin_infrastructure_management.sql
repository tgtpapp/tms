-- =====================================================================
-- Super Admin: Quản lý hạ tầng (Infrastructure Management) - Giai đoạn 2
-- Nguyên tắc provider-independent: mỗi nhà cung cấp kết nối qua adapter/lớp tích hợp.
-- Bí mật không viết cứng trong source code; lưu trong bảng credentials, chỉ service_role đọc/ghi.
-- =====================================================================

create schema if not exists app;
grant usage on schema app to authenticated, service_role;

-- Danh mục loại hạ tầng (provider-independent)
create table app.infrastructure_categories (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[a-z0-9_]{2,60}$'),
  name        text not null check (length(trim(name)) > 0),
  description text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Nhà cung cấp hạ tầng (ví dụ: Cloudflare, Supabase, Neon, AWS S3, …)
create table app.infrastructure_providers (
  id             uuid primary key default gen_random_uuid(),
  category_id    uuid not null references app.infrastructure_categories (id) on delete restrict,
  name           text not null check (length(trim(name)) > 0),
  display_name   text not null check (length(trim(display_name)) > 0),
  adapter_type   text not null check (adapter_type ~ '^[a-z0-9_]{2,60}$'), -- cloudflare, supabase, neon, s3, …
  endpoint       text,                                                     -- endpoint mặc định (để trống = dùng adapter mặc định)
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- Thành phần hạ tầng thuộc một provider (ví dụ: project Supabase, bucket S3, domain, …)
create table app.infrastructure_components (
  id             uuid primary key default gen_random_uuid(),
  provider_id    uuid not null references app.infrastructure_providers (id) on delete cascade,
  category_id    uuid not null references app.infrastructure_categories (id),
  name           text not null check (length(trim(name)) > 0),
  component_type text not null check (component_type ~ '^[a-z0-9_]{2,60}$'), -- hosting, api, db, bucket, auth, function, cron, webhook, domain, certificate
  status         text not null default 'pending' check (status in ('pending', 'ok', 'degraded', 'down')),
  endpoint       text,
  config         jsonb not null default '{}'::jsonb,                     -- cấu hình không bí mật (region, project_id, …)
  last_checked   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- Credentials / bí mật của provider (chỉ service_role đọc/ghi; frontend không đọc trực tiếp)
create table app.provider_credentials (
  id             uuid primary key default gen_random_uuid(),
  provider_id    uuid not null references app.infrastructure_providers (id) on delete cascade,
  secret_key     text not null check (length(trim(secret_key)) > 0),     -- CLOUDFLARE_API_TOKEN, SUPABASE_SERVICE_ROLE_KEY, …
  encrypted_value text not null check (length(trim(encrypted_value)) > 0),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (provider_id, secret_key)
);

-- Kết quả kiểm tra sức khỏe hạ tầng (ghi từng lần kiểm tra)
create table app.infrastructure_health_checks (
  id             bigint generated always as identity primary key,
  component_id   uuid references app.infrastructure_components (id) on delete cascade,
  status         text not null check (status in ('ok', 'degraded', 'down')),
  latency_ms     integer,
  message        text,
  checked_at     timestamptz not null default now()
);
create index infra_health_component_time_idx on app.infrastructure_health_checks (component_id, checked_at desc);

-- RLS
alter table app.infrastructure_categories enable row level security;
alter table app.infrastructure_providers enable row level security;
alter table app.infrastructure_components enable row level security;
alter table app.provider_credentials enable row level security;
alter table app.infrastructure_health_checks enable row level security;

revoke all on app.infrastructure_categories, app.infrastructure_providers, app.infrastructure_components,
  app.provider_credentials, app.infrastructure_health_checks from anon, authenticated;

-- Super Admin đọt toàn bộ cấu hình (không bí mật)
create policy infra_categories_select on app.infrastructure_categories for select to authenticated
  using (app.is_platform_admin());
create policy infra_providers_select on app.infrastructure_providers for select to authenticated
  using (app.is_platform_admin());
create policy infra_components_select on app.infrastructure_components for select to authenticated
  using (app.is_platform_admin());
create policy infra_health_select on app.infrastructure_health_checks for select to authenticated
  using (app.is_platform_admin());

-- Credentials: chỉ service_role (frontend không đọc)
grant select, insert, update on app.infrastructure_categories, app.infrastructure_providers,
  app.infrastructure_components to service_role;
grant select, insert, update on app.provider_credentials, app.infrastructure_health_checks to service_role;

-- Seed danh mục hạ tầng (provider-independent)
insert into app.infrastructure_categories (code, name, description) values
  ('frontend_hosting',  'Triển khai giao diện', 'Triển khai giao diện (Cloudflare Pages, Vercel, Netlify, …)'),
  ('backend',           'Dịch vụ máy chủ',     'Dịch vụ backend (Supabase, Edge Functions, Worker, …)'),
  ('database',          'Cơ sở dữ liệu',       'Cơ sở dữ liệu (Postgres, Neon, …)'),
  ('storage',           'Kho lưu trữ & tệp',   'Lưu trữ tệp, bản sao lưu (S3, R2, Supabase Storage, …)'),
  ('authentication',    'Xác thực',            'Supabase Auth, Auth0, …'),
  ('ai_providers',      'Dịch vụ AI',          'Gemini, OpenAI, Cloudflare AI, …'),
  ('backup_services',   'Sao lưu',             'Backup tự động, ripristino, …'),
  ('domain_tls',        'Tên miền & TLS',      'Tên miền, chứng chỉ SSL/TLS, …'),
  ('webhook_integrations','Webhook & tích hợp','Webhook, Zalo, Fanpage, …');

-- Thêm cột updated_at trigger (tái dùng hàm app.touch_updated_at đã có; idempotent để migration có thể chạy lại)
do $trigger$
begin
  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgname = 'infra_categories_touch'
      and tgrelid = 'app.infrastructure_categories'::regclass
      and not tgisinternal
  ) then
    create trigger infra_categories_touch before update on app.infrastructure_categories
      for each row execute function app.touch_updated_at();
  end if;

  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgname = 'infra_providers_touch'
      and tgrelid = 'app.infrastructure_providers'::regclass
      and not tgisinternal
  ) then
    create trigger infra_providers_touch before update on app.infrastructure_providers
      for each row execute function app.touch_updated_at();
  end if;

  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgname = 'infra_components_touch'
      and tgrelid = 'app.infrastructure_components'::regclass
      and not tgisinternal
  ) then
    create trigger infra_components_touch before update on app.infrastructure_components
      for each row execute function app.touch_updated_at();
  end if;

  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgname = 'infra_credentials_touch'
      and tgrelid = 'app.provider_credentials'::regclass
      and not tgisinternal
  ) then
    create trigger infra_credentials_touch before update on app.provider_credentials
      for each row execute function app.touch_updated_at();
  end if;
end;
$trigger$;

-- Hàm RPC: liệt kê hạ tầng (chỉ Super Admin)
create function app.infrastructure_list()
returns table (
  id uuid, category_id uuid, category_code text, category_name text,
  provider_id uuid, provider_name text, provider_display_name text, adapter_type text,
  component_id uuid, component_name text, component_type text, status text,
  endpoint text, last_checked timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select
    cat.id as id, cat.id as category_id, cat.code as category_code, cat.name as category_name,
    p.id as provider_id, p.name as provider_name, p.display_name as provider_display_name, p.adapter_type,
    comp.id as component_id, comp.name as component_name, comp.component_type, comp.status,
    comp.endpoint, comp.last_checked
  from app.infrastructure_categories cat
  left join app.infrastructure_providers p on p.category_id = cat.id and p.is_active
  left join app.infrastructure_components comp on comp.provider_id = p.id
  where cat.is_active
  order by cat.code, p.name, comp.name;
end;
$$;

revoke execute on function app.infrastructure_list() from public, anon;
grant execute on function app.infrastructure_list() to authenticated;
