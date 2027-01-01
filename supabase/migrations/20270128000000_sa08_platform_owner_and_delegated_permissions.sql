-- SA08: primary-owner anchored Super Admin lifecycle and delegated module permissions.
-- This migration only changes the branch. It is not applied to SV2 or Production by this PR.
begin;

create table if not exists public.platform_owner (
  singleton boolean primary key default true check (singleton),
  owner_email text not null unique check (owner_email = lower(trim(owner_email))),
  user_id uuid unique references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
alter table public.platform_owner enable row level security;
revoke all on public.platform_owner from public, anon, authenticated;

do $$
declare
  v_owner_id uuid;
  v_owner_count integer;
  v_existing_email text;
  v_existing_id uuid;
begin
  select count(*)::integer, (array_agg(u.id))[1] into v_owner_count, v_owner_id
  from auth.users u
  where lower(u.email) = 'tgtp.app@gmail.com';

  if v_owner_count > 1 then
    raise exception 'SA08 found multiple Auth identities matching the primary owner email';
  end if;

  -- Ensure the immutable owner is represented in the legacy platform membership table.
  if v_owner_id is not null then
    insert into public.platform_admins(user_id) values (v_owner_id)
    on conflict (user_id) do nothing;
  end if;

  select owner_email, user_id into v_existing_email, v_existing_id
  from public.platform_owner where singleton = true;
  if v_existing_email is not null and v_existing_email <> 'tgtp.app@gmail.com' then
    raise exception 'SA08 primary owner anchor conflicts with the configured owner email';
  end if;
  if v_existing_id is not null and v_owner_id is not null and v_existing_id <> v_owner_id then
    raise exception 'SA08 primary owner identity conflicts with the existing owner record';
  end if;

  insert into public.platform_owner(singleton, owner_email, user_id)
  values (true, 'tgtp.app@gmail.com', v_owner_id)
  on conflict (singleton) do update
    set user_id = coalesce(public.platform_owner.user_id, excluded.user_id);
end;
$$;

create or replace function app.is_platform_owner()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.platform_owner po
    join auth.users au on au.id = auth.uid()
    where po.singleton = true
      and (au.id = po.user_id or (po.user_id is null and lower(au.email) = po.owner_email))
  )
$$;

create or replace function public.platform_admin_is_owner()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_platform_owner()
$$;

create table if not exists public.platform_admin_permission_catalog (
  permission_code text primary key,
  module_code text not null check (module_code ~ '^SA(0[1-9]|1[01])
  capability text not null check (capability in ('view', 'manage')),
  display_name text not null,
  unique (module_code, capability)
);
insert into public.platform_admin_permission_catalog(permission_code,module_code,capability,display_name)
select 'SA' || lpad(n::text,2,'0') || '.' || capability,
       'SA' || lpad(n::text,2,'0'),
       capability,
       'SA' || lpad(n::text,2,'0') || ' · ' || case capability when 'view' then 'Xem' else 'Quản lý' end
from generate_series(1,11) n
cross join (values ('view'),('manage')) caps(capability)
on conflict (permission_code) do update
set display_name = excluded.display_name;
alter table public.platform_admin_permission_catalog enable row level security;

create table if not exists public.platform_admin_permissions (
  user_id uuid not null references public.platform_admins(user_id) on delete cascade,
  permission_code text not null references public.platform_admin_permission_catalog(permission_code) on delete cascade,
  granted_by uuid not null references auth.users(id) on delete restrict,
  granted_at timestamptz not null default now(),
  primary key (user_id, permission_code)
);
alter table public.platform_admin_permissions enable row level security;
revoke all on public.platform_admin_permissions from public, anon, authenticated;
revoke all on public.platform_admin_permission_catalog from public, anon, authenticated;

create table if not exists public.platform_admin_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(trim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  user_id uuid references auth.users(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','sent','failed','approved','expired')),
  invited_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  approved_at timestamptz
);
alter table public.platform_admin_invites enable row level security;
revoke all on public.platform_admin_invites from public, anon, authenticated;

-- Temporary lock is separate from revocation: membership and permissions remain,
-- but every platform authorization check fails closed until the owner unlocks it.
create table if not exists public.platform_admin_account_locks (
  user_id uuid primary key references public.platform_admins(user_id) on delete cascade,
  locked_by uuid not null references auth.users(id) on delete restrict,
  locked_at timestamptz not null default now(),
  lock_reason text not null check (length(trim(lock_reason)) between 1 and 500),
  unlocked_by uuid references auth.users(id) on delete restrict,
  unlocked_at timestamptz,
  unlock_reason text,
  check ((unlocked_at is null and unlocked_by is null and unlock_reason is null)
      or (unlocked_at is not null and unlocked_by is not null and length(trim(coalesce(unlock_reason,''))) between 1 and 500))
);
alter table public.platform_admin_account_locks enable row level security;
revoke all on public.platform_admin_account_locks from public, anon, authenticated;

create or replace function app.is_platform_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_platform_owner()
    or exists (
      select 1 from public.platform_admins pa
      where pa.user_id = auth.uid()
        and not exists (
          select 1 from public.platform_admin_account_locks l
          where l.user_id = pa.user_id and l.unlocked_at is null
        )
    )
$$;

create or replace function app.has_platform_admin_permission(p_permission_code text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_platform_owner()
    or (app.is_platform_admin() and exists (
      select 1 from public.platform_admin_permissions pap
      where pap.user_id = auth.uid()
        and (
          pap.permission_code = p_permission_code
          or (p_permission_code like '%.view'
              and pap.permission_code = replace(p_permission_code, '.view', '.manage'))
        )
    ))
$$;

create or replace function app.has_any_platform_admin_permission()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_platform_owner()
    or (app.is_platform_admin() and exists (
      select 1 from public.platform_admin_permissions pap
      where pap.user_id = auth.uid()
    ))
$$;

revoke all on function app.is_platform_owner() from public, anon;
revoke all on function app.is_platform_admin() from public, anon;
revoke all on function app.has_platform_admin_permission(text) from public, anon;
revoke all on function app.has_any_platform_admin_permission() from public, anon;
grant execute on function app.is_platform_owner() to authenticated, service_role;
grant execute on function app.is_platform_admin() to authenticated, service_role;
grant execute on function app.has_platform_admin_permission(text) to authenticated, service_role;
grant execute on function app.has_any_platform_admin_permission() to authenticated, service_role;
revoke all on function public.platform_admin_is_owner() from public, anon;
grant execute on function public.platform_admin_is_owner() to authenticated, service_role;

create or replace function app.protect_platform_owner_membership()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  select coalesce(po.user_id, (select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))
    into v_owner_id
  from public.platform_owner po where po.singleton = true;
  if tg_op = 'DELETE' and old.user_id = v_owner_id then
    raise exception 'Không thể thu hồi hoặc xóa tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.user_id = v_owner_id and new.user_id <> old.user_id then
    raise exception 'Không thể thay đổi tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function app.protect_platform_owner_membership() from public, anon, authenticated;
drop trigger if exists platform_admins_protect_owner_delete on public.platform_admins;
drop trigger if exists platform_admins_protect_owner_update on public.platform_admins;
create trigger platform_admins_protect_owner_delete
before delete on public.platform_admins
for each row execute function app.protect_platform_owner_membership();
create trigger platform_admins_protect_owner_update
before update of user_id on public.platform_admins
for each row execute function app.protect_platform_owner_membership();

-- Owner-only list and account lifecycle operations.
create or replace function public.platform_admin_accounts_list()
returns table(user_id uuid, email text, created_at timestamptz, permission_codes text[],
              is_owner boolean, is_locked boolean, locked_at timestamptz, lock_reason text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được quản lý tài khoản Super Admin' using errcode = '42501';
  end if;
  return query
  select pa.user_id, au.email::text, pa.created_at,
         coalesce(array_agg(pap.permission_code order by pap.permission_code)
           filter (where pap.permission_code is not null), '{}'::text[]),
         app.is_platform_owner() and pa.user_id = auth.uid(),
         (l.user_id is not null), l.locked_at, l.lock_reason
  from public.platform_admins pa
  join auth.users au on au.id = pa.user_id
  left join public.platform_admin_permissions pap on pap.user_id = pa.user_id
  left join public.platform_admin_account_locks l on l.user_id = pa.user_id and l.unlocked_at is null
  group by pa.user_id, au.email, pa.created_at, l.user_id, l.locked_at, l.lock_reason
  order by pa.created_at;
end;
$$;

create or replace function app.protect_platform_owner_account_lock()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  select coalesce(po.user_id, (select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))
    into v_owner_id
  from public.platform_owner po where po.singleton = true;
  if new.user_id = v_owner_id then
    raise exception 'Không thể khóa tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function app.protect_platform_owner_account_lock() from public, anon, authenticated;
drop trigger if exists platform_admin_account_locks_protect_owner on public.platform_admin_account_locks;
create trigger platform_admin_account_locks_protect_owner
before insert or update on public.platform_admin_account_locks
for each row execute function app.protect_platform_owner_account_lock();

-- Permanent revocation is not a temporary lock. Keep the legacy RPC name for
-- compatibility, but make its semantics and audit action explicit and owner-only.
create or replace function public.platform_lock_admin(p_target_user_id uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := trim(coalesce(p_reason, ''));
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được thu hồi quyền Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or p_target_user_id = auth.uid()
     or exists (
       select 1 from public.platform_owner po
       where p_target_user_id = coalesce(po.user_id,
         (select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))
     ) then
    raise exception 'Không thể thu hồi tài khoản này' using errcode = '42501';
  end if;
  if not exists (select 1 from public.platform_admins where user_id = p_target_user_id) then
    raise exception 'Tài khoản không phải Super Admin' using errcode = 'P0002';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do thu hồi phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;

  delete from public.platform_admins where user_id = p_target_user_id;

  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'revoke','platform_admins',p_target_user_id::text,
    jsonb_build_object('action','revoke','reason',v_reason));
end;
$$;

revoke execute on function public.platform_lock_admin(uuid,text) from public, anon;
grant execute on function public.platform_lock_admin(uuid,text) to authenticated, service_role;

create or replace function public.platform_admin_account_lock(p_target_user_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_locked_id uuid;
  v_reason text := trim(coalesce(p_reason,''));
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được khóa tài khoản Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or exists (select 1 from public.platform_owner po
                where p_target_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1)))
     or not exists(select 1 from public.platform_admins where user_id=p_target_user_id) then
    raise exception 'Không thể khóa tài khoản này' using errcode = '42501';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do khóa phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;
  insert into public.platform_admin_account_locks(user_id,locked_by,locked_at,lock_reason,unlocked_by,unlocked_at,unlock_reason)
  values(p_target_user_id,auth.uid(),now(),v_reason,null,null,null)
  on conflict(user_id) do update
    set locked_by=excluded.locked_by, locked_at=excluded.locked_at,
        lock_reason=excluded.lock_reason, unlocked_by=null, unlocked_at=null, unlock_reason=null
    where public.platform_admin_account_locks.unlocked_at is not null
  returning user_id into v_locked_id;
  if v_locked_id is null then
    raise exception 'Tài khoản đã bị khóa' using errcode = '23505';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'lock','platform_admins',p_target_user_id::text,
    jsonb_build_object('reason',v_reason));
end;
$$;

create or replace function public.platform_admin_account_unlock(p_target_user_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := trim(coalesce(p_reason,''));
  v_unlocked_id uuid;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được mở khóa tài khoản Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or exists (select 1 from public.platform_owner po
                where p_target_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))) then
    raise exception 'Không thể mở khóa tài khoản này' using errcode = '42501';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do mở khóa phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;
  update public.platform_admin_account_locks
    set unlocked_by=auth.uid(), unlocked_at=now(), unlock_reason=v_reason
  where user_id=p_target_user_id and unlocked_at is null
  returning user_id into v_unlocked_id;
  if v_unlocked_id is null then
    raise exception 'Tài khoản chưa bị khóa hoặc không tồn tại' using errcode = 'P0002';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'unlock','platform_admins',p_target_user_id::text,
    jsonb_build_object('reason',v_reason));
end;
$$;

-- Revocation is distinct from temporary lock: remove membership and audit it explicitly.
create or replace function public.platform_admin_account_revoke(p_target_user_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := trim(coalesce(p_reason,''));
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được thu hồi tài khoản Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or exists (select 1 from public.platform_owner po
                where p_target_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))) then
    raise exception 'Không thể thu hồi tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do thu hồi phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;
  delete from public.platform_admins where user_id=p_target_user_id;
  if not found then
    raise exception 'Tài khoản Super Admin không tồn tại' using errcode = 'P0002';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'revoke','platform_admins',p_target_user_id::text,
    jsonb_build_object('reason',v_reason));
end;
$$;

