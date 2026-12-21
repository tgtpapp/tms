-- Khóa quyền khởi tạo Super Admin: chỉ tài khoản được cấp phép trước mới được claim.
-- Tài khoản được cấp phép phải được tạo trong Supabase Auth và thêm vào bảng
-- này bởi người vận hành có quyền database (SQL Editor/service_role).
create table if not exists public.platform_bootstrap_allowlist (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.platform_bootstrap_allowlist enable row level security;
revoke all on public.platform_bootstrap_allowlist from public, anon, authenticated;
grant select, insert, delete on public.platform_bootstrap_allowlist to service_role;

create or replace function public.bootstrap_platform_admin()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Chưa đăng nhập' using errcode = '28000';
  end if;

  lock table public.platform_admins in exclusive mode;

  if exists (select 1 from public.platform_admins) then
    raise exception 'Hệ thống đã được khởi tạo' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.platform_bootstrap_allowlist
    where user_id = v_user_id
  ) then
    raise exception 'Tài khoản chưa được cấp quyền khởi tạo Super Admin' using errcode = '42501';
  end if;

  insert into public.platform_admins (user_id) values (v_user_id);
  delete from public.platform_bootstrap_allowlist where user_id = v_user_id;
end;
$$;

revoke execute on function public.bootstrap_platform_admin() from public, anon;
grant execute on function public.bootstrap_platform_admin() to authenticated;

comment on table public.platform_bootstrap_allowlist is
  'Danh sách một lần các Auth user được phép khởi tạo Super Admin; chỉ vận hành nền tảng cấp qua SQL Editor/service_role.';
