-- Per-tenant Gemini model policy. The platform Super Admin can configure it
-- before a tenant connects its own API key; tenants cannot edit this policy.
-- Chạy SAU 20261231170000_platform_ai_model_registry: khi nhà xe chưa có chính sách
-- riêng, model vẫn phải nằm trong registry miễn phí đã được Super Admin xác minh.
create table if not exists public.tenant_gemini_model_policies (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  allowed_models text[] not null default array[]::text[],
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint tenant_gemini_model_policies_nonempty check (cardinality(allowed_models) > 0)
);
alter table public.tenant_gemini_model_policies enable row level security;
revoke all on public.tenant_gemini_model_policies from public, anon, authenticated;
grant select, insert, update, delete on public.tenant_gemini_model_policies to service_role;
comment on table public.tenant_gemini_model_policies is
  'Danh sách model Gemini được Super Admin duyệt riêng cho từng nhà xe; không cấp quyền đọc/ghi trực tiếp cho client.';

-- Nhà xe đang chạy model nào thì model đó là model được duyệt đầu tiên: áp chính sách
-- không được làm gián đoạn AI đang hoạt động. Model cấu hình sai định dạng thì dùng bản mặc định.
insert into public.tenant_gemini_model_policies (tenant_id, allowed_models)
select tenant_id,
       case when model ~ '^gemini-[0-9A-Za-z.-]{1,80}$'
         then array[model] else array['gemini-3.5-flash-lite'] end
from public.tenant_ai_connections
on conflict (tenant_id) do nothing;

