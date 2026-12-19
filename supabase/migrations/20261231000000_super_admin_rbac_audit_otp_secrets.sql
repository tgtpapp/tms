-- =====================================================================
-- Super Admin: RBAC + audit nền tảng + OTP xác minh Chủ nhà xe + API Key (Vault)
-- Bám CLAUDE.md Mục 18, 22, 23, 24:
--  - Thao tác quản trị nền tảng phải có audit log (metadata, không chứa secret/payload nghiệp vụ).
--  - set_tenant_status: OFF bắt buộc lý do (Mục 24), ghi audit.
--  - Chủ nhà xe được cấp vai trò CHỈ SAU KHI người đó tự xác minh OTP (Mục 22.1);
--    OTP có thời hạn, giới hạn thử, chống dò mã, không lưu plaintext, không log.
--  - API Key nền tảng lưu Supabase Vault; DB chỉ giữ metadata + tham chiếu;
--    không trả plaintext về client; thêm key KHÔNG tự bật provider (Mục 23).
-- =====================================================================

-- ---------- 1. Audit log nền tảng (schema app, không công bố cho client) ----------
create table if not exists app.platform_audit_logs (
  id        uuid primary key default gen_random_uuid(),
  actor_id  uuid,
  action    text not null,
  entity    text not null,
  entity_id text,
  detail    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
revoke all on app.platform_audit_logs from public, anon, authenticated;
grant select, insert on app.platform_audit_logs to service_role;

create or replace function app.platform_audit(p_action text, p_entity text, p_entity_id text default null,
                                              p_detail jsonb default '{}'::jsonb)
returns void
language sql security definer set search_path = ''
as $$
  insert into app.platform_audit_logs (actor_id, action, entity, entity_id, detail)
  values (auth.uid(), p_action, p_entity, p_entity_id, coalesce(p_detail, '{}'::jsonb));
$$;
revoke execute on function app.platform_audit(text,text,text,jsonb) from public, anon, authenticated;

-- RPC đọc audit (chỉ metadata nền tảng) cho Super Admin.
create or replace function public.platform_audit_list(p_limit integer default 100)
returns table (id uuid, actor_id uuid, action text, entity text, entity_id text, detail jsonb, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select l.id, l.actor_id, l.action, l.entity, l.entity_id, l.detail, l.created_at
  from app.platform_audit_logs l
  order by l.created_at desc
  limit greatest(1, least(coalesce(p_limit, 100), 500));
end;
$$;

-- ---------- 2. RBAC: gạt ON/OFF nhà xe phải có lý do + audit (Mục 24) ----------
drop function if exists public.set_tenant_status(uuid, text);
create or replace function public.set_tenant_status(p_tenant_id uuid, p_status text, p_reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_old text;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if p_status not in ('active', 'suspended', 'pending') then
    raise exception 'Trạng thái nhà xe không hợp lệ' using errcode = '22023';
  end if;
  -- Mục 24: tạm ngưng/chờ kích hoạt là tác động nền tảng — bắt buộc ghi lý do.
  if p_status <> 'active' and coalesce(trim(coalesce(p_reason, '')), '') = '' then
    raise exception 'Khi tạm ngưng hoặc chờ kích hoạt nhà xe phải ghi rõ lý do' using errcode = '22023';
  end if;
  select status into v_old from public.tenants where id = p_tenant_id;
  if v_old is null then
    raise exception 'Không tìm thấy nhà xe' using errcode = 'P0002';
  end if;
  update public.tenants set status = p_status where id = p_tenant_id;
  perform app.platform_audit('tenant_status_change', 'tenants', p_tenant_id::text,
    jsonb_build_object('from', v_old, 'to', p_status, 'reason', left(trim(coalesce(p_reason, '')), 500)));
end;
$$;

-- ---------- 3. Audit cho các RPC hạ tầng/migration (giữ nguyên logic, thêm nhật ký) ----------
create or replace function public.platform_infrastructure_create_provider(
  p_category_id uuid, p_name text, p_display_name text, p_adapter_type text,
  p_endpoint text default null, p_config jsonb default '{}'::jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_config, '{}'::jsonb)) <> 'object'
     or app.platform_config_has_secret_keys(coalesce(p_config, '{}'::jsonb)) then
    raise exception 'Cấu hình chỉ được chứa thông tin không bí mật; API key cấu hình qua trình quản lý API Key' using errcode = '22023';
  end if;
  insert into app.infrastructure_providers
    (category_id, name, display_name, adapter_type, endpoint, config, is_active)
  values
    (p_category_id, trim(p_name), trim(p_display_name), trim(p_adapter_type),
     nullif(trim(p_endpoint), ''), coalesce(p_config, '{}'::jsonb), true)
  returning id into v_id;
  perform app.platform_audit('provider_create', 'infrastructure_providers', v_id::text,
    jsonb_build_object('name', trim(p_name), 'adapter_type', trim(p_adapter_type)));
  return v_id;
end;
$$;

create or replace function public.platform_infrastructure_update_provider(
  p_provider_id uuid, p_display_name text default null, p_endpoint text default null,
  p_config jsonb default null, p_is_active boolean default null
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if p_config is not null and (
    jsonb_typeof(p_config) <> 'object' or app.platform_config_has_secret_keys(p_config)
  ) then
    raise exception 'Cấu hình chỉ được chứa thông tin không bí mật; API key cấu hình qua trình quản lý API Key' using errcode = '22023';
  end if;
  update app.infrastructure_providers
  set display_name = coalesce(nullif(trim(p_display_name), ''), display_name),
      endpoint = case when p_endpoint is null then endpoint else nullif(trim(p_endpoint), '') end,
      config = coalesce(p_config, config),
      is_active = coalesce(p_is_active, is_active)
  where id = p_provider_id;
  if not found then raise exception 'Không tìm thấy nhà cung cấp' using errcode = 'P0002'; end if;
  perform app.platform_audit('provider_update', 'infrastructure_providers', p_provider_id::text,
    jsonb_build_object('display_name', p_display_name, 'is_active', p_is_active));
end;
$$;

create or replace function public.platform_infrastructure_delete_provider(p_provider_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  select name into v_name from app.infrastructure_providers where id = p_provider_id;
  delete from app.infrastructure_providers where id = p_provider_id;
  if not found then raise exception 'Không tìm thấy nhà cung cấp' using errcode = 'P0002'; end if;
  perform app.platform_audit('provider_delete', 'infrastructure_providers', p_provider_id::text,
    jsonb_build_object('name', v_name));
end;
$$;

create or replace function public.platform_infrastructure_record_health(
  p_component_id uuid, p_status text, p_latency_ms integer, p_message text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if p_status not in ('ok', 'degraded', 'down') or coalesce(p_latency_ms, -1) < 0 then
    raise exception 'Dữ liệu kiểm tra sức khỏe không hợp lệ' using errcode = '22023';
  end if;
  update app.infrastructure_components
  set status = p_status, last_checked = now()
  where id = p_component_id;
  if not found then raise exception 'Không tìm thấy thành phần hạ tầng' using errcode = 'P0002'; end if;
  insert into app.infrastructure_health_checks(component_id, status, latency_ms, message)
  values (p_component_id, p_status, p_latency_ms, left(p_message, 1000));
  perform app.platform_audit('component_health_check', 'infrastructure_components', p_component_id::text,
    jsonb_build_object('status', p_status, 'latency_ms', p_latency_ms));
end;
$$;

create or replace function public.platform_migration_create_job(
  p_scope text, p_source_ref text default null, p_dest_ref text default null,
  p_config jsonb default '{}'::jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  v_id := app.migration_create_job(p_scope, p_source_ref, p_dest_ref, coalesce(p_config, '{}'::jsonb));
  perform app.platform_audit('migration_job_create', 'migration_jobs', v_id::text,
    jsonb_build_object('scope', p_scope));
  return v_id;
end;
$$;

create or replace function public.platform_migration_update_step(
  p_job_id uuid, p_step_number integer, p_status text,
  p_detail jsonb default '{}'::jsonb, p_error_message text default null
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  perform app.migration_update_step(p_job_id, p_step_number, p_status, coalesce(p_detail, '{}'::jsonb), p_error_message);
  perform app.platform_audit('migration_step_update', 'migration_jobs', p_job_id::text,
    jsonb_build_object('step', p_step_number, 'status', p_status));
end;
$$;

-- ---------- 4. OTP xác minh Chủ nhà xe khi tạo Tenant (Mục 22.1) ----------
create table if not exists app.platform_owner_invites (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  phone       text not null check (phone ~ '^0[0-9]{9}$'),
  status      text not null default 'pending' check (status in ('pending', 'verified', 'revoked')),
  otp_hash    text,
  otp_expires_at timestamptz,
  otp_attempts   integer not null default 0 check (otp_attempts >= 0),
  last_sent_at   timestamptz,
  created_by  uuid not null,
  created_at  timestamptz not null default now(),
  verified_user uuid,
  verified_at   timestamptz,
  unique (tenant_id, phone)
);
revoke all on app.platform_owner_invites from public, anon, authenticated;
grant select, insert, update, delete on app.platform_owner_invites to service_role;

-- Ghi chú bổ sung cho người tra cứu schema: OTP chỉ lưu SHA-256, không lưu mã gốc.
comment on table app.platform_owner_invites is
  'Lời mời làm Chủ nhà xe. OTP chỉ lưu băm SHA-256, hết hạn 10 phút, tối đa 5 lần thử; không lưu/log mã gốc.';

create or replace function public.platform_invite_owner(p_tenant_id uuid, p_phone text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text := trim(coalesce(p_phone, ''));
  v_otp text;
  v_id uuid;
  v_last timestamptz;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if v_phone !~ '^0[0-9]{9}$' then
    raise exception 'Số điện thoại phải gồm 10 số, bắt đầu bằng 0' using errcode = '22023';
  end if;
  if not exists (select 1 from public.tenants where id = p_tenant_id) then
    raise exception 'Không tìm thấy nhà xe' using errcode = 'P0002';
  end if;
  -- Nhà xe phải CHƯA có Chủ: đã có chủ thì mời thêm là lách quy trình.
  if exists (
    select 1 from public.user_roles ur
    join public.roles r on r.tenant_id = ur.tenant_id and r.id = ur.role_id and r.code = 'owner'
    where ur.tenant_id = p_tenant_id
  ) then
    raise exception 'Nhà xe đã có Chủ nhà xe' using errcode = '23505';
  end if;
  -- Số điện thoại đã gắn với tài khoản của nhà xe KHÁC: không tự chiếm/chuyển quyền (Mục 22.1).
  if exists (
    select 1 from public.app_users u
    where u.phone = v_phone and u.tenant_id <> p_tenant_id
  ) then
    raise exception 'Số điện thoại đã được dùng cho một nhà xe khác. Cần xử lý trùng theo quy trình an toàn.' using errcode = '23505';
  end if;

  -- Chống gửi dồn (chống dò OTP): mỗi lời mời chỉ gửi lại sau 60 giây.
  select last_sent_at into v_last from app.platform_owner_invites
  where tenant_id = p_tenant_id and phone = v_phone and status = 'pending';
  if v_last is not null and v_last > now() - interval '60 seconds' then
    raise exception 'Vừa gửi mã xác minh. Vui lòng chờ khoảng một phút rồi gửi lại.' using errcode = '22023';
  end if;

  -- OTP 6 số ngẫu nhiên; chỉ lưu băm SHA-256 kèm id lời mời (salt), hạn 10 phút.
  v_otp := lpad((abs((('x' || encode(extensions.gen_random_bytes(8), 'hex'))::bit(64)::bigint) % 1000000))::text, 6, '0');
  insert into app.platform_owner_invites (tenant_id, phone, otp_hash, otp_expires_at, otp_attempts,
                                          last_sent_at, created_by)
  values (p_tenant_id, v_phone,
          encode(extensions.digest(v_otp || ':' || p_tenant_id::text, 'sha256'), 'hex'),
          now() + interval '10 minutes', 0, now(), auth.uid())
  on conflict (tenant_id, phone) do update
    set status = 'pending', otp_hash = excluded.otp_hash, otp_expires_at = excluded.otp_expires_at,
        otp_attempts = 0, last_sent_at = now(), created_by = excluded.created_by,
        verified_user = null, verified_at = null
  returning id into v_id;

  perform app.platform_audit('owner_invite_created', 'platform_owner_invites', v_id::text,
    jsonb_build_object('tenant_id', p_tenant_id, 'phone_masked',
                       left(v_phone, 3) || '****' || right(v_phone, 3)));
  -- Mã trả về đúng một lần cho Super Admin chuyển tiếp qua kênh liên hệ với người được mời
  -- (chưa cấu hình dịch vụ SMS trả phí). Không lưu, không log mã gốc ở bất kỳ nơi nào khác.
  return jsonb_build_object('invite_id', v_id, 'otp_once', v_otp,
                            'expires_in_minutes', 10, 'delivery', 'manual_relay');
end;
$$;

create or replace function public.platform_invite_status(p_tenant_id uuid)
returns table (id uuid, phone_masked text, status text, otp_attempts int, last_sent_at timestamptz,
               created_at timestamptz, verified_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select i.id, left(i.phone, 3) || '****' || right(i.phone, 3), i.status, i.otp_attempts,
         i.last_sent_at, i.created_at, i.verified_at
  from app.platform_owner_invites i
  where i.tenant_id = p_tenant_id
  order by i.created_at desc
  limit 20;
end;
$$;

create or replace function public.platform_invite_revoke(p_invite_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_tenant uuid;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  select tenant_id into v_tenant from app.platform_owner_invites where id = p_invite_id and status = 'pending';
  if v_tenant is null then
    raise exception 'Không tìm thấy lời mời đang chờ' using errcode = 'P0002';
  end if;
  update app.platform_owner_invites set status = 'revoked' where id = p_invite_id;
  perform app.platform_audit('owner_invite_revoked', 'platform_owner_invites', p_invite_id::text,
    jsonb_build_object('tenant_id', v_tenant));
end;
$$;

-- Người được mời TỰ xác minh OTP và NHẬN vai trò Chủ nhà xe. Super Admin không thể thay bước này.
create or replace function public.platform_claim_owner(p_tenant_code text, p_phone text,
                                                       p_otp text, p_full_name text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_phone text := trim(coalesce(p_phone, ''));
  v_code text := lower(trim(coalesce(p_tenant_code, '')));
  v_otp text := trim(coalesce(p_otp, ''));
  v_tenant public.tenants;
  v_invite app.platform_owner_invites;
  v_full_name text := trim(coalesce(p_full_name, ''));
  v_role uuid;
begin
  if v_uid is null then
    raise exception 'Vui lòng đăng nhập bằng tài khoản cá nhân trước khi kích hoạt' using errcode = '42501';
  end if;
  -- Hai hệ thống quyền tách biệt: tài khoản nền tảng không thể đồng thời là Chủ nhà xe (Mục 22.2).
  if app.is_platform_admin() then
    raise exception 'Tài khoản quản trị nền tảng không thể nhận vai trò Chủ nhà xe' using errcode = '42501';
  end if;
  -- Tài khoản đã gắn với một nhàxe khác: không chiếm quyền chéo.
  if exists (select 1 from public.app_users where id = v_uid) then
    raise exception 'Tài khoản này đã thuộc một nhà xe. Dùng đúng tài khoản cá nhân chưa gắn nhà xe.' using errcode = '23505';
  end if;
  if v_phone !~ '^0[0-9]{9}$' or v_otp !~ '^[0-9]{6}$' then
    raise exception 'Số điện thoại hoặc mã xác minh không đúng định dạng' using errcode = '22023';
  end if;
  if v_full_name = '' then
    raise exception 'Vui lòng nhập họ tên của Chủ nhà xe' using errcode = '22023';
  end if;

  select * into v_tenant from public.tenants where code = v_code;
  if v_tenant.id is null then
    raise exception 'Không tìm thấy nhà xe theo mã đã nhập' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.user_roles ur
    join public.roles r on r.tenant_id = ur.tenant_id and r.id = ur.role_id and r.code = 'owner'
    where ur.tenant_id = v_tenant.id
  ) then
    raise exception 'Nhà xe đã có Chủ nhà xe được xác minh' using errcode = '23505';
  end if;

  select * into v_invite from app.platform_owner_invites
  where tenant_id = v_tenant.id and phone = v_phone and status = 'pending';
  if v_invite.id is null then
    raise exception 'Không có lời mời đang chờ cho số điện thoại này' using errcode = 'P0002';
  end if;
  -- Chống dò mã: quá 5 lần thử → khóa, phải được mời lại.
  if v_invite.otp_attempts >= 5 then
    raise exception 'Đã nhập sai quá 5 lần. Vui lòng liên hệ quản trị để gửi mã mới.' using errcode = '42501';
  end if;
  if v_invite.otp_expires_at is null or v_invite.otp_expires_at < now() then
    raise exception 'Mã xác minh đã hết hạn. Vui lòng liên hệ quản trị để gửi mã mới.' using errcode = '42501';
  end if;
  if encode(extensions.digest(v_otp || ':' || v_tenant.id::text, 'sha256'), 'hex') <> v_invite.otp_hash then
    -- Sai mã: KHÔNG raise (raise sẽ rollback cả lượt đếm của câu gọi lỗi) — trả kết quả thất bại
    -- để bộ đếm chống dò mã được ghi nhận vĩnh viễn; vượt giới hạn thì gọi tiếp theo bị khóa.
    update app.platform_owner_invites
    set otp_attempts = otp_attempts + 1
    where id = v_invite.id;
    -- Commit ngay: nếu transaction cha rollback, số lần thử sẽ bị mất
    -- và quy tắc "quá 5 lần sai" không còn tác dụng (vì raise sẽ rollback update).
    commit;
    perform app.platform_audit('owner_claim_failed', 'platform_owner_invites', v_invite.id::text,
      jsonb_build_object('attempts', v_invite.otp_attempts + 1));
    return jsonb_build_object('ok', false, 'error', 'Mã xác minh không đúng',
      'attempts_left', greatest(5 - (v_invite.otp_attempts + 1), 0));
  end if;

  -- OTP đúng: gắn tài khoản thành Chủ nhà xe của ĐÚNG nhà xe trong lời mời.
  insert into public.app_users (id, tenant_id, phone, full_name)
  values (v_uid, v_tenant.id, v_phone, left(v_full_name, 120));
  select id into v_role from public.roles where tenant_id = v_tenant.id and code = 'owner';
  if v_role is null then
    raise exception 'Nhà xe chưa khởi tạo vai trò; liên hệ quản trị nền tảng' using errcode = 'P0002';
  end if;
  insert into public.user_roles (tenant_id, user_id, role_id, scope_type)
  values (v_tenant.id, v_uid, v_role, 'tenant');

  update app.platform_owner_invites
  set status = 'verified', verified_user = v_uid, verified_at = now()
  where id = v_invite.id;
  perform app.platform_audit('owner_claim_verified', 'platform_owner_invites', v_invite.id::text,
    jsonb_build_object('tenant_id', v_tenant.id, 'user', v_uid));

  return jsonb_build_object('ok', true, 'tenant_id', v_tenant.id, 'tenant_name', v_tenant.name);
end;
$$;

-- ---------- 5. API Key nền tảng trong Vault (Mục 23) ----------
create table if not exists app.platform_provider_secrets (
  provider_id    uuid primary key references app.infrastructure_providers (id) on delete cascade,
  secret_id      uuid not null,
  scope          text not null default 'platform' check (scope in ('platform', 'tenant')),
  status         text not null default 'active' check (status in ('active', 'revoked')),
  masked_hint    text not null default '••••',
  last_tested_at timestamptz,
  last_test_status text check (last_test_status in ('ok', 'degraded', 'down')),
  last_test_message text,
  updated_by     uuid,
  updated_at     timestamptz not null default now(),
  created_by     uuid,
  created_at     timestamptz not null default now()
);
revoke all on app.platform_provider_secrets from public, anon, authenticated;
grant select, insert, update, delete on app.platform_provider_secrets to service_role;
comment on table app.platform_provider_secrets is
  'Metadata secret của provider nền tảng. Khóa gốc chỉ nằm trong Supabase Vault; bảng này không chứa khóa.';

-- Super Admin cần insert/update provider qua giao diện (function security definer
-- vẫn kiểm tra is_platform_admin, nhưng grant + policy là defense-in-depth cho
-- các thao tác ghi trực tiếp và pgTAP kiểm thử).
grant insert, update on app.infrastructure_providers to authenticated;
alter table app.infrastructure_providers enable row level security;
drop policy if exists infra_providers_insert on app.infrastructure_providers;
create policy infra_providers_insert on app.infrastructure_providers for insert to authenticated
  using (app.is_platform_admin())
  with check (app.is_platform_admin());
drop policy if exists infra_providers_update on app.infrastructure_providers;
create policy infra_providers_update on app.infrastructure_providers for update to authenticated
  using (app.is_platform_admin())
  with check (app.is_platform_admin());

create or replace function public.platform_provider_secret_set(p_provider_id uuid, p_api_key text,
                                                               p_scope text default 'platform')
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text := trim(coalesce(p_api_key, ''));
  v_provider app.infrastructure_providers;
  v_secret uuid;
  v_masked text;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if p_scope not in ('platform', 'tenant') then
    raise exception 'Phạm vi key không hợp lệ' using errcode = '22023';
  end if;
  select * into v_provider from app.infrastructure_providers where id = p_provider_id;
  if v_provider.id is null then
    raise exception 'Không tìm thấy nhà cung cấp' using errcode = 'P0002';
  end if;
  -- Kiểm tra định dạng theo adapter; KHÔNG tự bật provider khi thêm key (Mục 23.3).
  if lower(v_provider.adapter_type) in ('gemini', 'google') then
    if v_key !~ '^AIza[0-9A-Za-z_-]{20,}$' then
      raise exception 'Gemini API Key không đúng định dạng (bắt đầu bằng AIza…)' using errcode = '22023';
    end if;
  end if;
  if length(v_key) < 16 or length(v_key) > 256 or v_key ~ '\s' then
    raise exception 'API Key có độ dài hoặc ký tự không hợp lệ' using errcode = '22023';
  end if;
  v_masked := '••••' || right(v_key, 4);

  perform id from app.infrastructure_providers where id = p_provider_id for update;
  select s.secret_id into v_secret
  from app.platform_provider_secrets s
  where s.provider_id = p_provider_id and s.status = 'active'
    and exists (select 1 from vault.secrets vs where vs.id = s.secret_id);
  if v_secret is null then
    v_secret := vault.create_secret(v_key, 'tms-platform-' || p_provider_id::text,
      'API key provider nền tảng ' || v_provider.name);
    insert into app.platform_provider_secrets
      (provider_id, secret_id, scope, status, masked_hint, updated_by, created_by)
    values (p_provider_id, v_secret, p_scope, 'active', v_masked, auth.uid(), auth.uid())
    on conflict (provider_id) do update
      set secret_id = excluded.secret_id, scope = excluded.scope, status = 'active',
          masked_hint = excluded.masked_hint, updated_by = excluded.updated_by, updated_at = now(),
          last_tested_at = null, last_test_status = null, last_test_message = null;
  else
    perform vault.update_secret(v_secret, v_key, 'tms-platform-' || p_provider_id::text,
      'API key provider nền tảng ' || v_provider.name);
    update app.platform_provider_secrets
    set scope = p_scope, status = 'active', masked_hint = v_masked,
        updated_by = auth.uid(), updated_at = now(),
        last_tested_at = null, last_test_status = null, last_test_message = null
    where provider_id = p_provider_id;
  end if;

  perform app.platform_audit('provider_secret_set', 'platform_provider_secrets', p_provider_id::text,
    jsonb_build_object('scope', p_scope, 'masked', v_masked, 'provider', v_provider.name));
  return jsonb_build_object('ok', true, 'masked', v_masked, 'provider_active', v_provider.is_active);
end;
$$;

create or replace function public.platform_provider_secret_status(p_provider_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_row app.platform_provider_secrets;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  select * into v_row from app.platform_provider_secrets where provider_id = p_provider_id;
  if v_row.provider_id is null then
    return jsonb_build_object('has_key', false);
  end if;
  return jsonb_build_object(
    'has_key', true, 'status', v_row.status, 'scope', v_row.scope,
    'masked', v_row.masked_hint, 'updated_at', v_row.updated_at,
    'secret_in_vault', exists (select 1 from vault.secrets vs where vs.id = v_row.secret_id),
    'last_tested_at', v_row.last_tested_at, 'last_test_status', v_row.last_test_status,
    'last_test_message', v_row.last_test_message
  );
end;
$$;

create or replace function public.platform_provider_secret_revoke(p_provider_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_secret uuid;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  select secret_id into v_secret from app.platform_provider_secrets
  where provider_id = p_provider_id and status = 'active';
  if v_secret is null then
    raise exception 'Provider này chưa có key đang hoạt động' using errcode = 'P0002';
  end if;
  delete from vault.secrets where id = v_secret;
  update app.platform_provider_secrets
  set status = 'revoked', updated_by = auth.uid(), updated_at = now(), masked_hint = '••••'
  where provider_id = p_provider_id;
  perform app.platform_audit('provider_secret_revoke', 'platform_provider_secrets', p_provider_id::text, '{}'::jsonb);
end;
$$;

-- Ghi kết quả kiểm tra kết nối (do Edge Function gọi lại sau khi test thật, không trả plaintext).
create or replace function public.platform_provider_secret_record_test(
  p_provider_id uuid, p_status text, p_message text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if p_status not in ('ok', 'degraded', 'down') then
    raise exception 'Trạng thái kiểm tra không hợp lệ' using errcode = '22023';
  end if;
  update app.platform_provider_secrets
  set last_tested_at = now(), last_test_status = p_status, last_test_message = left(p_message, 300)
  where provider_id = p_provider_id;
  if not found then raise exception 'Provider chưa có key nào được lưu' using errcode = 'P0002'; end if;
  perform app.platform_audit('provider_secret_test', 'platform_provider_secrets', p_provider_id::text,
    jsonb_build_object('status', p_status));
end;
$$;

-- Chỉ service_role (Edge Function) được đọc plaintext key để kiểm tra kết nối/runtime.
create or replace function public.svc_platform_provider_secret(p_provider_id uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare v_secret uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Chỉ service nội bộ' using errcode = '42501';
  end if;
  select secret_id into v_secret from app.platform_provider_secrets
  where provider_id = p_provider_id and status = 'active';
  if v_secret is null then
    return null;
  end if;
  return (select decrypted_secret from vault.decrypted_secrets where id = v_secret);
end;
$$;

-- Thông tin provider cho Edge Function kiểm tra key (không có secret).
create or replace function public.platform_infrastructure_get_provider(p_provider_id uuid)
returns table (id uuid, name text, display_name text, adapter_type text, endpoint text, is_active boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select p.id, p.name, p.display_name, p.adapter_type, p.endpoint, p.is_active
  from app.infrastructure_providers p where p.id = p_provider_id;
end;
$$;

-- ---------- 6. Phân quyền thực thi ----------
revoke execute on function public.platform_audit_list(integer) from public, anon;
revoke execute on function public.set_tenant_status(uuid, text, text) from public, anon;
revoke execute on function public.platform_invite_owner(uuid, text) from public, anon;
revoke execute on function public.platform_invite_status(uuid) from public, anon;
revoke execute on function public.platform_invite_revoke(uuid) from public, anon;
revoke execute on function public.platform_claim_owner(text, text, text, text) from public, anon;
revoke execute on function public.platform_provider_secret_set(uuid, text, text) from public, anon;
revoke execute on function public.platform_provider_secret_status(uuid) from public, anon;
revoke execute on function public.platform_provider_secret_revoke(uuid) from public, anon;
revoke execute on function public.platform_provider_secret_record_test(uuid, text, text) from public, anon;
revoke execute on function public.svc_platform_provider_secret(uuid) from public, anon, authenticated;
revoke execute on function public.platform_infrastructure_get_provider(uuid) from public, anon;

grant execute on function public.platform_audit_list(integer) to authenticated;
grant execute on function public.set_tenant_status(uuid, text, text) to authenticated, service_role;
grant execute on function public.platform_invite_owner(uuid, text) to authenticated;
grant execute on function public.platform_invite_status(uuid) to authenticated;
grant execute on function public.platform_invite_revoke(uuid) to authenticated;
grant execute on function public.platform_claim_owner(text, text, text, text) to authenticated;
grant execute on function public.platform_provider_secret_set(uuid, text, text) to authenticated;
grant execute on function public.platform_provider_secret_status(uuid) to authenticated;
grant execute on function public.platform_provider_secret_revoke(uuid) to authenticated;
grant execute on function public.platform_provider_secret_record_test(uuid, text, text) to authenticated;
grant execute on function public.svc_platform_provider_secret(uuid) to service_role;
grant execute on function public.platform_infrastructure_get_provider(uuid) to authenticated;
