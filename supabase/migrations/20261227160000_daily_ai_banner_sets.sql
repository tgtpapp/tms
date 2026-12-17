-- Daily AI Banner v2: một bộ AI toàn nền tảng gồm 7 ảnh được dựng trước 12:00 giờ Việt Nam.
-- Không có dữ liệu tenant trong prompt/asset; bộ ảnh chung chỉ chứa artwork công khai.
-- Generation mặc định TẮT để không phát sinh inference/storage cost trước khi chủ tài khoản duyệt.

create table public.daily_ai_banner_sets (
  day date primary key,
  status text not null default 'pending' check (status in ('pending', 'generating', 'failed', 'ready')),
  ideas jsonb not null default '[]'::jsonb check (jsonb_typeof(ideas) = 'array'),
  idea_model text,
  image_model text,
  quality_model text,
  prompt_version text not null default 'tms-command-center-v1',
  attempts integer not null default 0 check (attempts between 0 and 3),
  generation_token uuid,
  lease_until timestamptz,
  retry_after timestamptz,
  last_error text check (last_error is null or length(last_error) <= 240),
  started_at timestamptz,
  ready_at timestamptz,
  created_at timestamptz not null default now(),
  check ((status = 'ready') = (ready_at is not null))
);
create index daily_ai_banner_sets_ready_day_idx on public.daily_ai_banner_sets (day desc) where status = 'ready';

create table public.daily_ai_banner_images (
  day date not null references public.daily_ai_banner_sets(day) on delete cascade,
  position smallint not null check (position between 1 and 7),
  storage_path text not null unique check (storage_path ~ '^\d{4}-\d{2}-\d{2}/[1-7]-[a-f0-9]{64}\.jpg$'),
  title text not null check (length(trim(title)) between 1 and 120),
  alt_text text not null check (length(trim(alt_text)) between 1 and 240),
  prompt text not null check (length(trim(prompt)) between 40 and 1800),
  model text not null,
  quality_model text not null,
  quality_score smallint not null check (quality_score between 7 and 10),
  content_sha256 text not null check (content_sha256 ~ '^[a-f0-9]{64}$'),
  width integer not null check (width >= 768),
  height integer not null check (height >= 512),
  byte_length integer not null check (byte_length between 25000 and 8388608),
  generated_at timestamptz not null default now(),
  primary key (day, position),
  unique (day, content_sha256)
);

create table public.daily_ai_banner_runtime (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  function_url text,
  cron_secret text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  updated_at timestamptz not null default now(),
  check (function_url is null or function_url ~ '^https://[^/]+/functions/v1/daily-ai-banner/?$')
);
insert into public.daily_ai_banner_runtime (id, enabled, function_url)
select true, false, regexp_replace(fn_url, '/banner-ai/?$', '/daily-ai-banner')
from public.banner_ai_secret where id = 1
on conflict (id) do nothing;
insert into public.daily_ai_banner_runtime (id, enabled)
values (true, false)
on conflict (id) do nothing;
comment on table public.daily_ai_banner_runtime is
  'Private scheduler settings for global Daily AI Banner. Generation stays disabled until account owner explicitly approves model usage and enables it.';
comment on column public.daily_ai_banner_runtime.cron_secret is 'Private HMAC-like bearer shared by pg_cron and the Edge Function; never returned to authenticated clients.';

alter table public.daily_ai_banner_sets enable row level security;
alter table public.daily_ai_banner_images enable row level security;
alter table public.daily_ai_banner_runtime enable row level security;
revoke all on public.daily_ai_banner_sets, public.daily_ai_banner_images, public.daily_ai_banner_runtime from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.daily_ai_banner_sets, public.daily_ai_banner_images to service_role;
grant select on public.daily_ai_banner_runtime to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('daily-ai-banners', 'daily-ai-banners', false, 8388608, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 8388608, allowed_mime_types = array['image/jpeg'];

-- The bucket contains only prompt-generated, non-tenant artwork. Clients do not receive Storage write permissions.
-- Database rows and scheduler credentials remain service_role-only; users get URLs from the authenticated Edge Function.

create or replace function public.svc_daily_ai_banner_claim(p_day date)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_token uuid := gen_random_uuid(); v_claim uuid;
begin
  if p_day is null or p_day < (now() at time zone 'Asia/Ho_Chi_Minh')::date then
    return null;
  end if;
  insert into public.daily_ai_banner_sets(day, status, attempts, generation_token, lease_until, started_at, last_error)
  values (p_day, 'generating', 1, v_token, now() + interval '20 minutes', now(), null)
  on conflict (day) do update
    set status = 'generating',
        attempts = public.daily_ai_banner_sets.attempts + 1,
        generation_token = excluded.generation_token,
        lease_until = excluded.lease_until,
        started_at = now(),
        last_error = null
  where public.daily_ai_banner_sets.status <> 'ready'
    and public.daily_ai_banner_sets.attempts < 3
    and (public.daily_ai_banner_sets.lease_until is null or public.daily_ai_banner_sets.lease_until <= now())
    and (public.daily_ai_banner_sets.retry_after is null or public.daily_ai_banner_sets.retry_after <= now())
  returning generation_token into v_claim;
  return v_claim;
end;
$$;
revoke all on function public.svc_daily_ai_banner_claim(date) from public, anon, authenticated;
grant execute on function public.svc_daily_ai_banner_claim(date) to service_role;

create or replace function app.svc_daily_ai_banner_tick()
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_cfg record; v_local timestamp without time zone := now() at time zone 'Asia/Ho_Chi_Minh'; v_job bigint;
begin
  select enabled, function_url, cron_secret into v_cfg
  from public.daily_ai_banner_runtime where id = true;
  if not found or not v_cfg.enabled or v_cfg.function_url is null then return; end if;
  -- Pre-build with a large buffer before the noon activation boundary; never invoke the model outside this window.
  if v_local::time < time '02:00' or v_local::time >= time '11:30' then return; end if;
  perform net.http_post(
    url := v_cfg.function_url,
    body := '{"action":"generate"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-daily-banner-cron', v_cfg.cron_secret)
  );
end;
$$;
revoke all on function app.svc_daily_ai_banner_tick() from public, anon, authenticated, service_role;

do $$
declare v_job bigint;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net')
     and to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null then
    select jobid into v_job from cron.job where jobname = 'daily-ai-banner-generate' limit 1;
    if v_job is not null then perform cron.unschedule(v_job); end if;
    perform cron.schedule('daily-ai-banner-generate', '*/30 * * * *', 'select app.svc_daily_ai_banner_tick()');
  else
    raise notice 'Daily AI Banner scheduler is not registered: pg_cron/pg_net is unavailable.';
  end if;
end;
$$;
