-- Banner AI hằng ngày: bộ nhớ dùng chung theo chu kỳ 12:00 trưa → 12:00 trưa giờ Việt Nam.
-- Chỉ lưu metadata + URL ảnh (không lưu binary); ảnh do CDN wikimedia.org phục vụ.
-- Mỗi chu kỳ tối đa một bản ghi toàn nền tảng; trình duyệt không đọc trực tiếp bảng này.
create table public.ai_daily_banner_cache (
  day date primary key,
  image_url text not null
    check (image_url ~* '^https://[a-z0-9.-]+\.wikimedia\.org/'),
  page_url text not null
    check (page_url ~* '^https://commons\.wikimedia\.org/'),
  image_title text not null check (length(trim(image_title)) between 1 and 300),
  artist text not null default 'Wikimedia Commons contributor' check (length(artist) <= 300),
  license text not null default 'See file license' check (length(license) <= 120),
  created_at timestamptz not null default now()
);

alter table public.ai_daily_banner_cache enable row level security;
-- Default privileges của Supabase grant ALL cho service_role khi tạo bảng —
-- phải revoke cả service_role rồi mới cấp lại đúng 3 quyền dưới đây (không có UPDATE).
revoke all on public.ai_daily_banner_cache from public, anon, authenticated, service_role;
grant select, insert, delete on public.ai_daily_banner_cache to service_role;

comment on table public.ai_daily_banner_cache is
  'Banner AI theo ngày: metadata + URL ảnh Wikimedia dùng chung toàn nền tảng, một bản ghi mỗi chu kỳ 12:00 trưa giờ Việt Nam; không lưu ảnh binary; chỉ service_role truy cập.';
