-- Sửa kiểu trả về của RPC danh sách Super Admin.
-- auth.users.email là varchar(255); hàm công bố email là text nên phải ép kiểu tường minh.
-- Giữ nguyên quyền gọi và ranh giới platform-only hiện có.
create or replace function public.platform_admins_list()
returns table (
  user_id uuid,
  email text,
  created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;

  return query
  select pa.user_id, au.email::text, pa.created_at
  from public.platform_admins pa
  join auth.users au on au.id = pa.user_id
  order by pa.created_at desc;
end;
$$;

revoke execute on function public.platform_admins_list() from public, anon, authenticated;
grant execute on function public.platform_admins_list() to authenticated;