create or replace function public.platform_set_tenant_gemini_models(
  p_tenant uuid,
  p_models text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_models text[];
  v_primary text;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được cấu hình model Gemini cho nhà xe' using errcode = '42501';
  end if;
  if p_tenant is null or p_models is null or cardinality(p_models) = 0 or cardinality(p_models) > 8 then
    raise exception 'Danh sách model phải có từ 1 đến 8 model' using errcode = '22023';
  end if;
  -- Chỉ nhận model có trong registry miễn phí đã được Super Admin xác minh.
  -- Khi registry chưa cấu hình, giữ nguyên danh sách Free Tier mà ứng dụng đang hỗ trợ.
  if exists (
    select 1 from public.platform_ai_models m
    where m.provider = 'gemini' and m.capability = 'text'
      and m.enabled and m.free_tier and m.free_verified_at is not null
      and m.free_verified_by is not null and m.free_source_url is not null
  ) then
    if exists (
      select 1 from unnest(p_models) as input(m)
      where m is null or trim(m) = '' or not exists (
        select 1 from public.platform_ai_models r
        where r.provider = 'gemini' and r.capability = 'text' and r.model_id = trim(input.m)
          and r.enabled and r.free_tier and r.free_verified_at is not null
          and r.free_verified_by is not null and r.free_source_url is not null
      )
    ) then
      raise exception 'Model chưa được Super Admin xác minh miễn phí trong registry nền tảng' using errcode = '22023';
    end if;
  elsif exists (
    select 1 from unnest(p_models) as input(m)
    where m is null or trim(m) not in ('gemini-3.8-flash', 'gemini-3.5-flash-lite')
  ) then
    raise exception 'Chỉ cho phép Gemini 3.8 Flash và Gemini 3.5 Flash-Lite trong danh sách miễn phí đã duyệt' using errcode = '22023';
  end if;

  select array_agg(x order by x) into v_models
  from (select distinct trim(m) as x from unnest(p_models) as input(m)) valid;
  perform id from public.tenants where id = p_tenant for update;
  if not found then
    raise exception 'Không tìm thấy nhà xe' using errcode = '22023';
  end if;
  select model into v_primary from public.tenant_ai_connections where tenant_id = p_tenant for update;
  -- Nhà xe đang dùng model mà danh sách mới không còn:
  --  • model đó VẪN còn được duyệt trên nền tảng → từ chối, để Super Admin chủ động đổi model của nhà xe trước;
  --  • model đó ĐÃ bị gỡ khỏi registry → tự chuyển nhà xe sang model đã duyệt đầu tiên và ghi audit,
  --    tránh việc nhà xe chết AI im lặng vì còn trỏ vào model đã bị thu hồi.
  if v_primary is not null and not (v_primary = any(v_models)) then
    if exists (
      select 1 from public.platform_ai_models r
      where r.provider = 'gemini' and r.capability = 'text' and r.model_id = v_primary
        and r.enabled and r.free_tier and r.free_verified_at is not null
        and r.free_verified_by is not null and r.free_source_url is not null
    ) or (
      not exists (
        select 1 from public.platform_ai_models m
        where m.provider = 'gemini' and m.capability = 'text'
          and m.enabled and m.free_tier and m.free_verified_at is not null
          and m.free_verified_by is not null and m.free_source_url is not null
      )
      and v_primary in ('gemini-3.8-flash', 'gemini-3.5-flash-lite')
    ) then
      raise exception 'Danh sách phải bao gồm model miễn phí đang sử dụng của nhà xe; hãy đổi model của nhà xe trước khi gỡ khỏi danh sách'
        using errcode = '22023';
    end if;
    update public.tenant_ai_connections
       set model = v_models[1], updated_at = now()
     where tenant_id = p_tenant;
    insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
    values (p_tenant, auth.uid(), 'platform_tenant_model_switch', 'tenant_ai_connections', p_tenant::text,
            jsonb_build_object('from', v_primary, 'to', v_models[1],
                               'reason', 'model_removed_from_registry'));
    v_primary := v_models[1];
  end if;
  insert into public.tenant_gemini_model_policies (tenant_id, allowed_models, updated_by, updated_at)
  values (p_tenant, v_models, auth.uid(), now())
  on conflict (tenant_id) do update
    set allowed_models = excluded.allowed_models, updated_by = excluded.updated_by, updated_at = now();

  insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
  values (p_tenant, auth.uid(), 'platform_set_tenant_gemini_models',
          'tenant_gemini_model_policies', p_tenant::text,
          jsonb_build_object('allowed_models', to_jsonb(v_models)));

  return jsonb_build_object('tenant_id', p_tenant, 'allowed_models', to_jsonb(v_models), 'active_model', v_primary);
end;
$$;
revoke execute on function public.platform_set_tenant_gemini_models(uuid, text[]) from public, anon;
grant execute on function public.platform_set_tenant_gemini_models(uuid, text[]) to authenticated;

-- Tenant status returns approved IDs only; no secret material is exposed.
create or replace function public.tenant_gemini_connection(
  p_action text,
  p_api_key text default null,
  p_model text default 'gemini-3.8-flash'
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
  v_models text[] := array[]::text[];
  v_model text := coalesce(nullif(trim(p_model), ''), 'gemini-3.8-flash');
begin
  if auth.uid() is null or v_tenant is null then
    raise exception 'Chưa đăng nhập hoặc không xác định được nhà xe' using errcode = '42501';
  end if;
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

  if p_action = 'save' then
    perform id from public.tenants where id = v_tenant for update;
    select p.allowed_models into v_models
      from public.tenant_gemini_model_policies p where p.tenant_id = v_tenant for share;
  else
    select p.allowed_models into v_models
      from public.tenant_gemini_model_policies p where p.tenant_id = v_tenant;
  end if;
  if p_action = 'status' then
    select c.* into v_row
      from public.tenant_ai_connections c
      join vault.decrypted_secrets s on s.id = c.secret_id
     where c.tenant_id = v_tenant;
    if v_row.tenant_id is null then
      return jsonb_build_object('connected', false, 'allowed_models', to_jsonb(v_models));
    end if;
    return jsonb_build_object('connected', true, 'model', v_row.model,
      'allowed_models', to_jsonb(v_models), 'connected_at', v_row.connected_at);
  elsif p_action = 'save' then
    if p_api_key is null
       or length(trim(p_api_key)) < 19
       or length(trim(p_api_key)) > 256
       or trim(p_api_key) !~ '^(AIza[0-9A-Za-z_-]{16,}|AQ\.[0-9A-Za-z_-]{16,})$' then
      raise exception 'Gemini API Key không đúng định dạng (bắt đầu bằng AIza… hoặc AQ.…)' using errcode = '22023';
    end if;
    if v_model !~ '^gemini-[0-9A-Za-z.-]{1,80}$' then
      raise exception 'Tên model Gemini không hợp lệ' using errcode = '22023';
    end if;
    if v_models is not null then
      -- Có chính sách riêng: model phải nằm đúng trong danh sách đã duyệt cho nhà xe này.
      if cardinality(v_models) = 0 or not (v_model = any(v_models)) then
        raise exception 'Model chưa được Super Admin cho phép cho nhà xe này' using errcode = '42501';
      end if;
    elsif exists (
      select 1 from public.platform_ai_models m
      where m.provider = 'gemini' and m.capability = 'text'
        and m.enabled and m.free_tier and m.free_verified_at is not null
        and m.free_verified_by is not null and m.free_source_url is not null
    ) and not exists (
      -- Registry đã cấu hình: chỉ cho phép model miễn phí đã xác minh, chặn model trả phí.
      select 1 from public.platform_ai_models m
      where m.provider = 'gemini' and m.capability = 'text' and m.model_id = v_model
        and m.enabled and m.free_tier and m.free_verified_at is not null
        and m.free_verified_by is not null and m.free_source_url is not null
    ) then
      raise exception 'Model chưa được Super Admin xác minh Free Tier trên nền tảng' using errcode = '42501';
    end if;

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
    insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
    values (v_tenant, auth.uid(), 'tenant_gemini_connect', 'tenant_ai_connections', v_tenant::text,
            jsonb_build_object('model', v_model));
    return jsonb_build_object('connected', true, 'model', v_model, 'allowed_models', to_jsonb(v_models));
  elsif p_action = 'disconnect' then
    select secret_id into v_secret from public.tenant_ai_connections where tenant_id = v_tenant;
    if v_secret is not null then
      delete from vault.secrets where id = v_secret;
      delete from public.tenant_ai_connections where tenant_id = v_tenant;
    end if;
    insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
    values (v_tenant, auth.uid(), 'tenant_gemini_disconnect', 'tenant_ai_connections', v_tenant::text, '{}'::jsonb);
    return jsonb_build_object('connected', false, 'allowed_models', to_jsonb(v_models));
  end if;
  raise exception 'Thao tác không hợp lệ' using errcode = '22023';
end;
$$;
revoke execute on function public.tenant_gemini_connection(text, text, text) from public, anon;
grant execute on function public.tenant_gemini_connection(text, text, text) to authenticated;

-- Edge Functions receive only the tenant's own key and its Super Admin-approved model list.
drop function if exists public.svc_tenant_gemini_secret(uuid);
create function public.svc_tenant_gemini_secret(p_tenant uuid)
returns table (api_key text, model text, allowed_models text[])
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role'
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Chỉ máy chủ được đọc khóa Gemini của nhà xe' using errcode = '42501';
  end if;
  return query
    select s.decrypted_secret, c.model, p.allowed_models
      from public.tenant_ai_connections c
      join vault.decrypted_secrets s on s.id = c.secret_id
      left join public.tenant_gemini_model_policies p on p.tenant_id = c.tenant_id
     where c.tenant_id = p_tenant;
end;
$$;
revoke execute on function public.svc_tenant_gemini_secret(uuid) from public, anon, authenticated;
grant execute on function public.svc_tenant_gemini_secret(uuid) to service_role;

-- Super Admin read-only overview for the tenant model policy screen.
create or replace function public.platform_tenant_gemini_models()
returns table (
  tenant_id uuid,
  allowed_models text[],
  active_model text,
  connected boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được xem cấu hình model Gemini của các nhà xe' using errcode = '42501';
  end if;
  return query
    select t.id,
           coalesce(p.allowed_models, array[]::text[]),
           c.model,
           exists (
             select 1 from public.tenant_ai_connections cx
             join vault.decrypted_secrets sx on sx.id = cx.secret_id
             where cx.tenant_id = t.id
           )
      from public.tenants t
      left join public.tenant_gemini_model_policies p on p.tenant_id = t.id
      left join public.tenant_ai_connections c on c.tenant_id = t.id
     order by t.created_at;
end;
$$;
revoke execute on function public.platform_tenant_gemini_models() from public, anon;
grant execute on function public.platform_tenant_gemini_models() to authenticated;