create or replace function public.platform_admin_permission_catalog_list()
returns table(permission_code text, module_code text, capability text, display_name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được xem danh mục phân quyền nền tảng' using errcode = '42501';
  end if;
  return query select c.permission_code,c.module_code,c.capability,c.display_name
  from public.platform_admin_permission_catalog c
  where c.module_code <> 'SA08'
  order by c.module_code, case c.capability when 'view' then 1 else 2 end;
end;
$$;

create or replace function public.platform_admin_my_permissions()
returns table(permission_code text)
language sql stable security definer set search_path = ''
as $$
  select c.permission_code
  from public.platform_admin_permission_catalog c
  where app.is_platform_owner()
     or (app.is_platform_admin() and exists (
       select 1 from public.platform_admin_permissions pap
       where pap.user_id = auth.uid()
         and (
           pap.permission_code = c.permission_code
           or (c.capability='view' and pap.permission_code = c.module_code || '.manage')
         )
     ))
  order by c.permission_code
$$;

create or replace function public.platform_admin_invite_create(p_email text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email,'')));
  v_id uuid;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được mời tài khoản Super Admin' using errcode = '42501';
  end if;
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or v_email = 'tgtp.app@gmail.com' then
    raise exception 'Email mời không hợp lệ' using errcode = '22023';
  end if;
  if exists (select 1 from public.platform_admins pa join auth.users au on au.id=pa.user_id where lower(au.email)=v_email) then
    raise exception 'Email này đã có quyền Super Admin' using errcode = '23505';
  end if;
  insert into public.platform_admin_invites(email, invited_by, status, user_id, approved_by, approved_at, expires_at)
  values (v_email, auth.uid(), 'pending', null, null, null, now() + interval '7 days')
  on conflict (email) do update
    set invited_by=excluded.invited_by, status='pending', user_id=null,
        approved_by=null, approved_at=null, created_at=now(), expires_at=now()+interval '7 days'
    where public.platform_admin_invites.status in ('failed','expired','approved') or public.platform_admin_invites.expires_at <= now()
  returning id into v_id;
  if v_id is null then
    raise exception 'Email này đã có lời mời đang chờ hoặc đã được phê duyệt' using errcode = '23505';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'create','platform_admin_invites',v_id::text,
    jsonb_build_object('email',v_email,'status','pending'));
  return v_id;
end;
$$;

create or replace function public.platform_admin_invite_attach(p_invite_id uuid,p_user_id uuid,p_status text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text;
  v_auth_email text;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được cập nhật lời mời' using errcode = '42501';
  end if;
  if p_status not in ('sent','failed') then
    raise exception 'Trạng thái lời mời không hợp lệ' using errcode = '22023';
  end if;
  select email into v_email from public.platform_admin_invites
  where id=p_invite_id and status='pending' for update;
  if v_email is null then raise exception 'Không tìm thấy lời mời đang chờ' using errcode = 'P0002'; end if;
  if p_status='sent' then
    select lower(email) into v_auth_email from auth.users where id=p_user_id;
    if v_auth_email is null or v_auth_email <> v_email then
      raise exception 'Tài khoản Auth không khớp email lời mời' using errcode = '42501';
    end if;
  end if;
  update public.platform_admin_invites
    set user_id=case when p_status='sent' then p_user_id else null end,
        status=p_status
  where id=p_invite_id;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'update','platform_admin_invites',p_invite_id::text,
    jsonb_build_object('email',v_email,'status',p_status));
end;
$$;

create or replace function public.platform_admin_invites_list()
returns table(id uuid,email text,user_id uuid,status text,created_at timestamptz,expires_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được xem lời mời tài khoản' using errcode = '42501';
  end if;
  return query
  select i.id,i.email,i.user_id,i.status,i.created_at,i.expires_at
  from public.platform_admin_invites i
  where i.status <> 'approved'
  order by i.created_at desc;
end;
$$;

create or replace function public.platform_admin_invite_status_for_me()
returns text
language sql stable security definer set search_path = ''
as $$
  select case when i.expires_at <= now() then 'expired' else i.status end
  from public.platform_admin_invites i
  where i.user_id = auth.uid() and i.status in ('sent','approved')
  order by i.created_at desc
  limit 1
$$;

create or replace function public.platform_admin_approve_invite(p_invite_id uuid,p_permission_codes text[] default '{}')
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_invite public.platform_admin_invites%rowtype;
  v_auth_email text;
  v_confirmed_at timestamptz;
  v_code text;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được phê duyệt tài khoản Super Admin' using errcode = '42501';
  end if;
  select * into v_invite from public.platform_admin_invites
  where id=p_invite_id and status='sent' and expires_at > now()
  for update;
  if not found or v_invite.user_id is null then
    raise exception 'Lời mời không tồn tại, hết hạn hoặc chưa gửi thành công' using errcode = 'P0002';
  end if;
  select lower(email),email_confirmed_at into v_auth_email,v_confirmed_at
  from auth.users where id=v_invite.user_id;
  if v_auth_email is null or v_auth_email <> v_invite.email or v_confirmed_at is null then
    raise exception 'Email phải được xác minh trước khi Chủ đầu tư phê duyệt' using errcode = '42501';
  end if;
  if exists(select 1 from public.platform_admins where user_id=v_invite.user_id) then
    raise exception 'Tài khoản đã có quyền Super Admin' using errcode = '23505';
  end if;
  if coalesce(array_length(p_permission_codes,1),0) = 0 then
    raise exception 'Phải cấp ít nhất một quyền phân hệ trước khi phê duyệt tài khoản' using errcode = '22023';
  end if;
  if coalesce(array_length(p_permission_codes,1),0) > 20
     or exists(select 1 from unnest(coalesce(p_permission_codes,'{}'::text[])) x
               where not exists(select 1 from public.platform_admin_permission_catalog c where c.permission_code=x and c.module_code <> 'SA08')) then
    raise exception 'Danh sách quyền có mã không hợp lệ' using errcode = '22023';
  end if;
  insert into public.platform_admins(user_id) values(v_invite.user_id);
  insert into public.platform_admin_permissions(user_id,permission_code,granted_by)
  select v_invite.user_id,x,auth.uid()
  from (select distinct unnest(coalesce(p_permission_codes,'{}'::text[])) x) q;
  update public.platform_admin_invites
    set status='approved',approved_by=auth.uid(),approved_at=now()
  where id=p_invite_id;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'approve','platform_admins',v_invite.user_id::text,
    jsonb_build_object('email',v_invite.email,'permissions',coalesce(p_permission_codes,'{}'::text[])));
  return v_invite.user_id;
end;
$$;

create or replace function public.platform_admin_permissions_set(p_user_id uuid,p_permission_codes text[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được cấp hoặc sửa quyền Super Admin' using errcode = '42501';
  end if;
  if p_user_id is null
     or exists(select 1 from public.platform_owner po
               where p_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1)))
     or not exists(select 1 from public.platform_admins where user_id=p_user_id) then
    raise exception 'Không thể cấp quyền cho tài khoản này' using errcode = '42501';
  end if;
  if coalesce(array_length(p_permission_codes,1),0) > 20
     or exists(select 1 from unnest(coalesce(p_permission_codes,'{}'::text[])) x
               where not exists(select 1 from public.platform_admin_permission_catalog c where c.permission_code=x and c.module_code <> 'SA08')) then
    raise exception 'Danh sách quyền có mã không hợp lệ' using errcode = '22023';
  end if;
  delete from public.platform_admin_permissions where user_id=p_user_id;
  insert into public.platform_admin_permissions(user_id,permission_code,granted_by)
  select p_user_id,x,auth.uid()
  from (select distinct unnest(coalesce(p_permission_codes,'{}'::text[])) x) q;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'update','platform_admin_permissions',p_user_id::text,
    jsonb_build_object('permissions',coalesce(p_permission_codes,'{}'::text[])));
end;
$$;

create or replace function public.platform_admin_permissions_list(p_user_id uuid)
returns table(permission_code text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được xem phân quyền tài khoản Super Admin' using errcode = '42501';
  end if;
  return query select pap.permission_code from public.platform_admin_permissions pap
  where pap.user_id=p_user_id order by pap.permission_code;
end;
$$;

-- Apply the same delegated permissions to direct RLS reads/writes, not only RPC guards.
drop policy if exists tenants_select on public.tenants;
create policy tenants_select on public.tenants for select to authenticated
  using (id = app.current_tenant_id() or app.has_platform_admin_permission('SA02.view'));

drop policy if exists infra_categories_select on app.infrastructure_categories;
create policy infra_categories_select on app.infrastructure_categories for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));
drop policy if exists infra_components_select on app.infrastructure_components;
create policy infra_components_select on app.infrastructure_components for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));
drop policy if exists infra_health_select on app.infrastructure_health_checks;
create policy infra_health_select on app.infrastructure_health_checks for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));
drop policy if exists infra_providers_select on app.infrastructure_providers;
create policy infra_providers_select on app.infrastructure_providers for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));

drop policy if exists migration_job_assets_select on app.migration_job_assets;
create policy migration_job_assets_select on app.migration_job_assets for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));
drop policy if exists migration_job_tenants_select on app.migration_job_tenants;
create policy migration_job_tenants_select on app.migration_job_tenants for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));
drop policy if exists migration_jobs_select on app.migration_jobs;
create policy migration_jobs_select on app.migration_jobs for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));
drop policy if exists migration_steps_select on app.migration_steps;
create policy migration_steps_select on app.migration_steps for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));

drop policy if exists provider_credentials_platform_select on app.provider_credentials;
create policy provider_credentials_platform_select on app.provider_credentials for select to authenticated
  using (tenant_id is null and app.has_platform_admin_permission('SA05.view'));
drop policy if exists provider_credentials_platform_insert on app.provider_credentials;
create policy provider_credentials_platform_insert on app.provider_credentials for insert to authenticated
  with check (tenant_id is null and app.has_platform_admin_permission('SA05.manage'));
drop policy if exists provider_credentials_platform_update on app.provider_credentials;
create policy provider_credentials_platform_update on app.provider_credentials for update to authenticated
  using (tenant_id is null and app.has_platform_admin_permission('SA05.manage'))
  with check (tenant_id is null and app.has_platform_admin_permission('SA05.manage'));
drop policy if exists provider_credentials_platform_delete on app.provider_credentials;
create policy provider_credentials_platform_delete on app.provider_credentials for delete to authenticated
  using (tenant_id is null and app.has_platform_admin_permission('SA05.manage'));

-- Route every existing platform RPC guard through an explicit module permission.
-- The owner always bypasses delegated permissions. Account-management functions
-- remain owner-only; no secondary account can list, lock, or administer peers.
do $$
declare
  r record;
  v_guard text;
  v_definition text;
  v_changed integer := 0;
begin
  for r in
    select n.nspname,p.proname,p.oid,pg_get_functiondef(p.oid) as definition
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','app') and p.prokind='f'
      and pg_get_functiondef(p.oid) like '%app.is_platform_admin()%'
      and not (n.nspname='app' and p.proname in ('is_platform_admin','has_platform_admin_permission','has_any_platform_admin_permission'))
      and not (n.nspname='public' and p.proname in ('my_account_context','platform_admin_my_permissions'))
  loop
    v_guard := case
      when r.proname in ('platform_admins_list','platform_lock_admin') then 'app.is_platform_owner()'
      when r.proname in ('platform_health_stats') then 'app.has_platform_admin_permission(''SA01.view'')'
      when r.proname in ('infrastructure_list','platform_infrastructure_list','platform_infrastructure_component_get',
                         'platform_storage_stats','platform_provider_secret_status',
                         'platform_self_heal_runs_list','platform_self_heal_settings_get') then 'app.has_platform_admin_permission(''SA05.view'')'
      when r.proname in ('migration_list_jobs','platform_migration_get_assets','platform_migration_get_steps',
                         'platform_migration_get_tenants','platform_migration_list_jobs') then 'app.has_platform_admin_permission(''SA07.view'')'
      when r.proname in ('platform_ai_model_registry_list','platform_tenant_gemini_models') then 'app.has_platform_admin_permission(''SA04.view'')'
      when r.proname in ('platform_audit_logs_list') then 'app.has_platform_admin_permission(''SA06.view'')'
      when r.proname in ('platform_write_audit') then 'app.has_any_platform_admin_permission()'
      when r.proname in ('platform_admins_list') then 'app.is_platform_owner()'
      when r.proname in ('platform_tenants','platform_tenants_admin_list') then 'app.has_platform_admin_permission(''SA02.view'')'
      when r.proname in ('platform_create_tenant','create_tenant') then 'app.has_platform_admin_permission(''SA02.manage'')'
      when r.proname in ('set_tenant_status','platform_tenant_subscription_set') then 'app.has_platform_admin_permission(''SA02.manage'')'
      when r.proname in ('platform_ai_model_registry_upsert','platform_set_tenant_gemini_models',
                         'platform_tenant_gemini_configure','platform_tenant_gemini_disconnect') then 'app.has_platform_admin_permission(''SA04.manage'')'
      when r.proname in ('platform_infrastructure_health_record','platform_infrastructure_provider_create',
                         'platform_infrastructure_provider_delete','platform_infrastructure_provider_update',
                         'platform_provider_secret_revoke','platform_provider_secret_set',
                         'platform_self_heal_run_now','platform_self_heal_settings_save','platform_self_heal_stop') then 'app.has_platform_admin_permission(''SA05.manage'')'
      when r.proname in ('migration_create_job','platform_migration_add_asset','platform_migration_add_tenant',
                         'platform_migration_create_job','platform_migration_update_step') then 'app.has_platform_admin_permission(''SA07.manage'')'
      else null
    end;

    if v_guard is null then
      raise exception 'Unmapped platform admin guard: %.%',r.nspname,r.proname;
    end if;
    v_definition := replace(r.definition,'app.is_platform_admin()',v_guard);
    if v_definition = r.definition then
      raise exception 'Could not rewrite platform admin guard: %.%',r.nspname,r.proname;
    end if;
    execute v_definition;
    v_changed := v_changed + 1;
  end loop;

  if v_changed < 40 then
    raise exception 'Expected to migrate all platform admin guards; only rewrote %',v_changed;
  end if;
end;
$$;

