-- =====================================================================
-- Super Admin: enforce ON/OFF nhà xe (PHẦN II.3)
-- ---------------------------------------------------------------------
-- - Công tắc riêng mỗi tenant: tenants.status (active/suspended/pending)
--   + gói dịch vụ (subscription) + provider AI — ba trạng thái độc lập.
-- - OFF chặn đăng nhập mới + chặn request backend (không chỉ ẩn giao diện).
-- - Phiên đang tồn tại: xử lý an toàn — phiên vẫn tồn tại nhưng mọi request
--   backend bị chặn qua hàm kiểm tra (RLS/RPC); không cắt ngang giao dịch.
-- - set_tenant_status đã có audit + lý do bắt buộc (20261231000000).
-- =====================================================================

-- Hàm kiểm tra tổng hợp: tenant chỉ "hoạt động" khi trạng thái = active
-- VÀ gói dịch vụ đang active (trial/paid trong hạn).
create or replace function app.tenant_is_active(p_tenant_id uuid)
returns boolean
language sql stable as $$
  select (select status from public.tenants where id = p_tenant_id) = 'active'
     and coalesce(app.subscription_active(p_tenant_id), false);
$$;

-- Ba trạng thái độc lập cho frontend hiển thị rõ nguyên nhân không khả dụng.
create or replace function app.tenant_status_detail(p_tenant_id uuid)
returns jsonb
language plpgsql stable as $$
declare
  v_tenant public.tenants;
  v_sub app.tenant_subscriptions;
begin
  select * into v_tenant from public.tenants where id = p_tenant_id;
  if v_tenant.id is null then
    return jsonb_build_object('ok', false, 'error', 'Không tìm thấy nhà xe');
  end if;
  select * into v_sub from app.tenant_subscriptions where tenant_id = p_tenant_id;

  return jsonb_build_object(
    'ok', true,
    'tenant_status', v_tenant.status,
    'subscription_status', coalesce(v_sub.status, 'none'),
    'subscription_expires_at', v_sub.expires_at,
    'subscription_plan', v_sub.plan_code,
    'active', v_tenant.status = 'active' and coalesce(app.subscription_active(p_tenant_id), false),
    'blocked_reason', case
      when v_tenant.status <> 'active' then 'Nhà xe đã tạm ngưng hoặc chờ kích hoạt'
      when coalesce(app.subscription_active(p_tenant_id), false) is false then 'Gói dịch vụ không còn hiệu lực'
      else null
    end
  );
end;
$$;

-- Chặn request backend: RLS trên bảng nghiệp vụ nhạy cảm mở rộng điều kiện
-- tenant phải đang hoạt động. Dữ liệu nhà xe bị tạm ngưng không được truy cập
-- qua RLS authenticated — trừ Super Admin (đã vượt qua RLS nền tảng).
-- app_users_select: giữ nguyên phạm vi nhưng thêm điều kiện tenant active.
alter policy app_users_select on public.app_users using (
  (id = (select auth.uid()))
  or ((tenant_id = app.current_tenant_id()) and app.can_read_user(id) and app.tenant_is_active(tenant_id))
);

-- Login chặn: RPC để frontend/EF kiểm tra trước khi cấp session.
create or replace function public.tenant_login_allowed(p_tenant_code text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant public.tenants;
begin
  select * into v_tenant from public.tenants where lower(code) = lower(trim(p_tenant_code));
  if v_tenant.id is null then
    raise exception 'Không tìm thấy nhà xe' using errcode = 'P0002';
  end if;
  if not app.tenant_is_active(v_tenant.id) then
    perform app.platform_audit('tenant_login_blocked', 'tenants', v_tenant.id::text,
      jsonb_build_object('reason', 'tenant_not_active'));
    raise exception 'Nhà xe hiện không hoạt động. Vui lòng liên hệ quản trị nền tảng.'
      using errcode = '42501';
  end if;
  return jsonb_build_object('ok', true, 'tenant_id', v_tenant.id, 'tenant_name', v_tenant.name);
end;
$$;

revoke execute on function public.tenant_login_allowed(text) from public, anon;
grant execute on function public.tenant_login_allowed(text) to authenticated, service_role;

-- Ba trạng thái độc lập: bật/tắt AI riêng của tenant (không phụ thuộc ON/OFF nhà xe).
-- infrastructure_providers.is_active = false → tenant không được dùng provider AI.
-- Provider nền tảng (platform scope) tách biệt khỏi provider riêng của tenant.
create or replace function public.tenant_ai_enabled(p_tenant_id uuid)
returns boolean
language sql stable as $$
  select exists (
    select 1 from app.infrastructure_providers
    where category_id = (select id from app.infrastructure_categories where code = 'ai_providers')
      and is_active
  )
  and exists (
    select 1 from app.infrastructure_providers ip
    join app.platform_provider_secrets s
      on s.provider_id = ip.id and s.tenant_id = p_tenant_id and s.status = 'active'
  );
$$;

comment on function app.tenant_is_active(uuid) is
  'Tenant chỉ hoạt động khi trạng thái active và gói dịch vụ đang trong hạn (PHẦN II.3).';
