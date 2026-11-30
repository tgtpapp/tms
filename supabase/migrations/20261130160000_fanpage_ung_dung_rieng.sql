-- =====================================================================
-- Fanpage: mỗi nhà xe có thể dùng ứng dụng Meta riêng (App ID + App Secret của chính họ).
-- - Không nhập thì dùng ứng dụng của nền tảng (biến môi trường FANPAGE_APP_ID / FANPAGE_APP_SECRET).
-- - App Secret và verify token chỉ service_role đọc được; trình duyệt chỉ ghi qua Edge Function
--   (sau khi kiểm tra quyền settings.edit) và không bao giờ nhận lại App Secret.
-- - fanpage_connections.app_id / fanpage_oauth_states.app_id: Fanpage được kết nối bằng ứng dụng nào.
--   NULL nghĩa là ứng dụng của nền tảng (các kết nối tạo trước migration này).
-- =====================================================================

create table public.fanpage_apps (
  tenant_id     uuid primary key references public.tenants (id),
  app_id        text not null check (app_id ~ '^[0-9]{5,25}$'),
  app_secret    text not null check (app_secret ~ '^[A-Za-z0-9]{16,100}$'),
  -- Mã xác minh webhook: duy nhất trên toàn hệ thống để Meta gọi đúng (không lọc theo nhà xe khi xác minh)
  verify_token  text not null unique check (length(verify_token) between 16 and 200),
  updated_at    timestamptz not null default now(),
  updated_by    uuid
);
alter table public.fanpage_apps enable row level security;
revoke all on public.fanpage_apps from public, anon, authenticated;
grant select, insert, update, delete on public.fanpage_apps to service_role;

alter table public.fanpage_connections
  add column app_id text check (app_id is null or app_id ~ '^[0-9]{5,25}$');
alter table public.fanpage_oauth_states
  add column app_id text check (app_id is null or app_id ~ '^[0-9]{5,25}$');
