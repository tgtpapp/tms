-- Bộ nhớ dùng chung cho banner AI theo ngày Việt Nam.
-- Chỉ lưu metadata/URL ảnh; không lưu binary ảnh. Mỗi ngày tối đa một bản ghi toàn nền tảng.
create table public.ai_daily_banner_cache (
  day date primary key,
  image_url text not null check (image_url like 'https://%'),
  page_url text not null check (page_url like 'https://commons.wikimedia.org/%'),
  image_title text not null,
  artist text not null default 'Wikimedia Commons contributor',
  license text not null default 'See file license',
  created_at timestamptz not null default now()
);

alter table public.ai_daily_banner_cache enable row level security;
revoke all on public.ai_daily_banner_cache from public, anon, authenticated;
grant select, insert, delete on public.ai_daily_banner_cache to service_role;

comment on table public.ai_daily_banner_cache is
  'Platform-wide daily AI inspiration banner metadata; one shared image per Vietnam noon-to-noon cycle; no image binaries.';
