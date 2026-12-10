-- Thư viện thiết kế banner đã lưu theo từng nhà xe.
-- Migration được xếp sau các migration đã triển khai trên Supabase.
create table public.banner_designs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default app.current_tenant_id() references public.tenants(id),
  title text not null check (char_length(title) between 1 and 160),
  template text not null,
  palette int not null check (palette >= 0),
  design jsonb not null,
  image_path text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index banner_designs_tenant_created_idx on public.banner_designs(tenant_id, created_at desc);
create trigger banner_designs_touch before update on public.banner_designs
  for each row execute function app.touch_updated_at();
alter table public.banner_designs enable row level security;
revoke all on public.banner_designs from anon, authenticated;
grant select, insert, update, delete on public.banner_designs to authenticated;
grant select, insert, update, delete on public.banner_designs to service_role;
create policy banner_designs_select on public.banner_designs for select to authenticated
  using (tenant_id = app.current_tenant_id());
create policy banner_designs_insert on public.banner_designs for insert to authenticated
  with check (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'));
create policy banner_designs_update on public.banner_designs for update to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'))
  with check (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'));
create policy banner_designs_delete on public.banner_designs for delete to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('settings.edit'));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('banner-designs','banner-designs',false,10485760,array['image/png'])
on conflict(id) do update set public=false,file_size_limit=10485760,allowed_mime_types=array['image/png'];
create policy banner_designs_obj_select on storage.objects for select to authenticated
  using (bucket_id='banner-designs' and (storage.foldername(name))[1]=app.current_tenant_id()::text);
create policy banner_designs_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id='banner-designs' and (storage.foldername(name))[1]=app.current_tenant_id()::text and app.has_permission('settings.edit'));
create policy banner_designs_obj_delete on storage.objects for delete to authenticated
  using (bucket_id='banner-designs' and (storage.foldername(name))[1]=app.current_tenant_id()::text and app.has_permission('settings.edit'));
