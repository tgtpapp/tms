-- Khóa Gemini API riêng của từng nhà xe (cô lập theo tenant, mã hóa trong Supabase Vault).
-- - Bảng ứng dụng chỉ lưu UUID bí mật trong Vault + model; KHÔNG lưu khóa thô.
-- - Trình duyệt không đọc được bảng/bí mật: chỉ gọi RPC kiểm tra quyền `settings.edit` của đúng nhà xe.
-- - Máy chủ (Edge Function) đọc khóa bằng RPC riêng, chỉ service_role gọi được.
-- - Mọi lần kết nối / ngắt kết nối đều ghi nhật ký (không ghi khóa).

create table if not exists public.tenant_ai_connections (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  provider text not null default 'gemini' check (provider = 'gemini'),
  secret_id uuid not null,
  model text not null default 'gemini-2.5-flash',
  connected_by uuid,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.tenant_ai_connections is
  'Kết nối AI riêng của nhà xe. secret_id trỏ tới Supabase Vault; khóa thô không nằm trong bảng này.';

alter table public.tenant_ai_connections enable row level security;
-- Không mở bảng này cho trình duyệt: mọi thao tác đi qua RPC bên dưới.
revoke all on public.tenant_ai_connections from public, anon, authenticated;
grant select, insert, update, delete on public.tenant_ai_connections to service_role;

-- Quản lý kết nối: chỉ người có quyền sửa cấu hình của CHÍNH nhà xe (tenant lấy từ JWT, không nhận từ tham số).
create or replace function public.tenant_gemini_connection(
  p_action text,
  p_api_key text default null,
  p_model text default 'gemini-2.5-flash'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant_id();
  v_secret uuid;
  v_row public.tenant_ai_connections;
  v_model text := coalesce(nullif(trim(p_model), ''), 'gemini-2.5-flash');
begin
  if auth.uid() is null or v_tenant is null then
    raise exception 'Chưa đăng nhập hoặc không xác định được nhà xe' using errcode = '42501';
  end if;
  -- Đọc trạng thái: người dùng Hỏi AI cũng xem được (chỉ biết đã kết nối hay chưa, KHÔNG trả khóa).
  -- Ghi / ngắt kết nối: bắt buộc quyền sửa cấu hình nhà xe.
  if p_action = 'status' then
    if not (
      app.has_permission('settings.edit', null, null)
      or exists (select 1 from public.my_permissions() p where p.permission_code = 'ai.use')
    ) then
      raise exception 'Cần quyền “Sử dụng trợ lý AI” để xem trạng thái' using errcode = '42501';
    end if;
  elsif p_action not in ('save', 'disconnect') then
    raise exception 'Thao tác không hợp lệ' using errcode = '22023';
  elsif not app.has_permission('settings.edit', null, null) then
    raise exception 'Cần quyền “Sửa cấu hình nhà xe” để kết nối AI' using errcode = '42501';
  end if;

  if p_action = 'status' then
    -- Chỉ báo đã kết nối nếu bản ghi và secret trong Vault đều còn tồn tại.
    select c.* into v_row
      from public.tenant_ai_connections c
      join vault.decrypted_secrets s on s.id = c.secret_id
     where c.tenant_id = v_tenant;
    if v_row.tenant_id is null then
      return jsonb_build_object('connected', false);
    end if;
    return jsonb_build_object('connected', true, 'model', v_row.model, 'connected_at', v_row.connected_at);
  elsif p_action = 'save' then
    if p_api_key is null
       or length(trim(p_api_key)) < 20
       or length(trim(p_api_key)) > 256
       or trim(p_api_key) !~ '^AIza[0-9A-Za-z_-]+$' then
      raise exception 'Gemini API Key không đúng định dạng (bắt đầu bằng AIza…)' using errcode = '22023';
    end if;
    if v_model !~ '^gemini-[0-9A-Za-z.-]{1,80}$' then
      raise exception 'Tên model Gemini không hợp lệ' using errcode = '22023';
    end if;

    -- Khóa hàng nhà xe để hai yêu cầu lưu đồng thời không cùng tạo hai secret Vault
    -- rồi bỏ sót một secret mồ côi khi UPSERT tranh chấp.
    perform id from public.tenants where id = v_tenant for update;
    select c.secret_id into v_secret
      from public.tenant_ai_connections c
     where c.tenant_id = v_tenant
       and exists (select 1 from vault.decrypted_secrets s where s.id = c.secret_id);
    if v_secret is null then
      v_secret := vault.create_secret(trim(p_api_key), 'tms-gemini-' || v_tenant::text,
        'Gemini API key cho nhà xe ' || v_tenant::text);
      insert into public.tenant_ai_connections (tenant_id, secret_id, model, connected_by)
      values (v_tenant, v_secret, v_model, auth.uid())
      on conflict (tenant_id) do update
        set secret_id = excluded.secret_id, model = excluded.model,
            connected_by = excluded.connected_by, connected_at = now(), updated_at = now();
    else
      perform vault.update_secret(v_secret, trim(p_api_key), 'tms-gemini-' || v_tenant::text,
        'Gemini API key cho nhà xe ' || v_tenant::text);
      update public.tenant_ai_connections
         set model = v_model, connected_by = auth.uid(), updated_at = now()
       where tenant_id = v_tenant;
    end if;

    -- Nhật ký: chỉ ghi model, KHÔNG ghi khóa
    insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
    values (v_tenant, auth.uid(), 'tenant_gemini_connect', 'tenant_ai_connections', v_tenant::text,
            jsonb_build_object('model', v_model));

    return jsonb_build_object('connected', true, 'model', v_model);
  elsif p_action = 'disconnect' then
    select secret_id into v_secret from public.tenant_ai_connections where tenant_id = v_tenant;
    if v_secret is not null then
      delete from vault.secrets where id = v_secret;
      delete from public.tenant_ai_connections where tenant_id = v_tenant;
    end if;
    insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
    values (v_tenant, auth.uid(), 'tenant_gemini_disconnect', 'tenant_ai_connections', v_tenant::text, '{}'::jsonb);
    return jsonb_build_object('connected', false);
  else
    raise exception 'Thao tác không hợp lệ' using errcode = '22023';
  end if;
end;
$$;
revoke execute on function public.tenant_gemini_connection(text, text, text) from public, anon;
grant execute on function public.tenant_gemini_connection(text, text, text) to authenticated;

-- Chỉ máy chủ đọc khóa: service_role gọi trực tiếp, trình duyệt bị từ chối.
create or replace function public.svc_tenant_gemini_secret(p_tenant uuid)
returns table (api_key text, model text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- Kiểm tra theo vai trò thật của kết nối, không tin tham số từ client.
  if coalesce(current_setting('role', true), '') <> 'service_role'
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Chỉ máy chủ được đọc khóa Gemini của nhà xe' using errcode = '42501';
  end if;
  return query
    select s.decrypted_secret, c.model
      from public.tenant_ai_connections c
      join vault.decrypted_secrets s on s.id = c.secret_id
     where c.tenant_id = p_tenant;
end;
$$;
revoke execute on function public.svc_tenant_gemini_secret(uuid) from public, anon, authenticated;
grant execute on function public.svc_tenant_gemini_secret(uuid) to service_role;

-- Ba quyền AI (Hỏi AI · Tra cứu dữ liệu qua AI · Phân tích dữ liệu qua AI) phải có trong danh mục
-- phân quyền để hiện đúng trong Phân quyền theo nhóm. Edge Function đã kiểm tra các quyền này.
insert into public.permissions (code, module, name) values
  ('ai.use', 'ai', 'Hỏi AI: Sử dụng trợ lý AI'),
  ('ai.data.view', 'ai', 'Hỏi AI: Tra cứu dữ liệu nhà xe qua AI'),
  ('ai.analyze', 'ai', 'Hỏi AI: Phân tích dữ liệu qua AI')
on conflict (code) do update set module = excluded.module, name = excluded.name;