-- Account list, temporary lock/unlock and revocation are root-only even if a secondary has other module rights.
revoke execute on function public.platform_admin_accounts_list() from public, anon;
revoke execute on function public.platform_admin_account_revoke(uuid,text) from public, anon;
revoke execute on function public.platform_admin_account_lock(uuid,text) from public, anon;
revoke execute on function public.platform_admin_account_unlock(uuid,text) from public, anon;
revoke execute on function public.platform_admin_account_revoke(uuid,text) from public, anon;
grant execute on function public.platform_admin_account_revoke(uuid,text) to authenticated, service_role;
revoke execute on function public.platform_admin_permission_catalog_list() from public, anon;
revoke execute on function public.platform_admin_my_permissions() from public, anon;
revoke execute on function public.platform_admin_invite_create(text) from public, anon;
revoke execute on function public.platform_admin_invite_attach(uuid,uuid,text) from public, anon;
revoke execute on function public.platform_admin_invites_list() from public, anon;
revoke execute on function public.platform_admin_approve_invite(uuid,text[]) from public, anon;
revoke execute on function public.platform_admin_invite_status_for_me() from public, anon;
revoke execute on function public.platform_admin_permissions_set(uuid,text[]) from public, anon;
revoke execute on function public.platform_admin_permissions_list(uuid) from public, anon;
grant execute on function public.platform_admin_accounts_list() to authenticated, service_role;
grant execute on function public.platform_admin_account_revoke(uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_account_lock(uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_account_unlock(uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_permission_catalog_list() to authenticated, service_role;
grant execute on function public.platform_admin_my_permissions() to authenticated, service_role;
grant execute on function public.platform_admin_invite_create(text) to authenticated, service_role;
grant execute on function public.platform_admin_invite_attach(uuid,uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_invites_list() to authenticated, service_role;
grant execute on function public.platform_admin_approve_invite(uuid,text[]) to authenticated, service_role;
grant execute on function public.platform_admin_invite_status_for_me() to authenticated, service_role;
grant execute on function public.platform_admin_permissions_set(uuid,text[]) to authenticated, service_role;
grant execute on function public.platform_admin_permissions_list(uuid) to authenticated, service_role;

commit;
),
  capability text not null check (capability in ('view', 'manage')),
  display_name text not null,
  unique (module_code, capability)
);
insert into public.platform_admin_permission_catalog(permission_code,module_code,capability,display_name)
select 'SA' || lpad(n::text,2,'0') || '.' || capability,
       'SA' || lpad(n::text,2,'0'),
       capability,
       'SA' || lpad(n::text,2,'0') || ' · ' || case capability when 'view' then 'Xem' else 'Quản lý' end
from generate_series(1,10) n
cross join (values ('view'),('manage')) caps(capability)
on conflict (permission_code) do update
set display_name = excluded.display_name;
alter table public.platform_admin_permission_catalog enable row level security;

create table if not exists public.platform_admin_permissions (
  user_id uuid not null references public.platform_admins(user_id) on delete cascade,
  permission_code text not null references public.platform_admin_permission_catalog(permission_code) on delete cascade,
  granted_by uuid not null references auth.users(id) on delete restrict,
  granted_at timestamptz not null default now(),
  primary key (user_id, permission_code)
);
alter table public.platform_admin_permissions enable row level security;
revoke all on public.platform_admin_permissions from public, anon, authenticated;
revoke all on public.platform_admin_permission_catalog from public, anon, authenticated;

create table if not exists public.platform_admin_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(trim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  user_id uuid references auth.users(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','sent','failed','approved','expired')),
  invited_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  approved_at timestamptz
);
alter table public.platform_admin_invites enable row level security;
revoke all on public.platform_admin_invites from public, anon, authenticated;

-- Temporary lock is separate from revocation: membership and permissions remain,
-- but every platform authorization check fails closed until the owner unlocks it.
create table if not exists public.platform_admin_account_locks (
  user_id uuid primary key references public.platform_admins(user_id) on delete cascade,
  locked_by uuid not null references auth.users(id) on delete restrict,
  locked_at timestamptz not null default now(),
  lock_reason text not null check (length(trim(lock_reason)) between 1 and 500),
  unlocked_by uuid references auth.users(id) on delete restrict,
  unlocked_at timestamptz,
  unlock_reason text,
  check ((unlocked_at is null and unlocked_by is null and unlock_reason is null)
      or (unlocked_at is not null and unlocked_by is not null and length(trim(coalesce(unlock_reason,''))) between 1 and 500))
);
alter table public.platform_admin_account_locks enable row level security;
revoke all on public.platform_admin_account_locks from public, anon, authenticated;

create or replace function app.is_platform_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_platform_owner()
    or exists (
      select 1 from public.platform_admins pa
      where pa.user_id = auth.uid()
        and not exists (
          select 1 from public.platform_admin_account_locks l
          where l.user_id = pa.user_id and l.unlocked_at is null
        )
    )
$$;

create or replace function app.has_platform_admin_permission(p_permission_code text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_platform_owner()
    or (app.is_platform_admin() and exists (
      select 1 from public.platform_admin_permissions pap
      where pap.user_id = auth.uid()
        and (
          pap.permission_code = p_permission_code
          or (p_permission_code like '%.view'
              and pap.permission_code = replace(p_permission_code, '.view', '.manage'))
        )
    ))
$$;

create or replace function app.has_any_platform_admin_permission()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_platform_owner()
    or (app.is_platform_admin() and exists (
      select 1 from public.platform_admin_permissions pap
      where pap.user_id = auth.uid()
    ))
$$;

revoke all on function app.is_platform_owner() from public, anon;
revoke all on function app.is_platform_admin() from public, anon;
revoke all on function app.has_platform_admin_permission(text) from public, anon;
revoke all on function app.has_any_platform_admin_permission() from public, anon;
grant execute on function app.is_platform_owner() to authenticated, service_role;
grant execute on function app.is_platform_admin() to authenticated, service_role;
grant execute on function app.has_platform_admin_permission(text) to authenticated, service_role;
grant execute on function app.has_any_platform_admin_permission() to authenticated, service_role;
revoke all on function public.platform_admin_is_owner() from public, anon;
grant execute on function public.platform_admin_is_owner() to authenticated, service_role;

create or replace function app.protect_platform_owner_membership()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  select coalesce(po.user_id, (select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))
    into v_owner_id
  from public.platform_owner po where po.singleton = true;
  if tg_op = 'DELETE' and old.user_id = v_owner_id then
    raise exception 'Không thể thu hồi hoặc xóa tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.user_id = v_owner_id and new.user_id <> old.user_id then
    raise exception 'Không thể thay đổi tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function app.protect_platform_owner_membership() from public, anon, authenticated;
drop trigger if exists platform_admins_protect_owner_delete on public.platform_admins;
drop trigger if exists platform_admins_protect_owner_update on public.platform_admins;
create trigger platform_admins_protect_owner_delete
before delete on public.platform_admins
for each row execute function app.protect_platform_owner_membership();
create trigger platform_admins_protect_owner_update
before update of user_id on public.platform_admins
for each row execute function app.protect_platform_owner_membership();

-- Owner-only list and account lifecycle operations.
create or replace function public.platform_admin_accounts_list()
returns table(user_id uuid, email text, created_at timestamptz, permission_codes text[],
              is_owner boolean, is_locked boolean, locked_at timestamptz, lock_reason text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được quản lý tài khoản Super Admin' using errcode = '42501';
  end if;
  return query
  select pa.user_id, au.email::text, pa.created_at,
         coalesce(array_agg(pap.permission_code order by pap.permission_code)
           filter (where pap.permission_code is not null), '{}'::text[]),
         app.is_platform_owner() and pa.user_id = auth.uid(),
         (l.user_id is not null), l.locked_at, l.lock_reason
  from public.platform_admins pa
  join auth.users au on au.id = pa.user_id
  left join public.platform_admin_permissions pap on pap.user_id = pa.user_id
  left join public.platform_admin_account_locks l on l.user_id = pa.user_id and l.unlocked_at is null
  group by pa.user_id, au.email, pa.created_at, l.user_id, l.locked_at, l.lock_reason
  order by pa.created_at;
end;
$$;

create or replace function app.protect_platform_owner_account_lock()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  select coalesce(po.user_id, (select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))
    into v_owner_id
  from public.platform_owner po where po.singleton = true;
  if new.user_id = v_owner_id then
    raise exception 'Không thể khóa tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function app.protect_platform_owner_account_lock() from public, anon, authenticated;
drop trigger if exists platform_admin_account_locks_protect_owner on public.platform_admin_account_locks;
create trigger platform_admin_account_locks_protect_owner
before insert or update on public.platform_admin_account_locks
for each row execute function app.protect_platform_owner_account_lock();

-- Permanent revocation is not a temporary lock. Keep the legacy RPC name for
-- compatibility, but make its semantics and audit action explicit and owner-only.
create or replace function public.platform_lock_admin(p_target_user_id uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := trim(coalesce(p_reason, ''));
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được thu hồi quyền Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or p_target_user_id = auth.uid()
     or exists (
       select 1 from public.platform_owner po
       where p_target_user_id = coalesce(po.user_id,
         (select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))
     ) then
    raise exception 'Không thể thu hồi tài khoản này' using errcode = '42501';
  end if;
  if not exists (select 1 from public.platform_admins where user_id = p_target_user_id) then
    raise exception 'Tài khoản không phải Super Admin' using errcode = 'P0002';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do thu hồi phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;

  delete from public.platform_admins where user_id = p_target_user_id;

  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'revoke','platform_admins',p_target_user_id::text,
    jsonb_build_object('action','revoke','reason',v_reason));
end;
$$;

revoke execute on function public.platform_lock_admin(uuid,text) from public, anon;
grant execute on function public.platform_lock_admin(uuid,text) to authenticated, service_role;

create or replace function public.platform_admin_account_lock(p_target_user_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_locked_id uuid;
  v_reason text := trim(coalesce(p_reason,''));
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được khóa tài khoản Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or exists (select 1 from public.platform_owner po
                where p_target_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1)))
     or not exists(select 1 from public.platform_admins where user_id=p_target_user_id) then
    raise exception 'Không thể khóa tài khoản này' using errcode = '42501';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do khóa phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;
  insert into public.platform_admin_account_locks(user_id,locked_by,locked_at,lock_reason,unlocked_by,unlocked_at,unlock_reason)
  values(p_target_user_id,auth.uid(),now(),v_reason,null,null,null)
  on conflict(user_id) do update
    set locked_by=excluded.locked_by, locked_at=excluded.locked_at,
        lock_reason=excluded.lock_reason, unlocked_by=null, unlocked_at=null, unlock_reason=null
    where public.platform_admin_account_locks.unlocked_at is not null
  returning user_id into v_locked_id;
  if v_locked_id is null then
    raise exception 'Tài khoản đã bị khóa' using errcode = '23505';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'lock','platform_admins',p_target_user_id::text,
    jsonb_build_object('reason',v_reason));
end;
$$;

create or replace function public.platform_admin_account_unlock(p_target_user_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := trim(coalesce(p_reason,''));
  v_unlocked_id uuid;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được mở khóa tài khoản Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or exists (select 1 from public.platform_owner po
                where p_target_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))) then
    raise exception 'Không thể mở khóa tài khoản này' using errcode = '42501';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do mở khóa phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;
  update public.platform_admin_account_locks
    set unlocked_by=auth.uid(), unlocked_at=now(), unlock_reason=v_reason
  where user_id=p_target_user_id and unlocked_at is null
  returning user_id into v_unlocked_id;
  if v_unlocked_id is null then
    raise exception 'Tài khoản chưa bị khóa hoặc không tồn tại' using errcode = 'P0002';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'unlock','platform_admins',p_target_user_id::text,
    jsonb_build_object('reason',v_reason));
end;
$$;

-- Revocation is distinct from temporary lock: remove membership and audit it explicitly.
create or replace function public.platform_admin_account_revoke(p_target_user_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := trim(coalesce(p_reason,''));
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được thu hồi tài khoản Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or exists (select 1 from public.platform_owner po
                where p_target_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))) then
    raise exception 'Không thể thu hồi tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do thu hồi phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;
  delete from public.platform_admins where user_id=p_target_user_id;
  if not found then
    raise exception 'Tài khoản Super Admin không tồn tại' using errcode = 'P0002';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'revoke','platform_admins',p_target_user_id::text,
    jsonb_build_object('reason',v_reason));
end;
$$;

create or replace function public.platform_admin_permission_catalog_list()
returns table(permission_code text, module_code text, capability text, display_name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được xem danh mục phân quyền nền tảng' using errcode = '42501';
  end if;
  return query select c.permission_code,c.module_code,c.capability,c.display_name
  from public.platform_admin_permission_catalog c
  where c.module_code <> 'SA08'
  order by c.module_code, case c.capability when 'view' then 1 else 2 end;
end;
$$;

create or replace function public.platform_admin_my_permissions()
returns table(permission_code text)
language sql stable security definer set search_path = ''
as $$
  select c.permission_code
  from public.platform_admin_permission_catalog c
  where app.is_platform_owner()
     or (app.is_platform_admin() and exists (
       select 1 from public.platform_admin_permissions pap
       where pap.user_id = auth.uid()
         and (
           pap.permission_code = c.permission_code
           or (c.capability='view' and pap.permission_code = c.module_code || '.manage')
         )
     ))
  order by c.permission_code
$$;

create or replace function public.platform_admin_invite_create(p_email text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email,'')));
  v_id uuid;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được mời tài khoản Super Admin' using errcode = '42501';
  end if;
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or v_email = 'tgtp.app@gmail.com' then
    raise exception 'Email mời không hợp lệ' using errcode = '22023';
  end if;
  if exists (select 1 from public.platform_admins pa join auth.users au on au.id=pa.user_id where lower(au.email)=v_email) then
    raise exception 'Email này đã có quyền Super Admin' using errcode = '23505';
  end if;
  insert into public.platform_admin_invites(email, invited_by, status, user_id, approved_by, approved_at, expires_at)
  values (v_email, auth.uid(), 'pending', null, null, null, now() + interval '7 days')
  on conflict (email) do update
    set invited_by=excluded.invited_by, status='pending', user_id=null,
        approved_by=null, approved_at=null, created_at=now(), expires_at=now()+interval '7 days'
    where public.platform_admin_invites.status in ('failed','expired','approved') or public.platform_admin_invites.expires_at <= now()
  returning id into v_id;
  if v_id is null then
    raise exception 'Email này đã có lời mời đang chờ hoặc đã được phê duyệt' using errcode = '23505';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'create','platform_admin_invites',v_id::text,
    jsonb_build_object('email',v_email,'status','pending'));
  return v_id;
