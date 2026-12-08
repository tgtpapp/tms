-- =====================================================================
-- Kho ảnh banner: admin thêm / thay / tắt / xóa mềm ảnh.
-- - Slot 1–14 là 14 ảnh gốc trong repo (web/public/banner): không ghi đè, không xóa.
--   Chỉ có dòng trong banner_kho khi admin tắt/bật lại ảnh gốc (storage_path null).
-- - Ảnh tải lên: slot từ 15 trở lên, lưu bucket riêng tư banner-kho, đường dẫn {tenant_id}/{slot}.webp.
--   "Xóa" ảnh tải lên là xóa mềm (removed = true), file vẫn giữ để lịch sử ngày còn đối chiếu được.
-- - Ghi cần quyền settings.edit.
-- =====================================================================
create table public.banner_kho (
  tenant_id    uuid not null default app.current_tenant_id() references public.tenants (id),
  slot         int not null check (slot >= 1),
  storage_path text,
  is_active    boolean not null default true,
  removed      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  primary key (tenant_id, slot),
  check ((storage_path is null) = (slot <= 14)),
  check (storage_path is not null or removed = false)
);

create trigger banner_kho_touch before update on public.banner_kho
  for each row execute function app.touch_updated_at();

alter table public.banner_kho enable row level security;
revoke all on public.banner_kho from anon, authenticated;
grant select, insert, update on public.banner_kho to authenticated;
grant select, insert, update, delete on public.banner_kho to service_role;

create policy banner_kho_select on public.banner_kho for select to authenticated
  using (tenant_id = app.current_tenant_id());
create policy banner_kho_insert on public.banner_kho for insert to authenticated
  with check (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'));
create policy banner_kho_update on public.banner_kho for update to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'))
  with check (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'));

-- Bucket riêng tư cho ảnh tải lên: chỉ WebP, tối đa 5 MB. Không có quyền sửa/xóa tệp (giữ lịch sử).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('banner-kho', 'banner-kho', false, 5242880, array['image/webp'])
on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/webp'];

create policy banner_kho_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'banner-kho' and (storage.foldername(name))[1] = app.current_tenant_id()::text);
create policy banner_kho_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'banner-kho' and (storage.foldername(name))[1] = app.current_tenant_id()::text
              and app.has_permission('settings.edit'));

-- Trigger kiểm tra danh sách ảnh trong ngày: 3–10 ảnh, số dương, không trùng.
-- (Trước đây giới hạn 1–14; nay ảnh tải lên có slot ≥ 15.)
create or replace function app.banner_daily_check()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if cardinality(new.slots) not between 3 and 10
     or exists (select 1 from unnest(new.slots) as x where x < 1)
     or (select count(distinct x) from unnest(new.slots) as x) <> cardinality(new.slots) then
    raise exception 'Danh sách ảnh banner không hợp lệ (3–10 ảnh, số dương, không trùng)' using errcode = '22023';
  end if;
  return new;
end;
$$;
