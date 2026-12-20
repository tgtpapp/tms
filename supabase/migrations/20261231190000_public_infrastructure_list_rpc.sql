-- Cầu nối RPC cho màn hình Super Admin → Hạ tầng.
-- Hàm gốc nằm ở schema `app` (không được PostgREST phơi ra), nên trình duyệt gọi
-- `rpc('infrastructure_list')` luôn thất bại. Tạo wrapper `public.infrastructure_list()`
-- giữ nguyên chữ ký cột và vẫn kiểm quyền Super Admin ở cả hai lớp (definer + hàm gốc),
-- KHÔNG nới quyền đọc bảng `app.*` cho client.
create or replace function public.infrastructure_list()
returns table (
  id uuid, category_id uuid, category_code text, category_name text,
  provider_id uuid, provider_name text, provider_display_name text, adapter_type text,
  component_id uuid, component_name text, component_type text, status text,
  endpoint text, last_checked timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được xem hạ tầng nền tảng' using errcode = '42501';
  end if;
  return query select * from app.infrastructure_list();
end;
$$;

revoke all on function public.infrastructure_list() from public, anon;
grant execute on function public.infrastructure_list() to authenticated;

comment on function public.infrastructure_list() is
  'Wrapper PostgREST cho app.infrastructure_list(): chỉ Super Admin, không cấp quyền đọc bảng app.* cho client.';