end;
$$;

create or replace function public.platform_admin_invite_attach(p_invite_id uuid,p_user_id uuid,p_status text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text;
  v_auth_email text;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được cập nhật lời mời' using errcode = '42501';
  end if;
  if p_status not in ('sent','failed') then
    raise exception 'Trạng thái lời mời không hợp lệ' using errcode = '22023';
  end if;
  select email into v_email from public.platform_admin_invites
  where id=p_invite_id and status='pending' for update;
  if v_email is null then raise exception 'Không tìm thấy lời mời đang chờ' using errcode = 'P0002'; end if;
  if p_status='sent' then
    select lower(email) into v_auth_email from auth.users where id=p_user_id;
    if v_auth_email is null or v_auth_email <> v_email then
      raise exception 'Tài khoản Auth không khớp email lời mời' using errcode = '42501';
    end if;
  end if;
  update public.platform_admin_invites
    set user_id=case when p_status='sent' then p_user_id else null end,
        status=p_status
  where id=p_invite_id;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'update','platform_admin_invites',p_invite_id::text,
    jsonb_build_object('email',v_email,'status',p_status));
end;
$$;

create or replace function public.platform_admin_invites_list()
returns table(id uuid,email text,user_id uuid,status text,created_at timestamptz,expires_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được xem lời mời tài khoản' using errcode = '42501';
  end if;
  return query
  select i.id,i.email,i.user_id,i.status,i.created_at,i.expires_at
  from public.platform_admin_invites i
  where i.status <> 'approved'
  order by i.created_at desc;
end;
$$;

create or replace function public.platform_admin_invite_status_for_me()
returns text
language sql stable security definer set search_path = ''
as $$
  select case when i.expires_at <= now() then 'expired' else i.status end
  from public.platform_admin_invites i
  where i.user_id = auth.uid() and i.status in ('sent','approved')
  order by i.created_at desc
  limit 1
$$;

create or replace function public.platform_admin_approve_invite(p_invite_id uuid,p_permission_codes text[] default '{}')
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_invite public.platform_admin_invites%rowtype;
  v_auth_email text;
  v_confirmed_at timestamptz;
  v_code text;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được phê duyệt tài khoản Super Admin' using errcode = '42501';
  end if;
  select * into v_invite from public.platform_admin_invites
  where id=p_invite_id and status='sent' and expires_at > now()
  for update;
  if not found or v_invite.user_id is null then
    raise exception 'Lời mời không tồn tại, hết hạn hoặc chưa gửi thành công' using errcode = 'P0002';
  end if;
  select lower(email),email_confirmed_at into v_auth_email,v_confirmed_at
  from auth.users where id=v_invite.user_id;
  if v_auth_email is null or v_auth_email <> v_invite.email or v_confirmed_at is null then
    raise exception 'Email phải được xác minh trước khi Chủ đầu tư phê duyệt' using errcode = '42501';
  end if;
  if exists(select 1 from public.platform_admins where user_id=v_invite.user_id) then
    raise exception 'Tài khoản đã có quyền Super Admin' using errcode = '23505';
  end if;
  if coalesce(array_length(p_permission_codes,1),0) = 0 then
    raise exception 'Phải cấp ít nhất một quyền phân hệ trước khi phê duyệt tài khoản' using errcode = '22023';
  end if;
  if coalesce(array_length(p_permission_codes,1),0) > 20
     or exists(select 1 from unnest(coalesce(p_permission_codes,'{}'::text[])) x
               where not exists(select 1 from public.platform_admin_permission_catalog c where c.permission_code=x and c.module_code <> 'SA08')) then
    raise exception 'Danh sách quyền có mã không hợp lệ' using errcode = '22023';
  end if;
  insert into public.platform_admins(user_id) values(v_invite.user_id);
  insert into public.platform_admin_permissions(user_id,permission_code,granted_by)
  select v_invite.user_id,x,auth.uid()
  from (select distinct unnest(coalesce(p_permission_codes,'{}'::text[])) x) q;
  update public.platform_admin_invites
    set status='approved',approved_by=auth.uid(),approved_at=now()
  where id=p_invite_id;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'approve','platform_admins',v_invite.user_id::text,
    jsonb_build_object('email',v_invite.email,'permissions',coalesce(p_permission_codes,'{}'::text[])));
  return v_invite.user_id;
end;
$$;

create or replace function public.platform_admin_permissions_set(p_user_id uuid,p_permission_codes text[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được cấp hoặc sửa quyền Super Admin' using errcode = '42501';
  end if;
  if p_user_id is null
     or exists(select 1 from public.platform_owner po
               where p_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1)))
     or not exists(select 1 from public.platform_admins where user_id=p_user_id) then
    raise exception 'Không thể cấp quyền cho tài khoản này' using errcode = '42501';
  end if;
  if coalesce(array_length(p_permission_codes,1),0) > 20
     or exists(select 1 from unnest(coalesce(p_permission_codes,'{}'::text[])) x
               where not exists(select 1 from public.platform_admin_permission_catalog c where c.permission_code=x and c.module_code <> 'SA08')) then
    raise exception 'Danh sách quyền có mã không hợp lệ' using errcode = '22023';
  end if;
  delete from public.platform_admin_permissions where user_id=p_user_id;
  insert into public.platform_admin_permissions(user_id,permission_code,granted_by)
  select p_user_id,x,auth.uid()
  from (select distinct unnest(coalesce(p_permission_codes,'{}'::text[])) x) q;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'update','platform_admin_permissions',p_user_id::text,
    jsonb_build_object('permissions',coalesce(p_permission_codes,'{}'::text[])));
end;
$$;

create or replace function public.platform_admin_permissions_list(p_user_id uuid)
returns table(permission_code text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được xem phân quyền tài khoản Super Admin' using errcode = '42501';
  end if;
  return query select pap.permission_code from public.platform_admin_permissions pap
  where pap.user_id=p_user_id order by pap.permission_code;
end;
$$;

-- Apply the same delegated permissions to direct RLS reads/writes, not only RPC guards.
drop policy if exists tenants_select on public.tenants;
create policy tenants_select on public.tenants for select to authenticated
  using (id = app.current_tenant_id() or app.has_platform_admin_permission('SA02.view'));

drop policy if exists infra_categories_select on app.infrastructure_categories;
create policy infra_categories_select on app.infrastructure_categories for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));
drop policy if exists infra_components_select on app.infrastructure_components;
create policy infra_components_select on app.infrastructure_components for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));
drop policy if exists infra_health_select on app.infrastructure_health_checks;
create policy infra_health_select on app.infrastructure_health_checks for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));
drop policy if exists infra_providers_select on app.infrastructure_providers;
create policy infra_providers_select on app.infrastructure_providers for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));

drop policy if exists migration_job_assets_select on app.migration_job_assets;
create policy migration_job_assets_select on app.migration_job_assets for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));
drop policy if exists migration_job_tenants_select on app.migration_job_tenants;
create policy migration_job_tenants_select on app.migration_job_tenants for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));
drop policy if exists migration_jobs_select on app.migration_jobs;
create policy migration_jobs_select on app.migration_jobs for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));
drop policy if exists migration_steps_select on app.migration_steps;
create policy migration_steps_select on app.migration_steps for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));

drop policy if exists provider_credentials_platform_select on app.provider_credentials;
create policy provider_credentials_platform_select on app.provider_credentials for select to authenticated
  using (tenant_id is null and app.has_platform_admin_permission('SA05.view'));
drop policy if exists provider_credentials_platform_insert on app.provider_credentials;
create policy provider_credentials_platform_insert on app.provider_credentials for insert to authenticated
  with check (tenant_id is null and app.has_platform_admin_permission('SA05.manage'));
drop policy if exists provider_credentials_platform_update on app.provider_credentials;
create policy provider_credentials_platform_update on app.provider_credentials for update to authenticated
  using (tenant_id is null and app.has_platform_admin_permission('SA05.manage'))
  with check (tenant_id is null and app.has_platform_admin_permission('SA05.manage'));
drop policy if exists provider_credentials_platform_delete on app.provider_credentials;
create policy provider_credentials_platform_delete on app.provider_credentials for delete to authenticated
  using (tenant_id is null and app.has_platform_admin_permission('SA05.manage'));

-- Route every existing platform RPC guard through an explicit module permission.
-- The owner always bypasses delegated permissions. Account-management functions
-- remain owner-only; no secondary account can list, lock, or administer peers.
do $$
declare
  r record;
  v_guard text;
  v_definition text;
  v_changed integer := 0;
begin
  for r in
    select n.nspname,p.proname,p.oid,pg_get_functiondef(p.oid) as definition
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','app') and p.prokind='f'
      and pg_get_functiondef(p.oid) like '%app.is_platform_admin()%'
      and not (n.nspname='app' and p.proname in ('is_platform_admin','has_platform_admin_permission','has_any_platform_admin_permission'))
      and not (n.nspname='public' and p.proname in ('my_account_context','platform_admin_my_permissions'))
  loop
    v_guard := case
      when r.proname in ('platform_admins_list','platform_lock_admin') then 'app.is_platform_owner()'
      when r.proname in ('platform_health_stats') then 'app.has_platform_admin_permission(''SA01.view'')'
      when r.proname in ('infrastructure_list','platform_infrastructure_list','platform_infrastructure_component_get',
                         'platform_storage_stats','platform_provider_secret_status',
                         'platform_self_heal_runs_list','platform_self_heal_settings_get') then 'app.has_platform_admin_permission(''SA05.view'')'
      when r.proname in ('migration_list_jobs','platform_migration_get_assets','platform_migration_get_steps',
                         'platform_migration_get_tenants','platform_migration_list_jobs') then 'app.has_platform_admin_permission(''SA07.view'')'
      when r.proname in ('platform_ai_model_registry_list','platform_tenant_gemini_models') then 'app.has_platform_admin_permission(''SA04.view'')'
      when r.proname in ('platform_audit_logs_list') then 'app.has_platform_admin_permission(''SA06.view'')'
      when r.proname in ('platform_write_audit') then 'app.has_any_platform_admin_permission()'
      when r.proname in ('platform_admins_list') then 'app.is_platform_owner()'
      when r.proname in ('platform_tenants','platform_tenants_admin_list') then 'app.has_platform_admin_permission(''SA02.view'')'
      when r.proname in ('platform_create_tenant','create_tenant') then 'app.has_platform_admin_permission(''SA02.manage'')'
      when r.proname in ('set_tenant_status','platform_tenant_subscription_set') then 'app.has_platform_admin_permission(''SA02.manage'')'
      when r.proname in ('platform_ai_model_registry_upsert','platform_set_tenant_gemini_models',
                         'platform_tenant_gemini_configure','platform_tenant_gemini_disconnect') then 'app.has_platform_admin_permission(''SA04.manage'')'
      when r.proname in ('platform_infrastructure_health_record','platform_infrastructure_provider_create',
                         'platform_infrastructure_provider_delete','platform_infrastructure_provider_update',
                         'platform_provider_secret_revoke','platform_provider_secret_set',
                         'platform_self_heal_run_now','platform_self_heal_settings_save','platform_self_heal_stop') then 'app.has_platform_admin_permission(''SA05.manage'')'
      when r.proname in ('migration_create_job','platform_migration_add_asset','platform_migration_add_tenant',
                         'platform_migration_create_job','platform_migration_update_step') then 'app.has_platform_admin_permission(''SA07.manage'')'
      else null
    end;

    if v_guard is null then
      raise exception 'Unmapped platform admin guard: %.%',r.nspname,r.proname;
    end if;
    v_definition := replace(r.definition,'app.is_platform_admin()',v_guard);
    if v_definition = r.definition then
      raise exception 'Could not rewrite platform admin guard: %.%',r.nspname,r.proname;
    end if;
    execute v_definition;
    v_changed := v_changed + 1;
  end loop;

  if v_changed < 40 then
    raise exception 'Expected to migrate all platform admin guards; only rewrote %',v_changed;
  end if;
end;
$$;

