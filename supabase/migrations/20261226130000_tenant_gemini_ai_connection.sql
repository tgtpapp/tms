-- Tenant-owned Gemini API key, encrypted at rest with Supabase Vault.
create table if not exists public.tenant_ai_connections (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  provider text not null default 'gemini' check (provider = 'gemini'),
  secret_id uuid not null,
  model text not null default 'gemini-2.5-flash',
  connected_by uuid,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.tenant_ai_connections enable row level security;
revoke all on public.tenant_ai_connections from public, anon, authenticated;
grant select, insert, update, delete on public.tenant_ai_connections to service_role;

-- RPC writes API keys directly into Vault. The raw key is never stored in an app table.
create or replace function public.tenant_gemini_connection(p_action text, p_api_key text default null, p_model text default 'gemini-2.5-flash')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant_id();
  v_secret uuid;
  v_model text := coalesce(nullif(trim(p_model), ''), 'gemini-2.5-flash');
begin
  if auth.uid() is null or v_tenant is null or not app.has_permission('settings.edit') then
    raise exception 'Không có quyền cấu hình AI cho nhà xe này' using errcode = '42501';
  end if;

  if p_action = 'status' then
    select secret_id into v_secret from public.tenant_ai_connections where tenant_id = v_tenant;
    if v_secret is null then return jsonb_build_object('connected', false); end if;
    return (select jsonb_build_object('connected', true, 'model', c.model, 'connected_at', c.connected_at)
      from public.tenant_ai_connections c where c.tenant_id = v_tenant);
  elsif p_action = 'save' then
    if p_api_key is null or length(trim(p_api_key)) < 20 or length(trim(p_api_key)) > 256
       or trim(p_api_key) !~ '^AIza[0-9A-Za-z_-]+$' then
      raise exception 'Gemini API Key không đúng định dạng' using errcode = '22023';
    end if;
    if v_model !~ '^gemini-[0-9A-Za-z.-]{1,80}$' then
      raise exception 'Tên model Gemini không hợp lệ' using errcode = '22023';
    end if;

    select secret_id into v_secret from public.tenant_ai_connections where tenant_id = v_tenant for update;
    if v_secret is null then
      v_secret := vault.create_secret(trim(p_api_key), 'tms-gemini-' || v_tenant::text,
        'Gemini API key for tenant ' || v_tenant::text);
      insert into public.tenant_ai_connections(tenant_id, secret_id, model, connected_by)
      values(v_tenant, v_secret, v_model, auth.uid())
      on conflict (tenant_id) do update set secret_id = excluded.secret_id, model = excluded.model,
        connected_by = excluded.connected_by, connected_at = now(), updated_at = now();
    else
      perform vault.update_secret(v_secret, trim(p_api_key), 'tms-gemini-' || v_tenant::text,
        'Gemini API key for tenant ' || v_tenant::text);
      update public.tenant_ai_connections set model = v_model, connected_by = auth.uid(), updated_at = now()
      where tenant_id = v_tenant;
    end if;
    insert into public.audit_logs(tenant_id, actor_id, action, entity, entity_id, detail)
    values(v_tenant, auth.uid(), 'tenant_gemini_connect', 'tenant_ai_connections', v_tenant::text, jsonb_build_object('model', v_model));
    return jsonb_build_object('connected', true, 'model', v_model);
  elsif p_action = 'disconnect' then
    select secret_id into v_secret from public.tenant_ai_connections where tenant_id = v_tenant;
    if v_secret is not null then
      delete from vault.secrets where id = v_secret;
      delete from public.tenant_ai_connections where tenant_id = v_tenant;
    end if;
    insert into public.audit_logs(tenant_id, actor_id, action, entity, entity_id, detail)
    values(v_tenant, auth.uid(), 'tenant_gemini_disconnect', 'tenant_ai_connections', v_tenant::text, '{}'::jsonb);
    return jsonb_build_object('connected', false);
  else
    raise exception 'Thao tác không hợp lệ' using errcode = '22023';
  end if;
end;
$$;
revoke execute on function public.tenant_gemini_connection(text,text,text) from public, anon;
grant execute on function public.tenant_gemini_connection(text,text,text) to authenticated;

-- Server-only RPC: never expose the Vault schema through the browser Data API.
create or replace function public.svc_tenant_gemini_secret(p_tenant uuid)
returns table(api_key text, model text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role' then
    raise exception 'Chỉ máy chủ được đọc khóa Gemini' using errcode = '42501';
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
