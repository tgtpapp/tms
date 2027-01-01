-- Chỉ dùng cho Supabase LOCAL trong CI và máy phát triển.
--
-- Vì sao cần: migration bảo mật yêu cầu allowlist tường minh trước khi cấp quyền
-- Super Admin đầu tiên. Fixture của pgTAP/E2E tạo Auth user đầu tiên rồi bootstrap
-- ngay, nên cần trigger tạm thời chỉ tồn tại trong database kiểm thử.
--
-- TUYỆT ĐỐI không chạy tệp này trên dự án thật: nó nới allowlist tự động.
-- `cli.mjs reset` và ci.yml chỉ áp dụng sau khi guard xác nhận database cục bộ.
create or replace function public.ci_allow_first_platform_bootstrap_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from public.platform_admins)
     and not exists (select 1 from public.platform_bootstrap_allowlist) then
    insert into public.platform_bootstrap_allowlist(user_id)
    values (new.id) on conflict do nothing;
  end if;
  return new;
end;
$function$;

drop trigger if exists ci_allow_first_platform_bootstrap_user on auth.users;
create trigger ci_allow_first_platform_bootstrap_user
  after insert on auth.users
  for each row execute function public.ci_allow_first_platform_bootstrap_user();


-- Legacy pgTAP fixtures treat the first bootstrapped platform account as the test owner.
-- Grant its catalog permissions only inside local CI; later secondary accounts receive
-- no implicit permissions and must be granted explicitly by the SA08 tests.
create or replace function public.ci_grant_first_test_platform_admin_permissions()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if (select count(*) from public.platform_admins) = 1 then
    insert into public.platform_admin_permissions(user_id, permission_code, granted_by)
    select new.user_id, catalog.permission_code, new.user_id
    from public.platform_admin_permission_catalog catalog
    on conflict (user_id, permission_code) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function public.ci_grant_first_test_platform_admin_permissions() from public, anon, authenticated;
drop trigger if exists ci_grant_first_test_platform_admin_permissions on public.platform_admins;
create trigger ci_grant_first_test_platform_admin_permissions
after insert on public.platform_admins
for each row execute function public.ci_grant_first_test_platform_admin_permissions();