-- Account list, temporary lock/unlock and revocation are root-only even if a secondary has other module rights.
revoke execute on function public.platform_admin_accounts_list() from public, anon;
revoke execute on function public.platform_admin_account_revoke(uuid,text) from public, anon;
revoke execute on function public.platform_admin_account_lock(uuid,text) from public, anon;
revoke execute on function public.platform_admin_account_unlock(uuid,text) from public, anon;
revoke execute on function public.platform_admin_account_revoke(uuid,text) from public, anon;
grant execute on function public.platform_admin_account_revoke(uuid,text) to authenticated, service_role;
revoke execute on function public.platform_admin_permission_catalog_list() from public, anon;
revoke execute on function public.platform_admin_my_permissions() from public, anon;
revoke execute on function public.platform_admin_invite_create(text) from public, anon;
revoke execute on function public.platform_admin_invite_attach(uuid,uuid,text) from public, anon;
revoke execute on function public.platform_admin_invites_list() from public, anon;
revoke execute on function public.platform_admin_approve_invite(uuid,text[]) from public, anon;
revoke execute on function public.platform_admin_invite_status_for_me() from public, anon;
revoke execute on function public.platform_admin_permissions_set(uuid,text[]) from public, anon;
revoke execute on function public.platform_admin_permissions_list(uuid) from public, anon;
grant execute on function public.platform_admin_accounts_list() to authenticated, service_role;
grant execute on function public.platform_admin_account_revoke(uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_account_lock(uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_account_unlock(uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_permission_catalog_list() to authenticated, service_role;
grant execute on function public.platform_admin_my_permissions() to authenticated, service_role;
grant execute on function public.platform_admin_invite_create(text) to authenticated, service_role;
grant execute on function public.platform_admin_invite_attach(uuid,uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_invites_list() to authenticated, service_role;
grant execute on function public.platform_admin_approve_invite(uuid,text[]) to authenticated, service_role;
grant execute on function public.platform_admin_invite_status_for_me() to authenticated, service_role;
grant execute on function public.platform_admin_permissions_set(uuid,text[]) to authenticated, service_role;
grant execute on function public.platform_admin_permissions_list(uuid) to authenticated, service_role;

commit;
),
  capability text not null check (capability in ('view', 'manage')),
  display_name text not null,
  unique (module_code, capability)
);
insert into public.platform_admin_permission_catalog(permission_code,module_code,capability,display_name)
select 'SA' || lpad(n::text,2,'0') || '.' || capability,
       'SA' || lpad(n::text,2,'0'),
       capability,
       'SA' || lpad(n::text,2,'0') || ' · ' || case capability when 'view' then 'Xem' else 'Quản lý' end
from generate_series(1,11) n
cross join (values ('view'),('manage')) caps(capability)
on conflict (permission_code) do update
set display_name = excluded.display_name;
alter table public.platform_admin_permission_catalog enable row level security;

create table if not exists public.platform_admin_permissions (
  user_id uuid not null references public.platform_admins(user_id) on delete cascade,
  permission_code text not null references public.platform_admin_permission_catalog(permission_code) on delete cascade,
  granted_by uuid not null references auth.users(id) on delete restrict,
  granted_at timestamptz not null default now(),
  primary key (user_id, permission_code)
);
alter table public.platform_admin_permissions enable row level security;
revoke all on public.platform_admin_permissions from public, anon, authenticated;
revoke all on public.platform_admin_permission_catalog from public, anon, authenticated;

create table if not exists public.platform_admin_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(trim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  user_id uuid references auth.users(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','sent','failed','approved','expired')),
  invited_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  approved_at timestamptz
);
alter table public.platform_admin_invites enable row level security;
revoke all on public.platform_admin_invites from public, anon, authenticated;

-- Temporary lock is separate from revocation: membership and permissions remain,
-- but every platform authorization check fails closed until the owner unlocks it.
create table if not exists public.platform_admin_account_locks (
  user_id uuid primary key references public.platform_admins(user_id) on delete cascade,
  locked_by uuid not null references auth.users(id) on delete restrict,
  locked_at timestamptz not null default now(),
  lock_reason text not null check (length(trim(lock_reason)) between 1 and 500),
  unlocked_by uuid references auth.users(id) on delete restrict,
  unlocked_at timestamptz,
  unlock_reason text,
  check ((unlocked_at is null and unlocked_by is null and unlock_reason is null)
      or (unlocked_at is not null and unlocked_by is not null and length(trim(coalesce(unlock_reason,''))) between 1 and 500))
);
alter table public.platform_admin_account_locks enable row level security;
revoke all on public.platform_admin_account_locks from public, anon, authenticated;

create or replace function app.is_platform_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_platform_owner()
    or exists (
      select 1 from public.platform_admins pa
      where pa.user_id = auth.uid()
        and not exists (
          select 1 from public.platform_admin_account_locks l
          where l.user_id = pa.user_id and l.unlocked_at is null
        )
    )
$$;

create or replace function app.has_platform_admin_permission(p_permission_code text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_platform_owner()
    or (app.is_platform_admin() and exists (
      select 1 from public.platform_admin_permissions pap
      where pap.user_id = auth.uid()
        and (
          pap.permission_code = p_permission_code
          or (p_permission_code like '%.view'
              and pap.permission_code = replace(p_permission_code, '.view', '.manage'))
        )
    ))
$$;

create or replace function app.has_any_platform_admin_permission()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_platform_owner()
    or (app.is_platform_admin() and exists (
      select 1 from public.platform_admin_permissions pap
      where pap.user_id = auth.uid()
    ))
$$;

revoke all on function app.is_platform_owner() from public, anon;
revoke all on function app.is_platform_admin() from public, anon;
revoke all on function app.has_platform_admin_permission(text) from public, anon;
revoke all on function app.has_any_platform_admin_permission() from public, anon;
grant execute on function app.is_platform_owner() to authenticated, service_role;
grant execute on function app.is_platform_admin() to authenticated, service_role;
grant execute on function app.has_platform_admin_permission(text) to authenticated, service_role;
grant execute on function app.has_any_platform_admin_permission() to authenticated, service_role;
revoke all on function public.platform_admin_is_owner() from public, anon;
grant execute on function public.platform_admin_is_owner() to authenticated, service_role;

create or replace function app.protect_platform_owner_membership()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  select coalesce(po.user_id, (select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))
    into v_owner_id
  from public.platform_owner po where po.singleton = true;
  if tg_op = 'DELETE' and old.user_id = v_owner_id then
    raise exception 'Không thể thu hồi hoặc xóa tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.user_id = v_owner_id and new.user_id <> old.user_id then
    raise exception 'Không thể thay đổi tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function app.protect_platform_owner_membership() from public, anon, authenticated;
drop trigger if exists platform_admins_protect_owner_delete on public.platform_admins;
drop trigger if exists platform_admins_protect_owner_update on public.platform_admins;
create trigger platform_admins_protect_owner_delete
before delete on public.platform_admins
for each row execute function app.protect_platform_owner_membership();
create trigger platform_admins_protect_owner_update
before update of user_id on public.platform_admins
for each row execute function app.protect_platform_owner_membership();

-- Owner-only list and account lifecycle operations.
create or replace function public.platform_admin_accounts_list()
returns table(user_id uuid, email text, created_at timestamptz, permission_codes text[],
              is_owner boolean, is_locked boolean, locked_at timestamptz, lock_reason text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được quản lý tài khoản Super Admin' using errcode = '42501';
  end if;
  return query
  select pa.user_id, au.email::text, pa.created_at,
         coalesce(array_agg(pap.permission_code order by pap.permission_code)
           filter (where pap.permission_code is not null), '{}'::text[]),
         app.is_platform_owner() and pa.user_id = auth.uid(),
         (l.user_id is not null), l.locked_at, l.lock_reason
  from public.platform_admins pa
  join auth.users au on au.id = pa.user_id
  left join public.platform_admin_permissions pap on pap.user_id = pa.user_id
  left join public.platform_admin_account_locks l on l.user_id = pa.user_id and l.unlocked_at is null
  group by pa.user_id, au.email, pa.created_at, l.user_id, l.locked_at, l.lock_reason
  order by pa.created_at;
end;
$$;

create or replace function app.protect_platform_owner_account_lock()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  select coalesce(po.user_id, (select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))
    into v_owner_id
  from public.platform_owner po where po.singleton = true;
  if new.user_id = v_owner_id then
    raise exception 'Không thể khóa tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function app.protect_platform_owner_account_lock() from public, anon, authenticated;
drop trigger if exists platform_admin_account_locks_protect_owner on public.platform_admin_account_locks;
create trigger platform_admin_account_locks_protect_owner
before insert or update on public.platform_admin_account_locks
for each row execute function app.protect_platform_owner_account_lock();

-- Permanent revocation is not a temporary lock. Keep the legacy RPC name for
-- compatibility, but make its semantics and audit action explicit and owner-only.
create or replace function public.platform_lock_admin(p_target_user_id uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := trim(coalesce(p_reason, ''));
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được thu hồi quyền Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or p_target_user_id = auth.uid()
     or exists (
       select 1 from public.platform_owner po
       where p_target_user_id = coalesce(po.user_id,
         (select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))
     ) then
    raise exception 'Không thể thu hồi tài khoản này' using errcode = '42501';
  end if;
  if not exists (select 1 from public.platform_admins where user_id = p_target_user_id) then
    raise exception 'Tài khoản không phải Super Admin' using errcode = 'P0002';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do thu hồi phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;

  delete from public.platform_admins where user_id = p_target_user_id;

  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'revoke','platform_admins',p_target_user_id::text,
    jsonb_build_object('action','revoke','reason',v_reason));
end;
$$;

revoke execute on function public.platform_lock_admin(uuid,text) from public, anon;
grant execute on function public.platform_lock_admin(uuid,text) to authenticated, service_role;

create or replace function public.platform_admin_account_lock(p_target_user_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_locked_id uuid;
  v_reason text := trim(coalesce(p_reason,''));
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được khóa tài khoản Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or exists (select 1 from public.platform_owner po
                where p_target_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1)))
     or not exists(select 1 from public.platform_admins where user_id=p_target_user_id) then
    raise exception 'Không thể khóa tài khoản này' using errcode = '42501';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do khóa phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;
  insert into public.platform_admin_account_locks(user_id,locked_by,locked_at,lock_reason,unlocked_by,unlocked_at,unlock_reason)
  values(p_target_user_id,auth.uid(),now(),v_reason,null,null,null)
  on conflict(user_id) do update
    set locked_by=excluded.locked_by, locked_at=excluded.locked_at,
        lock_reason=excluded.lock_reason, unlocked_by=null, unlocked_at=null, unlock_reason=null
    where public.platform_admin_account_locks.unlocked_at is not null
  returning user_id into v_locked_id;
  if v_locked_id is null then
    raise exception 'Tài khoản đã bị khóa' using errcode = '23505';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'lock','platform_admins',p_target_user_id::text,
    jsonb_build_object('reason',v_reason));
end;
$$;

create or replace function public.platform_admin_account_unlock(p_target_user_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := trim(coalesce(p_reason,''));
  v_unlocked_id uuid;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được mở khóa tài khoản Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or exists (select 1 from public.platform_owner po
                where p_target_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))) then
    raise exception 'Không thể mở khóa tài khoản này' using errcode = '42501';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do mở khóa phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;
  update public.platform_admin_account_locks
    set unlocked_by=auth.uid(), unlocked_at=now(), unlock_reason=v_reason
  where user_id=p_target_user_id and unlocked_at is null
  returning user_id into v_unlocked_id;
  if v_unlocked_id is null then
    raise exception 'Tài khoản chưa bị khóa hoặc không tồn tại' using errcode = 'P0002';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'unlock','platform_admins',p_target_user_id::text,
    jsonb_build_object('reason',v_reason));
end;
$$;

-- Revocation is distinct from temporary lock: remove membership and audit it explicitly.
create or replace function public.platform_admin_account_revoke(p_target_user_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := trim(coalesce(p_reason,''));
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được thu hồi tài khoản Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or exists (select 1 from public.platform_owner po
                where p_target_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))) then
    raise exception 'Không thể thu hồi tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do thu hồi phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;
  delete from public.platform_admins where user_id=p_target_user_id;
  if not found then
    raise exception 'Tài khoản Super Admin không tồn tại' using errcode = 'P0002';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'revoke','platform_admins',p_target_user_id::text,
    jsonb_build_object('reason',v_reason));
end;
$$;

create or replace function public.platform_admin_permission_catalog_list()
returns table(permission_code text, module_code text, capability text, display_name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được xem danh mục phân quyền nền tảng' using errcode = '42501';
  end if;
  return query select c.permission_code,c.module_code,c.capability,c.display_name
  from public.platform_admin_permission_catalog c
  where c.module_code <> 'SA08'
  order by c.module_code, case c.capability when 'view' then 1 else 2 end;
end;
$$;

create or replace function public.platform_admin_my_permissions()
returns table(permission_code text)
language sql stable security definer set search_path = ''
as $$
  select c.permission_code
  from public.platform_admin_permission_catalog c
  where app.is_platform_owner()
     or (app.is_platform_admin() and exists (
       select 1 from public.platform_admin_permissions pap
       where pap.user_id = auth.uid()
         and (
           pap.permission_code = c.permission_code
           or (c.capability='view' and pap.permission_code = c.module_code || '.manage')
         )
     ))
  order by c.permission_code
$$;

create or replace function public.platform_admin_invite_create(p_email text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email,'')));
  v_id uuid;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được mời tài khoản Super Admin' using errcode = '42501';
  end if;
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or v_email = 'tgtp.app@gmail.com' then
    raise exception 'Email mời không hợp lệ' using errcode = '22023';
  end if;
  if exists (select 1 from public.platform_admins pa join auth.users au on au.id=pa.user_id where lower(au.email)=v_email) then
    raise exception 'Email này đã có quyền Super Admin' using errcode = '23505';
  end if;
  insert into public.platform_admin_invites(email, invited_by, status, user_id, approved_by, approved_at, expires_at)
  values (v_email, auth.uid(), 'pending', null, null, null, now() + interval '7 days')
  on conflict (email) do update
    set invited_by=excluded.invited_by, status='pending', user_id=null,
        approved_by=null, approved_at=null, created_at=now(), expires_at=now()+interval '7 days'
    where public.platform_admin_invites.status in ('failed','expired','approved') or public.platform_admin_invites.expires_at <= now()
  returning id into v_id;
  if v_id is null then
    raise exception 'Email này đã có lời mời đang chờ hoặc đã được phê duyệt' using errcode = '23505';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'create','platform_admin_invites',v_id::text,
    jsonb_build_object('email',v_email,'status','pending'));
  return v_id;
end;
$$;

