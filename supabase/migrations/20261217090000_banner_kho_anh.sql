-- =====================================================================
-- Banner Giới thiệu nhà xe: kho 14 ảnh, chọn 3–10 ảnh mỗi ngày.
-- - banner_settings: số ảnh mỗi ngày của nhà xe (3–10, mặc định 5). Ghi cần settings.edit.
-- - banner_daily: danh sách ảnh (số thứ tự 1–14) đã chọn cho từng ngày, lưu để đối chiếu.
--   Ngày liền trước không được dùng chung bộ ảnh (ưu tiên). Không gọi AI hằng ngày.
-- Ảnh gốc và ảnh WebP nằm trong mã nguồn (web/public/banner), không lưu trong database.
-- =====================================================================
-- Kiểm tra danh sách ảnh: 1–14, không trùng trong ngày (hàm riêng vì CHECK không cho dùng subquery).
create function app.banner_slots_ok(p int[])
returns boolean
language sql immutable set search_path = ''
as $$
  select p <@ array[1,2,3,4,5,6,7,8,9,10,11,12,13,14]::int[]
     and (select count(distinct x) from unnest(p) as x) = cardinality(p);
$$;

create table public.banner_settings (
  tenant_id   uuid primary key default app.current_tenant_id() references public.tenants (id),
  per_day     int not null default 5 check (per_day between 3 and 10),
  updated_at  timestamptz not null default now()
);

create trigger banner_settings_touch before update on public.banner_settings
  for each row execute function app.touch_updated_at();

create table public.banner_daily (
  tenant_id   uuid not null default app.current_tenant_id() references public.tenants (id),
  day         date not null,
  slots       int[] not null check (cardinality(slots) between 3 and 10),
  created_at  timestamptz not null default now(),
  primary key (tenant_id, day),
  check (app.banner_slots_ok(slots))
);

alter table public.banner_settings enable row level security;
alter table public.banner_daily enable row level security;
revoke all on public.banner_settings, public.banner_daily from anon, authenticated;
grant select, insert, update on public.banner_settings to authenticated;
grant select, insert, update on public.banner_daily to authenticated;
grant select, insert, update, delete on public.banner_settings, public.banner_daily to service_role;

create policy banner_settings_select on public.banner_settings for select to authenticated
  using (tenant_id = app.current_tenant_id());
create policy banner_settings_insert on public.banner_settings for insert to authenticated
  with check (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'));
create policy banner_settings_update on public.banner_settings for update to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'))
  with check (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'));

create policy banner_daily_select on public.banner_daily for select to authenticated
  using (tenant_id = app.current_tenant_id());
create policy banner_daily_insert on public.banner_daily for insert to authenticated
  with check (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'));
create policy banner_daily_update on public.banner_daily for update to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'))
  with check (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'));
