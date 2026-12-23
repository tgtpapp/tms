-- Remove legacy coding-agent intake, alerts and OpenRouter fallback.
-- Tenant Gemini runtime and the independent platform self-healing workflow remain intact.

-- Remove platform-only coding-agent RPCs and their backing tables.
drop function if exists public.platform_agent_alert_mark_read(uuid);
drop function if exists public.platform_agent_alerts_list();
drop table if exists public.platform_agent_alerts cascade;
drop table if exists public.platform_agent_push_subscriptions cascade;

drop function if exists public.platform_code_request_set_status(uuid, text, text);
drop function if exists public.platform_code_requests_list();
drop function if exists public.support_code_request_open(text, jsonb);
drop function if exists app.support_code_agent_clean_context(jsonb);
drop function if exists app.support_code_agent_redact(text);
drop table if exists public.platform_code_requests cascade;

delete from public.role_permissions where permission_code = 'support.code_request';
delete from public.permissions where code = 'support.code_request';

-- Restore the normal owner/admin role seeding rule after removing the special code-request permission.
do $$
declare
  v_definition text;
  v_old text := 'where r.tenant_id = p_tenant_id and r.code in (''owner'', ''admin'') and (r.code = ''owner'' or p.code <> ''support.code_request'');';
  v_new text := 'where r.tenant_id = p_tenant_id and r.code in (''owner'', ''admin'');';
begin
  select pg_get_functiondef('app.seed_system_roles(uuid)'::regprocedure) into v_definition;
  if position(v_old in v_definition) > 0 then
    execute replace(v_definition, v_old, v_new);
  end if;
end;
$$;

-- Remove OpenRouter from tenant subscription configuration and public Super Admin RPC contracts.
drop function if exists public.platform_tenant_subscription_set(uuid, text, integer, timestamptz, boolean, text);
drop function if exists public.platform_tenants_admin_list();

alter table public.tenants drop column if exists openrouter_fallback_enabled;

create function public.platform_tenants_admin_list()
returns table(
  id uuid, code text, name text, status text, has_owner boolean, owner_pending boolean,
  subscription_plan text, trial_started_at timestamptz, trial_ends_at timestamptz,
  subscription_expires_at timestamptz, gemini_connected boolean, gemini_model text
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode='42501';
  end if;
  return query
  select t.id,t.code,t.name,t.status,
    exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id and r.tenant_id=ur.tenant_id
      where ur.tenant_id=t.id and r.code='owner'),
    exists(select 1 from public.app_users u where u.tenant_id=t.id and u.phone=t.phone and not exists(
      select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id and r.tenant_id=ur.tenant_id
      where ur.tenant_id=t.id and ur.user_id=u.id and r.code='owner')),
    t.subscription_plan,t.trial_started_at,t.trial_ends_at,t.subscription_expires_at,
    exists(select 1 from public.tenant_ai_connections c join vault.decrypted_secrets s on s.id=c.secret_id where c.tenant_id=t.id),
    (select c.model from public.tenant_ai_connections c join vault.decrypted_secrets s on s.id=c.secret_id where c.tenant_id=t.id)
  from public.tenants t order by t.created_at;
end;
$$;
revoke execute on function public.platform_tenants_admin_list() from public, anon;
grant execute on function public.platform_tenants_admin_list() to authenticated;

create function public.platform_tenant_subscription_set(
  p_tenant_id uuid,p_plan text,p_trial_days integer default 14,
  p_subscription_expires_at timestamptz default null,p_reason text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_trial_start timestamptz; v_trial_end timestamptz;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode='42501';
  end if;
  if p_plan not in ('trial','basic','premium') or nullif(trim(coalesce(p_reason,'')),'') is null then
    raise exception 'Gói dịch vụ hoặc lý do thay đổi không hợp lệ' using errcode='22023';
  end if;
  if p_plan='trial' then
    if p_trial_days is null or p_trial_days not between 1 and 365 then
      raise exception 'Thời hạn dùng thử phải từ 1 đến 365 ngày' using errcode='22023';
    end if;
    v_trial_start:=now(); v_trial_end:=now()+make_interval(days=>p_trial_days);
  end if;
  update public.tenants set subscription_plan=p_plan,trial_started_at=v_trial_start,trial_ends_at=v_trial_end,
    subscription_expires_at=case when p_plan='trial' then null else p_subscription_expires_at end,updated_at=now()
    where id=p_tenant_id;
  if not found then raise exception 'Không tìm thấy nhà xe' using errcode='P0002'; end if;
  perform public.platform_write_audit('update','tenant_subscription',p_tenant_id::text,
    jsonb_build_object('plan',p_plan,'trial_days',case when p_plan='trial' then p_trial_days else null end,
      'subscription_expires_at',p_subscription_expires_at,'reason',trim(p_reason)));
end;
$$;
revoke execute on function public.platform_tenant_subscription_set(uuid, text, integer, timestamptz, text) from public, anon;
grant execute on function public.platform_tenant_subscription_set(uuid, text, integer, timestamptz, text) to authenticated;