create or replace function public.platform_admin_invite_attach(p_invite_id uuid,p_user_id uuid,p_status text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text;
  v_auth_email text;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được cập nhật lời mời' using errcode = '42501';
  end if;
  if p_status not in ('sent','failed') then
    raise exception 'Trạng thái lời mời không hợp lệ' using errcode = '22023';
  end if;
  select email into v_email from public.platform_admin_invites
  where id=p_invite_id and status='pending' for update;
  if v_email is null then raise exception 'Không tìm thấy lời mời đang chờ' using errcode = 'P0002'; end if;
  if p_status='sent' then
    select lower(email) into v_auth_email from auth.users where id=p_user_id;
    if v_auth_email is null or v_auth_email <> v_email then
      raise exception 'Tài khoản Auth không khớp email lời mời' using errcode = '42501';
    end if;
  end if;
  update public.platform_admin_invites
    set user_id=case when p_status='sent' then p_user_id else null end,
        status=p_status
  where id=p_invite_id;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'update','platform_admin_invites',p_invite_id::text,
    jsonb_build_object('email',v_email,'status',p_status));
end;
$$;

create or replace function public.platform_admin_invites_list()
returns table(id uuid,email text,user_id uuid,status text,created_at timestamptz,expires_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được xem lời mời tài khoản' using errcode = '42501';
  end if;
  return query
  select i.id,i.email,i.user_id,i.status,i.created_at,i.expires_at
  from public.platform_admin_invites i
  where i.status <> 'approved'
  order by i.created_at desc;
end;
$$;

create or replace function public.platform_admin_invite_status_for_me()
returns text
language sql stable security definer set search_path = ''
as $$
  select case when i.expires_at <= now() then 'expired' else i.status end
  from public.platform_admin_invites i
  where i.user_id = auth.uid() and i.status in ('sent','approved')
  order by i.created_at desc
  limit 1
$$;

create or replace function public.platform_admin_approve_invite(p_invite_id uuid,p_permission_codes text[] default '{}')
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_invite public.platform_admin_invites%rowtype;
  v_auth_email text;
  v_confirmed_at timestamptz;
  v_code text;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được phê duyệt tài khoản Super Admin' using errcode = '42501';
  end if;
  select * into v_invite from public.platform_admin_invites
  where id=p_invite_id and status='sent' and expires_at > now()
  for update;
  if not found or v_invite.user_id is null then
    raise exception 'Lời mời không tồn tại, hết hạn hoặc chưa gửi thành công' using errcode = 'P0002';
  end if;
  select lower(email),email_confirmed_at into v_auth_email,v_confirmed_at
  from auth.users where id=v_invite.user_id;
  if v_auth_email is null or v_auth_email <> v_invite.email or v_confirmed_at is null then
    raise exception 'Email phải được xác minh trước khi Chủ đầu tư phê duyệt' using errcode = '42501';
  end if;
  if exists(select 1 from public.platform_admins where user_id=v_invite.user_id) then
    raise exception 'Tài khoản đã có quyền Super Admin' using errcode = '23505';
  end if;
  if coalesce(array_length(p_permission_codes,1),0) = 0 then
    raise exception 'Phải cấp ít nhất một quyền phân hệ trước khi phê duyệt tài khoản' using errcode = '22023';
  end if;
  if coalesce(array_length(p_permission_codes,1),0) > 20
     or exists(select 1 from unnest(coalesce(p_permission_codes,'{}'::text[])) x
               where not exists(select 1 from public.platform_admin_permission_catalog c where c.permission_code=x and c.module_code <> 'SA08')) then
    raise exception 'Danh sách quyền có mã không hợp lệ' using errcode = '22023';
  end if;
  insert into public.platform_admins(user_id) values(v_invite.user_id);
  insert into public.platform_admin_permissions(user_id,permission_code,granted_by)
  select v_invite.user_id,x,auth.uid()
  from (select distinct unnest(coalesce(p_permission_codes,'{}'::text[])) x) q;
  update public.platform_admin_invites
    set status='approved',approved_by=auth.uid(),approved_at=now()
  where id=p_invite_id;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'approve','platform_admins',v_invite.user_id::text,
    jsonb_build_object('email',v_invite.email,'permissions',coalesce(p_permission_codes,'{}'::text[])));
  return v_invite.user_id;
end;
$$;

create or replace function public.platform_admin_permissions_set(p_user_id uuid,p_permission_codes text[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được cấp hoặc sửa quyền Super Admin' using errcode = '42501';
  end if;
  if p_user_id is null
     or exists(select 1 from public.platform_owner po
               where p_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1)))
     or not exists(select 1 from public.platform_admins where user_id=p_user_id) then
    raise exception 'Không thể cấp quyền cho tài khoản này' using errcode = '42501';
  end if;
  if coalesce(array_length(p_permission_codes,1),0) > 20
     or exists(select 1 from unnest(coalesce(p_permission_codes,'{}'::text[])) x
               where not exists(select 1 from public.platform_admin_permission_catalog c where c.permission_code=x and c.module_code <> 'SA08')) then
    raise exception 'Danh sách quyền có mã không hợp lệ' using errcode = '22023';
  end if;
  delete from public.platform_admin_permissions where user_id=p_user_id;
  insert into public.platform_admin_permissions(user_id,permission_code,granted_by)
  select p_user_id,x,auth.uid()
  from (select distinct unnest(coalesce(p_permission_codes,'{}'::text[])) x) q;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'update','platform_admin_permissions',p_user_id::text,
    jsonb_build_object('permissions',coalesce(p_permission_codes,'{}'::text[])));
end;
$$;

create or replace function public.platform_admin_permissions_list(p_user_id uuid)
returns table(permission_code text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được xem phân quyền tài khoản Super Admin' using errcode = '42501';
  end if;
  return query select pap.permission_code from public.platform_admin_permissions pap
  where pap.user_id=p_user_id order by pap.permission_code;
end;
$$;

-- Apply the same delegated permissions to direct RLS reads/writes, not only RPC guards.
drop policy if exists tenants_select on public.tenants;
create policy tenants_select on public.tenants for select to authenticated
  using (id = app.current_tenant_id() or app.has_platform_admin_permission('SA02.view'));

drop policy if exists infra_categories_select on app.infrastructure_categories;
create policy infra_categories_select on app.infrastructure_categories for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));
drop policy if exists infra_components_select on app.infrastructure_components;
create policy infra_components_select on app.infrastructure_components for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));
drop policy if exists infra_health_select on app.infrastructure_health_checks;
create policy infra_health_select on app.infrastructure_health_checks for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));
drop policy if exists infra_providers_select on app.infrastructure_providers;
create policy infra_providers_select on app.infrastructure_providers for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));

drop policy if exists migration_job_assets_select on app.migration_job_assets;
create policy migration_job_assets_select on app.migration_job_assets for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));
drop policy if exists migration_job_tenants_select on app.migration_job_tenants;
create policy migration_job_tenants_select on app.migration_job_tenants for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));
drop policy if exists migration_jobs_select on app.migration_jobs;
create policy migration_jobs_select on app.migration_jobs for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));
drop policy if exists migration_steps_select on app.migration_steps;
create policy migration_steps_select on app.migration_steps for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));

drop policy if exists provider_credentials_platform_select on app.provider_credentials;
create policy provider_credentials_platform_select on app.provider_credentials for select to authenticated
  using (tenant_id is null and app.has_platform_admin_permission('SA05.view'));
drop policy if exists provider_credentials_platform_insert on app.provider_credentials;
create policy provider_credentials_platform_insert on app.provider_credentials for insert to authenticated
  with check (tenant_id is null and app.has_platform_admin_permission('SA05.manage'));
drop policy if exists provider_credentials_platform_update on app.provider_credentials;
create policy provider_credentials_platform_update on app.provider_credentials for update to authenticated
  using (tenant_id is null and app.has_platform_admin_permission('SA05.manage'))
  with check (tenant_id is null and app.has_platform_admin_permission('SA05.manage'));
drop policy if exists provider_credentials_platform_delete on app.provider_credentials;
create policy provider_credentials_platform_delete on app.provider_credentials for delete to authenticated
  using (tenant_id is null and app.has_platform_admin_permission('SA05.manage'));

-- Route every existing platform RPC guard through an explicit module permission.
-- The owner always bypasses delegated permissions. Account-management functions
-- remain owner-only; no secondary account can list, lock, or administer peers.
do $$
declare
  r record;
  v_guard text;
  v_definition text;
  v_changed integer := 0;
begin
  for r in
    select n.nspname,p.proname,p.oid,pg_get_functiondef(p.oid) as definition
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','app') and p.prokind='f'
      and pg_get_functiondef(p.oid) like '%app.is_platform_admin()%'
      and not (n.nspname='app' and p.proname in ('is_platform_admin','has_platform_admin_permission','has_any_platform_admin_permission'))
      and not (n.nspname='public' and p.proname in ('my_account_context','platform_admin_my_permissions'))
  loop
    v_guard := case
      when r.proname in ('platform_admins_list','platform_lock_admin') then 'app.is_platform_owner()'
      when r.proname in ('platform_health_stats') then 'app.has_platform_admin_permission(''SA01.view'')'
      when r.proname in ('infrastructure_list','platform_infrastructure_list','platform_infrastructure_component_get',
                         'platform_storage_stats','platform_provider_secret_status',
                         'platform_self_heal_runs_list','platform_self_heal_settings_get') then 'app.has_platform_admin_permission(''SA05.view'')'
      when r.proname in ('migration_list_jobs','platform_migration_get_assets','platform_migration_get_steps',
                         'platform_migration_get_tenants','platform_migration_list_jobs') then 'app.has_platform_admin_permission(''SA07.view'')'
      when r.proname in ('platform_ai_model_registry_list','platform_tenant_gemini_models') then 'app.has_platform_admin_permission(''SA04.view'')'
      when r.proname in ('platform_audit_logs_list') then 'app.has_platform_admin_permission(''SA06.view'')'
      when r.proname in ('platform_write_audit') then 'app.has_any_platform_admin_permission()'
      when r.proname in ('platform_admins_list') then 'app.is_platform_owner()'
      when r.proname in ('platform_tenants','platform_tenants_admin_list') then 'app.has_platform_admin_permission(''SA02.view'')'
      when r.proname in ('platform_create_tenant','create_tenant') then 'app.has_platform_admin_permission(''SA02.manage'')'
      when r.proname in ('set_tenant_status','platform_tenant_subscription_set') then 'app.has_platform_admin_permission(''SA02.manage'')'
      when r.proname in ('platform_ai_model_registry_upsert','platform_set_tenant_gemini_models',
                         'platform_tenant_gemini_configure','platform_tenant_gemini_disconnect') then 'app.has_platform_admin_permission(''SA04.manage'')'
      when r.proname in ('platform_infrastructure_health_record','platform_infrastructure_provider_create',
                         'platform_infrastructure_provider_delete','platform_infrastructure_provider_update',
                         'platform_provider_secret_revoke','platform_provider_secret_set',
                         'platform_self_heal_run_now','platform_self_heal_settings_save','platform_self_heal_stop') then 'app.has_platform_admin_permission(''SA05.manage'')'
      when r.proname in ('migration_create_job','platform_migration_add_asset','platform_migration_add_tenant',
                         'platform_migration_create_job','platform_migration_update_step') then 'app.has_platform_admin_permission(''SA07.manage'')'
      else null
    end;

    if v_guard is null then
      raise exception 'Unmapped platform admin guard: %.%',r.nspname,r.proname;
    end if;
    v_definition := replace(r.definition,'app.is_platform_admin()',v_guard);
    if v_definition = r.definition then
      raise exception 'Could not rewrite platform admin guard: %.%',r.nspname,r.proname;
    end if;
    execute v_definition;
    v_changed := v_changed + 1;
  end loop;

  if v_changed < 40 then
    raise exception 'Expected to migrate all platform admin guards; only rewrote %',v_changed;
  end if;
end;
$$;

