-- =====================================================================
-- Banner AI: mỗi 24 giờ tạo 1 ảnh (nếu bật), giữ 10 ảnh AI gần nhất, có nhật ký và hạn mức tháng.
-- Chỉ viết code, CHƯA áp dụng lên Supabase: chờ duyệt. Nhà cung cấp AI chưa chọn (Edge Function banner-ai đọc AI_IMAGE_PROVIDER).
-- - banner_settings: ai_enabled (bật/tắt), ai_monthly_cap (0–31 ảnh/tháng). Ghi cần settings.edit.
-- - banner_kho.source: 'upload' hoặc 'ai'. Ảnh AI nằm trong kho như ảnh tải lên, admin thay/loại được.
-- - banner_ai_log: nhật ký mỗi lần chạy (ok / skipped / error). Chỉ đọc qua giao diện, ghi bằng service_role.
-- - banner_ai_secret: URL Edge Function và khóa cron, chỉ service_role đọc (giống fanpage_config).
-- =====================================================================
alter table public.banner_settings
  add column ai_enabled boolean not null default false,
  add column ai_monthly_cap int not null default 30 check (ai_monthly_cap between 0 and 31);

alter table public.banner_kho
  add column source text not null default 'upload' check (source in ('upload', 'ai'));

create table public.banner_ai_secret (
  id          int primary key default 1 check (id = 1),
  fn_url      text,
  cron_secret text not null default encode(extensions.gen_random_bytes(24), 'hex')
);
insert into public.banner_ai_secret (id) values (1) on conflict (id) do nothing;
alter table public.banner_ai_secret enable row level security;
revoke all on public.banner_ai_secret from public, anon, authenticated;
grant select, update on public.banner_ai_secret to service_role;

create table public.banner_ai_log (
  id          bigserial primary key,
  tenant_id   uuid not null default app.current_tenant_id() references public.tenants (id),
  created_at  timestamptz not null default now(),
  status      text not null check (status in ('ok', 'skipped', 'error')),
  run_by      text not null check (run_by in ('cron', 'manual')),
  slot        int,
  provider    text,
  reason      text
);
create index banner_ai_log_tenant_idx on public.banner_ai_log (tenant_id, created_at desc);
alter table public.banner_ai_log enable row level security;
revoke all on public.banner_ai_log from public, anon, authenticated;
grant select on public.banner_ai_log to authenticated;
grant select, insert, update, delete on public.banner_ai_log to service_role;
grant usage, select on sequence public.banner_ai_log_id_seq to service_role;
create policy banner_ai_log_select on public.banner_ai_log for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('settings.view'));

-- Bucket ảnh kho: cho phép thêm PNG/JPEG (ảnh AI có thể không phải WebP)
update storage.buckets set allowed_mime_types = array['image/webp', 'image/png', 'image/jpeg'] where id = 'banner-kho';

-- Cron: gọi Edge Function mỗi ngày lúc 03:00 giờ VN (20:00 UTC). Chưa có fn_url thì bỏ qua.
create function app.svc_banner_ai_tick()
returns void
language plpgsql security definer set search_path = ''
as $$
declare c record;
begin
  select fn_url, cron_secret into c from public.banner_ai_secret where id = 1;
  if c.fn_url is null then return; end if;
  perform net.http_post(url := c.fn_url,
    body := jsonb_build_object('action', 'cron', 'secret', c.cron_secret),
    headers := jsonb_build_object('Content-Type', 'application/json'));
end $$;
revoke execute on function app.svc_banner_ai_tick() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('banner-ai-24h', '0 20 * * *', 'select app.svc_banner_ai_tick()');
  else
    raise notice 'Máy chủ không có pg_cron: không tạo được ảnh AI tự động';
  end if;
exception when others then
  raise notice 'Không đặt được lịch banner AI: %', sqlerrm;
end $$;
