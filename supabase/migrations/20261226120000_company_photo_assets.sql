-- Creative Studio: thư viện ảnh riêng theo nhà xe; ảnh gốc bất biến, ảnh xử lý lưu thành tệp mới.
-- Mỗi tệp tối đa 12 MiB; giao diện giới hạn tối đa 10 tệp mỗi lượt.
create table public.company_photo_assets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default app.current_tenant_id() references public.tenants(id),
  category text not null check (category in ('xe', 'van_phong', 'ben_bai', 'noi_that', 'tien_ich', 'nhan_dien')),
  original_path text not null,
  original_mime text not null check (original_mime in ('image/jpeg', 'image/png', 'image/webp')),
  original_size bigint not null check (original_size between 1 and 12582912),
  original_name text not null check (length(trim(original_name)) between 1 and 180),
  processed_path text,
  processing_status text not null default 'original'
    check (processing_status in ('original', 'queued', 'ready', 'failed')),
  processing_provider text check (processing_provider is null or length(processing_provider) <= 100),
  processing_note text check (processing_note is null or length(processing_note) <= 500),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, original_path),
  check (split_part(original_path, '/', 1) = tenant_id::text),
  check (processed_path is null or split_part(processed_path, '/', 1) = tenant_id::text),
  check (processed_path is null or processed_path <> original_path),
  check ((processing_status = 'ready') = (processed_path is not null))
);

create index company_photo_assets_tenant_created_idx
  on public.company_photo_assets (tenant_id, created_at desc);

create trigger company_photo_assets_touch before update on public.company_photo_assets
  for each row execute function app.touch_updated_at();

-- Không cho phép thay tenant, đường dẫn hoặc metadata của ảnh gốc sau khi tạo.
create function app.company_photo_original_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.tenant_id is distinct from old.tenant_id
     or new.original_path is distinct from old.original_path
     or new.original_mime is distinct from old.original_mime
     or new.original_size is distinct from old.original_size
     or new.original_name is distinct from old.original_name
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'Thông tin ảnh gốc không được thay đổi' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function app.company_photo_original_immutable() from public, anon, authenticated;
create trigger company_photo_original_immutable
  before update on public.company_photo_assets
  for each row execute function app.company_photo_original_immutable();

alter table public.company_photo_assets enable row level security;
revoke all on public.company_photo_assets from public, anon, authenticated;
grant select, insert, update on public.company_photo_assets to authenticated;
grant select, insert, update, delete on public.company_photo_assets to service_role;

create policy company_photo_assets_select on public.company_photo_assets
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('settings.view'));
create policy company_photo_assets_insert on public.company_photo_assets
  for insert to authenticated
  with check (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit')
              and created_by = auth.uid());
create policy company_photo_assets_update on public.company_photo_assets
  for update to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'))
  with check (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'));

-- Bucket riêng tư. Chỉ upload mới; không cho client ghi đè hoặc xóa ảnh gốc.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('company-photos', 'company-photos', false, 12582912,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = 12582912,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

create policy company_photos_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'company-photos'
         and (storage.foldername(name))[1] = app.current_tenant_id()::text
         and app.has_permission('settings.view'));
create policy company_photos_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'company-photos'
              and (storage.foldername(name))[1] = app.current_tenant_id()::text
              and app.has_permission('settings.edit'));