-- Account list, temporary lock/unlock and revocation are root-only even if a secondary has other module rights.
revoke execute on function public.platform_admin_accounts_list() from public, anon;
revoke execute on function public.platform_admin_account_revoke(uuid,text) from public, anon;
revoke execute on function public.platform_admin_account_lock(uuid,text) from public, anon;
revoke execute on function public.platform_admin_account_unlock(uuid,text) from public, anon;
revoke execute on function public.platform_admin_account_revoke(uuid,text) from public, anon;
grant execute on function public.platform_admin_account_revoke(uuid,text) to authenticated, service_role;
revoke execute on function public.platform_admin_permission_catalog_list() from public, anon;
revoke execute on function public.platform_admin_my_permissions() from public, anon;
revoke execute on function public.platform_admin_invite_create(text) from public, anon;
revoke execute on function public.platform_admin_invite_attach(uuid,uuid,text) from public, anon;
revoke execute on function public.platform_admin_invites_list() from public, anon;
revoke execute on function public.platform_admin_approve_invite(uuid,text[]) from public, anon;
revoke execute on function public.platform_admin_invite_status_for_me() from public, anon;
revoke execute on function public.platform_admin_permissions_set(uuid,text[]) from public, anon;
revoke execute on function public.platform_admin_permissions_list(uuid) from public, anon;
grant execute on function public.platform_admin_accounts_list() to authenticated, service_role;
grant execute on function public.platform_admin_account_revoke(uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_account_lock(uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_account_unlock(uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_permission_catalog_list() to authenticated, service_role;
grant execute on function public.platform_admin_my_permissions() to authenticated, service_role;
grant execute on function public.platform_admin_invite_create(text) to authenticated, service_role;
grant execute on function public.platform_admin_invite_attach(uuid,uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_invites_list() to authenticated, service_role;
grant execute on function public.platform_admin_approve_invite(uuid,text[]) to authenticated, service_role;
grant execute on function public.platform_admin_invite_status_for_me() to authenticated, service_role;
grant execute on function public.platform_admin_permissions_set(uuid,text[]) to authenticated, service_role;
grant execute on function public.platform_admin_permissions_list(uuid) to authenticated, service_role;

commit;
),
  capability text not null check (capability in ('view', 'manage')),
  display_name text not null,
  unique (module_code, capability)
);
insert into public.platform_admin_permission_catalog(permission_code,module_code,capability,display_name)
select 'SA' || lpad(n::text,2,'0') || '.' || capability,
       'SA' || lpad(n::text,2,'0'),
       capability,
       'SA' || lpad(n::text,2,'0') || ' · ' || case capability when 'view' then 'Xem' else 'Quản lý' end
from generate_series(1,10) n
cross join (values ('view'),('manage')) caps(capability)
on conflict (permission_code) do update
set display_name = excluded.display_name;
alter table public.platform_admin_permission_catalog enable row level security;

create table if not exists public.platform_admin_permissions (
  user_id uuid not null references public.platform_admins(user_id) on delete cascade,
  permission_code text not null references public.platform_admin_permission_catalog(permission_code) on delete cascade,
  granted_by uuid not null references auth.users(id) on delete restrict,
  granted_at timestamptz not null default now(),
  primary key (user_id, permission_code)
);
alter table public.platform_admin_permissions enable row level security;
revoke all on public.platform_admin_permissions from public, anon, authenticated;
revoke all on public.platform_admin_permission_catalog from public, anon, authenticated;

create table if not exists public.platform_admin_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(trim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  user_id uuid references auth.users(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','sent','failed','approved','expired')),
  invited_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  approved_at timestamptz
);
alter table public.platform_admin_invites enable row level security;
revoke all on public.platform_admin_invites from public, anon, authenticated;

-- Temporary lock is separate from revocation: membership and permissions remain,
-- but every platform authorization check fails closed until the owner unlocks it.
create table if not exists public.platform_admin_account_locks (
  user_id uuid primary key references public.platform_admins(user_id) on delete cascade,
  locked_by uuid not null references auth.users(id) on delete restrict,
  locked_at timestamptz not null default now(),
  lock_reason text not null check (length(trim(lock_reason)) between 1 and 500),
  unlocked_by uuid references auth.users(id) on delete restrict,
  unlocked_at timestamptz,
  unlock_reason text,
  check ((unlocked_at is null and unlocked_by is null and unlock_reason is null)
      or (unlocked_at is not null and unlocked_by is not null and length(trim(coalesce(unlock_reason,''))) between 1 and 500))
);
alter table public.platform_admin_account_locks enable row level security;
revoke all on public.platform_admin_account_locks from public, anon, authenticated;

create or replace function app.is_platform_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_platform_owner()
    or exists (
      select 1 from public.platform_admins pa
      where pa.user_id = auth.uid()
        and not exists (
          select 1 from public.platform_admin_account_locks l
          where l.user_id = pa.user_id and l.unlocked_at is null
        )
    )
$$;

create or replace function app.has_platform_admin_permission(p_permission_code text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_platform_owner()
    or (app.is_platform_admin() and exists (
      select 1 from public.platform_admin_permissions pap
      where pap.user_id = auth.uid()
        and (
          pap.permission_code = p_permission_code
          or (p_permission_code like '%.view'
              and pap.permission_code = replace(p_permission_code, '.view', '.manage'))
        )
    ))
$$;

create or replace function app.has_any_platform_admin_permission()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_platform_owner()
    or (app.is_platform_admin() and exists (
      select 1 from public.platform_admin_permissions pap
      where pap.user_id = auth.uid()
    ))
$$;

revoke all on function app.is_platform_owner() from public, anon;
revoke all on function app.is_platform_admin() from public, anon;
revoke all on function app.has_platform_admin_permission(text) from public, anon;
revoke all on function app.has_any_platform_admin_permission() from public, anon;
grant execute on function app.is_platform_owner() to authenticated, service_role;
grant execute on function app.is_platform_admin() to authenticated, service_role;
grant execute on function app.has_platform_admin_permission(text) to authenticated, service_role;
grant execute on function app.has_any_platform_admin_permission() to authenticated, service_role;
revoke all on function public.platform_admin_is_owner() from public, anon;
grant execute on function public.platform_admin_is_owner() to authenticated, service_role;

create or replace function app.protect_platform_owner_membership()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  select coalesce(po.user_id, (select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))
    into v_owner_id
  from public.platform_owner po where po.singleton = true;
  if tg_op = 'DELETE' and old.user_id = v_owner_id then
    raise exception 'Không thể thu hồi hoặc xóa tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.user_id = v_owner_id and new.user_id <> old.user_id then
    raise exception 'Không thể thay đổi tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function app.protect_platform_owner_membership() from public, anon, authenticated;
drop trigger if exists platform_admins_protect_owner_delete on public.platform_admins;
drop trigger if exists platform_admins_protect_owner_update on public.platform_admins;
create trigger platform_admins_protect_owner_delete
before delete on public.platform_admins
for each row execute function app.protect_platform_owner_membership();
create trigger platform_admins_protect_owner_update
before update of user_id on public.platform_admins
for each row execute function app.protect_platform_owner_membership();

-- Owner-only list and account lifecycle operations.
create or replace function public.platform_admin_accounts_list()
returns table(user_id uuid, email text, created_at timestamptz, permission_codes text[],
              is_owner boolean, is_locked boolean, locked_at timestamptz, lock_reason text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được quản lý tài khoản Super Admin' using errcode = '42501';
  end if;
  return query
  select pa.user_id, au.email::text, pa.created_at,
         coalesce(array_agg(pap.permission_code order by pap.permission_code)
           filter (where pap.permission_code is not null), '{}'::text[]),
         app.is_platform_owner() and pa.user_id = auth.uid(),
         (l.user_id is not null), l.locked_at, l.lock_reason
  from public.platform_admins pa
  join auth.users au on au.id = pa.user_id
  left join public.platform_admin_permissions pap on pap.user_id = pa.user_id
  left join public.platform_admin_account_locks l on l.user_id = pa.user_id and l.unlocked_at is null
  group by pa.user_id, au.email, pa.created_at, l.user_id, l.locked_at, l.lock_reason
  order by pa.created_at;
end;
$$;

create or replace function app.protect_platform_owner_account_lock()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  select coalesce(po.user_id, (select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))
    into v_owner_id
  from public.platform_owner po where po.singleton = true;
  if new.user_id = v_owner_id then
    raise exception 'Không thể khóa tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function app.protect_platform_owner_account_lock() from public, anon, authenticated;
drop trigger if exists platform_admin_account_locks_protect_owner on public.platform_admin_account_locks;
create trigger platform_admin_account_locks_protect_owner
before insert or update on public.platform_admin_account_locks
for each row execute function app.protect_platform_owner_account_lock();

-- Permanent revocation is not a temporary lock. Keep the legacy RPC name for
-- compatibility, but make its semantics and audit action explicit and owner-only.
create or replace function public.platform_lock_admin(p_target_user_id uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := trim(coalesce(p_reason, ''));
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được thu hồi quyền Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or p_target_user_id = auth.uid()
     or exists (
       select 1 from public.platform_owner po
       where p_target_user_id = coalesce(po.user_id,
         (select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))
     ) then
    raise exception 'Không thể thu hồi tài khoản này' using errcode = '42501';
  end if;
  if not exists (select 1 from public.platform_admins where user_id = p_target_user_id) then
    raise exception 'Tài khoản không phải Super Admin' using errcode = 'P0002';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do thu hồi phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;

  delete from public.platform_admins where user_id = p_target_user_id;

  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'revoke','platform_admins',p_target_user_id::text,
    jsonb_build_object('action','revoke','reason',v_reason));
end;
$$;

revoke execute on function public.platform_lock_admin(uuid,text) from public, anon;
grant execute on function public.platform_lock_admin(uuid,text) to authenticated, service_role;

create or replace function public.platform_admin_account_lock(p_target_user_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_locked_id uuid;
  v_reason text := trim(coalesce(p_reason,''));
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được khóa tài khoản Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or exists (select 1 from public.platform_owner po
                where p_target_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1)))
     or not exists(select 1 from public.platform_admins where user_id=p_target_user_id) then
    raise exception 'Không thể khóa tài khoản này' using errcode = '42501';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do khóa phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;
  insert into public.platform_admin_account_locks(user_id,locked_by,locked_at,lock_reason,unlocked_by,unlocked_at,unlock_reason)
  values(p_target_user_id,auth.uid(),now(),v_reason,null,null,null)
  on conflict(user_id) do update
    set locked_by=excluded.locked_by, locked_at=excluded.locked_at,
        lock_reason=excluded.lock_reason, unlocked_by=null, unlocked_at=null, unlock_reason=null
    where public.platform_admin_account_locks.unlocked_at is not null
  returning user_id into v_locked_id;
  if v_locked_id is null then
    raise exception 'Tài khoản đã bị khóa' using errcode = '23505';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'lock','platform_admins',p_target_user_id::text,
    jsonb_build_object('reason',v_reason));
end;
$$;

create or replace function public.platform_admin_account_unlock(p_target_user_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := trim(coalesce(p_reason,''));
  v_unlocked_id uuid;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được mở khóa tài khoản Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or exists (select 1 from public.platform_owner po
                where p_target_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))) then
    raise exception 'Không thể mở khóa tài khoản này' using errcode = '42501';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do mở khóa phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;
  update public.platform_admin_account_locks
    set unlocked_by=auth.uid(), unlocked_at=now(), unlock_reason=v_reason
  where user_id=p_target_user_id and unlocked_at is null
  returning user_id into v_unlocked_id;
  if v_unlocked_id is null then
    raise exception 'Tài khoản chưa bị khóa hoặc không tồn tại' using errcode = 'P0002';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'unlock','platform_admins',p_target_user_id::text,
    jsonb_build_object('reason',v_reason));
end;
$$;

-- Revocation is distinct from temporary lock: remove membership and audit it explicitly.
create or replace function public.platform_admin_account_revoke(p_target_user_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := trim(coalesce(p_reason,''));
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được thu hồi tài khoản Super Admin' using errcode = '42501';
  end if;
  if p_target_user_id is null
     or exists (select 1 from public.platform_owner po
                where p_target_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1))) then
    raise exception 'Không thể thu hồi tài khoản Chủ đầu tư tối cao' using errcode = '42501';
  end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then
    raise exception 'Lý do thu hồi phải từ 1 đến 500 ký tự' using errcode = '22023';
  end if;
  delete from public.platform_admins where user_id=p_target_user_id;
  if not found then
    raise exception 'Tài khoản Super Admin không tồn tại' using errcode = 'P0002';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'revoke','platform_admins',p_target_user_id::text,
    jsonb_build_object('reason',v_reason));
end;
$$;

create or replace function public.platform_admin_permission_catalog_list()
returns table(permission_code text, module_code text, capability text, display_name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được xem danh mục phân quyền nền tảng' using errcode = '42501';
  end if;
  return query select c.permission_code,c.module_code,c.capability,c.display_name
  from public.platform_admin_permission_catalog c
  where c.module_code <> 'SA08'
  order by c.module_code, case c.capability when 'view' then 1 else 2 end;
end;
$$;

create or replace function public.platform_admin_my_permissions()
returns table(permission_code text)
language sql stable security definer set search_path = ''
as $$
  select c.permission_code
  from public.platform_admin_permission_catalog c
  where app.is_platform_owner()
     or (app.is_platform_admin() and exists (
       select 1 from public.platform_admin_permissions pap
       where pap.user_id = auth.uid()
         and (
           pap.permission_code = c.permission_code
           or (c.capability='view' and pap.permission_code = c.module_code || '.manage')
         )
     ))
  order by c.permission_code
$$;

create or replace function public.platform_admin_invite_create(p_email text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email,'')));
  v_id uuid;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được mời tài khoản Super Admin' using errcode = '42501';
  end if;
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or v_email = 'tgtp.app@gmail.com' then
    raise exception 'Email mời không hợp lệ' using errcode = '22023';
  end if;
  if exists (select 1 from public.platform_admins pa join auth.users au on au.id=pa.user_id where lower(au.email)=v_email) then
    raise exception 'Email này đã có quyền Super Admin' using errcode = '23505';
  end if;
  insert into public.platform_admin_invites(email, invited_by, status, user_id, approved_by, approved_at, expires_at)
  values (v_email, auth.uid(), 'pending', null, null, null, now() + interval '7 days')
  on conflict (email) do update
    set invited_by=excluded.invited_by, status='pending', user_id=null,
        approved_by=null, approved_at=null, created_at=now(), expires_at=now()+interval '7 days'
    where public.platform_admin_invites.status in ('failed','expired','approved') or public.platform_admin_invites.expires_at <= now()
  returning id into v_id;
  if v_id is null then
    raise exception 'Email này đã có lời mời đang chờ hoặc đã được phê duyệt' using errcode = '23505';
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'create','platform_admin_invites',v_id::text,
    jsonb_build_object('email',v_email,'status','pending'));
  return v_id;
end;
$$;

create or replace function public.platform_admin_invite_attach(p_invite_id uuid,p_user_id uuid,p_status text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text;
  v_auth_email text;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được cập nhật lời mời' using errcode = '42501';
  end if;
  if p_status not in ('sent','failed') then
    raise exception 'Trạng thái lời mời không hợp lệ' using errcode = '22023';
  end if;
  select email into v_email from public.platform_admin_invites
  where id=p_invite_id and status='pending' for update;
  if v_email is null then raise exception 'Không tìm thấy lời mời đang chờ' using errcode = 'P0002'; end if;
  if p_status='sent' then
    select lower(email) into v_auth_email from auth.users where id=p_user_id;
    if v_auth_email is null or v_auth_email <> v_email then
      raise exception 'Tài khoản Auth không khớp email lời mời' using errcode = '42501';
    end if;
  end if;
  update public.platform_admin_invites
    set user_id=case when p_status='sent' then p_user_id else null end,
        status=p_status
  where id=p_invite_id;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'update','platform_admin_invites',p_invite_id::text,
    jsonb_build_object('email',v_email,'status',p_status));
end;
$$;

create or replace function public.platform_admin_invites_list()
returns table(id uuid,email text,user_id uuid,status text,created_at timestamptz,expires_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được xem lời mời tài khoản' using errcode = '42501';
  end if;
  return query
  select i.id,i.email,i.user_id,i.status,i.created_at,i.expires_at
  from public.platform_admin_invites i
  where i.status <> 'approved'
  order by i.created_at desc;
end;
$$;

create or replace function public.platform_admin_invite_status_for_me()
returns text
language sql stable security definer set search_path = ''
as $$
  select case when i.expires_at <= now() then 'expired' else i.status end
  from public.platform_admin_invites i
  where i.user_id = auth.uid() and i.status in ('sent','approved')
  order by i.created_at desc
  limit 1
$$;

create or replace function public.platform_admin_approve_invite(p_invite_id uuid,p_permission_codes text[] default '{}')
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_invite public.platform_admin_invites%rowtype;
  v_auth_email text;
  v_confirmed_at timestamptz;
  v_code text;
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được phê duyệt tài khoản Super Admin' using errcode = '42501';
  end if;
  select * into v_invite from public.platform_admin_invites
  where id=p_invite_id and status='sent' and expires_at > now()
  for update;
  if not found or v_invite.user_id is null then
    raise exception 'Lời mời không tồn tại, hết hạn hoặc chưa gửi thành công' using errcode = 'P0002';
  end if;
  select lower(email),email_confirmed_at into v_auth_email,v_confirmed_at
  from auth.users where id=v_invite.user_id;
  if v_auth_email is null or v_auth_email <> v_invite.email or v_confirmed_at is null then
    raise exception 'Email phải được xác minh trước khi Chủ đầu tư phê duyệt' using errcode = '42501';
  end if;
  if exists(select 1 from public.platform_admins where user_id=v_invite.user_id) then
    raise exception 'Tài khoản đã có quyền Super Admin' using errcode = '23505';
  end if;
  if coalesce(array_length(p_permission_codes,1),0) = 0 then
    raise exception 'Phải cấp ít nhất một quyền phân hệ trước khi phê duyệt tài khoản' using errcode = '22023';
  end if;
  if coalesce(array_length(p_permission_codes,1),0) > 20
     or exists(select 1 from unnest(coalesce(p_permission_codes,'{}'::text[])) x
               where not exists(select 1 from public.platform_admin_permission_catalog c where c.permission_code=x and c.module_code <> 'SA08')) then
    raise exception 'Danh sách quyền có mã không hợp lệ' using errcode = '22023';
  end if;
  insert into public.platform_admins(user_id) values(v_invite.user_id);
  insert into public.platform_admin_permissions(user_id,permission_code,granted_by)
  select v_invite.user_id,x,auth.uid()
  from (select distinct unnest(coalesce(p_permission_codes,'{}'::text[])) x) q;
  update public.platform_admin_invites
    set status='approved',approved_by=auth.uid(),approved_at=now()
  where id=p_invite_id;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'approve','platform_admins',v_invite.user_id::text,
    jsonb_build_object('email',v_invite.email,'permissions',coalesce(p_permission_codes,'{}'::text[])));
  return v_invite.user_id;
end;
$$;

create or replace function public.platform_admin_permissions_set(p_user_id uuid,p_permission_codes text[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được cấp hoặc sửa quyền Super Admin' using errcode = '42501';
  end if;
  if p_user_id is null
     or exists(select 1 from public.platform_owner po
               where p_user_id=coalesce(po.user_id,(select au.id from auth.users au where lower(au.email)=po.owner_email limit 1)))
     or not exists(select 1 from public.platform_admins where user_id=p_user_id) then
    raise exception 'Không thể cấp quyền cho tài khoản này' using errcode = '42501';
  end if;
  if coalesce(array_length(p_permission_codes,1),0) > 20
     or exists(select 1 from unnest(coalesce(p_permission_codes,'{}'::text[])) x
               where not exists(select 1 from public.platform_admin_permission_catalog c where c.permission_code=x and c.module_code <> 'SA08')) then
    raise exception 'Danh sách quyền có mã không hợp lệ' using errcode = '22023';
  end if;
  delete from public.platform_admin_permissions where user_id=p_user_id;
  insert into public.platform_admin_permissions(user_id,permission_code,granted_by)
  select p_user_id,x,auth.uid()
  from (select distinct unnest(coalesce(p_permission_codes,'{}'::text[])) x) q;
  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'update','platform_admin_permissions',p_user_id::text,
    jsonb_build_object('permissions',coalesce(p_permission_codes,'{}'::text[])));
end;
$$;

create or replace function public.platform_admin_permissions_list(p_user_id uuid)
returns table(permission_code text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not app.is_platform_owner() then
    raise exception 'Chỉ Chủ đầu tư được xem phân quyền tài khoản Super Admin' using errcode = '42501';
  end if;
  return query select pap.permission_code from public.platform_admin_permissions pap
  where pap.user_id=p_user_id order by pap.permission_code;
end;
$$;

-- Apply the same delegated permissions to direct RLS reads/writes, not only RPC guards.
drop policy if exists tenants_select on public.tenants;
create policy tenants_select on public.tenants for select to authenticated
  using (id = app.current_tenant_id() or app.has_platform_admin_permission('SA02.view'));

drop policy if exists infra_categories_select on app.infrastructure_categories;
create policy infra_categories_select on app.infrastructure_categories for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));
drop policy if exists infra_components_select on app.infrastructure_components;
create policy infra_components_select on app.infrastructure_components for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));
drop policy if exists infra_health_select on app.infrastructure_health_checks;
create policy infra_health_select on app.infrastructure_health_checks for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));
drop policy if exists infra_providers_select on app.infrastructure_providers;
create policy infra_providers_select on app.infrastructure_providers for select to authenticated
  using (app.has_platform_admin_permission('SA05.view'));

drop policy if exists migration_job_assets_select on app.migration_job_assets;
create policy migration_job_assets_select on app.migration_job_assets for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));
drop policy if exists migration_job_tenants_select on app.migration_job_tenants;
create policy migration_job_tenants_select on app.migration_job_tenants for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));
drop policy if exists migration_jobs_select on app.migration_jobs;
create policy migration_jobs_select on app.migration_jobs for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));
drop policy if exists migration_steps_select on app.migration_steps;
create policy migration_steps_select on app.migration_steps for select to authenticated
  using (app.has_platform_admin_permission('SA07.view'));

drop policy if exists provider_credentials_platform_select on app.provider_credentials;
create policy provider_credentials_platform_select on app.provider_credentials for select to authenticated
  using (tenant_id is null and app.has_platform_admin_permission('SA05.view'));
drop policy if exists provider_credentials_platform_insert on app.provider_credentials;
create policy provider_credentials_platform_insert on app.provider_credentials for insert to authenticated
  with check (tenant_id is null and app.has_platform_admin_permission('SA05.manage'));
drop policy if exists provider_credentials_platform_update on app.provider_credentials;
create policy provider_credentials_platform_update on app.provider_credentials for update to authenticated
  using (tenant_id is null and app.has_platform_admin_permission('SA05.manage'))
  with check (tenant_id is null and app.has_platform_admin_permission('SA05.manage'));
drop policy if exists provider_credentials_platform_delete on app.provider_credentials;
create policy provider_credentials_platform_delete on app.provider_credentials for delete to authenticated
  using (tenant_id is null and app.has_platform_admin_permission('SA05.manage'));

-- Route every existing platform RPC guard through an explicit module permission.
-- The owner always bypasses delegated permissions. Account-management functions
-- remain owner-only; no secondary account can list, lock, or administer peers.
do $$
declare
  r record;
  v_guard text;
  v_definition text;
  v_changed integer := 0;
begin
  for r in
    select n.nspname,p.proname,p.oid,pg_get_functiondef(p.oid) as definition
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','app') and p.prokind='f'
      and pg_get_functiondef(p.oid) like '%app.is_platform_admin()%'
      and not (n.nspname='app' and p.proname in ('is_platform_admin','has_platform_admin_permission','has_any_platform_admin_permission'))
      and not (n.nspname='public' and p.proname in ('my_account_context','platform_admin_my_permissions'))
  loop
    v_guard := case
      when r.proname in ('platform_admins_list','platform_lock_admin') then 'app.is_platform_owner()'
      when r.proname in ('platform_health_stats') then 'app.has_platform_admin_permission(''SA01.view'')'
      when r.proname in ('infrastructure_list','platform_infrastructure_list','platform_infrastructure_component_get',
                         'platform_storage_stats','platform_provider_secret_status',
                         'platform_self_heal_runs_list','platform_self_heal_settings_get') then 'app.has_platform_admin_permission(''SA05.view'')'
      when r.proname in ('migration_list_jobs','platform_migration_get_assets','platform_migration_get_steps',
                         'platform_migration_get_tenants','platform_migration_list_jobs') then 'app.has_platform_admin_permission(''SA07.view'')'
      when r.proname in ('platform_ai_model_registry_list','platform_tenant_gemini_models') then 'app.has_platform_admin_permission(''SA04.view'')'
      when r.proname in ('platform_audit_logs_list') then 'app.has_platform_admin_permission(''SA06.view'')'
      when r.proname in ('platform_write_audit') then 'app.has_any_platform_admin_permission()'
      when r.proname in ('platform_admins_list') then 'app.is_platform_owner()'
      when r.proname in ('platform_tenants','platform_tenants_admin_list') then 'app.has_platform_admin_permission(''SA02.view'')'
      when r.proname in ('platform_create_tenant','create_tenant') then 'app.has_platform_admin_permission(''SA02.manage'')'
      when r.proname in ('set_tenant_status','platform_tenant_subscription_set') then 'app.has_platform_admin_permission(''SA02.manage'')'
      when r.proname in ('platform_ai_model_registry_upsert','platform_set_tenant_gemini_models',
                         'platform_tenant_gemini_configure','platform_tenant_gemini_disconnect') then 'app.has_platform_admin_permission(''SA04.manage'')'
      when r.proname in ('platform_infrastructure_health_record','platform_infrastructure_provider_create',
                         'platform_infrastructure_provider_delete','platform_infrastructure_provider_update',
                         'platform_provider_secret_revoke','platform_provider_secret_set',
                         'platform_self_heal_run_now','platform_self_heal_settings_save','platform_self_heal_stop') then 'app.has_platform_admin_permission(''SA05.manage'')'
      when r.proname in ('migration_create_job','platform_migration_add_asset','platform_migration_add_tenant',
                         'platform_migration_create_job','platform_migration_update_step') then 'app.has_platform_admin_permission(''SA07.manage'')'
      else null
    end;

    if v_guard is null then
      raise exception 'Unmapped platform admin guard: %.%',r.nspname,r.proname;
    end if;
    v_definition := replace(r.definition,'app.is_platform_admin()',v_guard);
    if v_definition = r.definition then
      raise exception 'Could not rewrite platform admin guard: %.%',r.nspname,r.proname;
    end if;
    execute v_definition;
    v_changed := v_changed + 1;
  end loop;

  if v_changed < 40 then
    raise exception 'Expected to migrate all platform admin guards; only rewrote %',v_changed;
  end if;
end;
$$;

-- Account list, temporary lock/unlock and revocation are root-only even if a secondary has other module rights.
revoke execute on function public.platform_admin_accounts_list() from public, anon;
revoke execute on function public.platform_admin_account_revoke(uuid,text) from public, anon;
revoke execute on function public.platform_admin_account_lock(uuid,text) from public, anon;
revoke execute on function public.platform_admin_account_unlock(uuid,text) from public, anon;
revoke execute on function public.platform_admin_account_revoke(uuid,text) from public, anon;
grant execute on function public.platform_admin_account_revoke(uuid,text) to authenticated, service_role;
revoke execute on function public.platform_admin_permission_catalog_list() from public, anon;
revoke execute on function public.platform_admin_my_permissions() from public, anon;
revoke execute on function public.platform_admin_invite_create(text) from public, anon;
revoke execute on function public.platform_admin_invite_attach(uuid,uuid,text) from public, anon;
revoke execute on function public.platform_admin_invites_list() from public, anon;
revoke execute on function public.platform_admin_approve_invite(uuid,text[]) from public, anon;
revoke execute on function public.platform_admin_invite_status_for_me() from public, anon;
revoke execute on function public.platform_admin_permissions_set(uuid,text[]) from public, anon;
revoke execute on function public.platform_admin_permissions_list(uuid) from public, anon;
grant execute on function public.platform_admin_accounts_list() to authenticated, service_role;
grant execute on function public.platform_admin_account_revoke(uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_account_lock(uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_account_unlock(uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_permission_catalog_list() to authenticated, service_role;
grant execute on function public.platform_admin_my_permissions() to authenticated, service_role;
grant execute on function public.platform_admin_invite_create(text) to authenticated, service_role;
grant execute on function public.platform_admin_invite_attach(uuid,uuid,text) to authenticated, service_role;
grant execute on function public.platform_admin_invites_list() to authenticated, service_role;
grant execute on function public.platform_admin_approve_invite(uuid,text[]) to authenticated, service_role;
grant execute on function public.platform_admin_invite_status_for_me() to authenticated, service_role;
grant execute on function public.platform_admin_permissions_set(uuid,text[]) to authenticated, service_role;
grant execute on function public.platform_admin_permissions_list(uuid) to authenticated, service_role;

commit;
