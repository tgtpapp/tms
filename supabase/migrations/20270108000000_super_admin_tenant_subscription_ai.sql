-- Super Admin: subscription lifecycle and tenant-owned Gemini configuration.
alter table public.tenants
  add column if not exists subscription_plan text not null default 'basic',
  add column if not exists trial_started_at timestamptz,
  add column if not exists trial_ends_at timestamptz,
  add column if not exists subscription_expires_at timestamptz,
  add column if not exists openrouter_fallback_enabled boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='tenants_subscription_plan_check') then
    alter table public.tenants add constraint tenants_subscription_plan_check
      check (subscription_plan in ('trial','basic','premium'));
  end if;
  if not exists (select 1 from pg_constraint where conname='tenants_trial_window_check') then
    alter table public.tenants add constraint tenants_trial_window_check
      check (trial_ends_at is null or trial_started_at is not null and trial_ends_at > trial_started_at);
  end if;
end $$;

create or replace function public.platform_tenants_admin_list()
returns table(
  id uuid, code text, name text, status text, has_owner boolean, owner_pending boolean,
  subscription_plan text, trial_started_at timestamptz, trial_ends_at timestamptz,
  subscription_expires_at timestamptz, openrouter_fallback_enabled boolean,
  gemini_connected boolean, gemini_model text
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
    t.openrouter_fallback_enabled,
    exists(select 1 from public.tenant_ai_connections c join vault.decrypted_secrets s on s.id=c.secret_id where c.tenant_id=t.id),
    (select c.model from public.tenant_ai_connections c join vault.decrypted_secrets s on s.id=c.secret_id where c.tenant_id=t.id)
  from public.tenants t order by t.created_at;
end;
$$;

create or replace function public.platform_create_tenant(
  p_code text,p_name text,p_legal_name text default null,p_tax_code text default null,
  p_plan text default 'trial',p_trial_days integer default 14
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid; v_trial_start timestamptz; v_trial_end timestamptz;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được tạo nhà xe' using errcode='42501';
  end if;
  if p_plan not in ('trial','basic','premium') or p_code !~ '^[a-z0-9-]{2,40}$'
     or nullif(trim(p_name),'') is null then
    raise exception 'Thông tin nhà xe hoặc gói dịch vụ không hợp lệ' using errcode='22023';
  end if;
  if p_plan='trial' and (p_trial_days is null or p_trial_days not between 1 and 365) then
    raise exception 'Thời hạn dùng thử phải từ 1 đến 365 ngày' using errcode='22023';
  end if;
  if p_plan='trial' then v_trial_start:=now(); v_trial_end:=now()+make_interval(days=>p_trial_days); end if;
  insert into public.tenants(code,name,legal_name,tax_code,subscription_plan,trial_started_at,trial_ends_at)
  values(lower(trim(p_code)),trim(p_name),nullif(trim(coalesce(p_legal_name,'')),''),nullif(trim(coalesce(p_tax_code,'')),''),p_plan,v_trial_start,v_trial_end)
  returning id into v_id;
  perform app.seed_system_roles(v_id);
  perform app.seed_default_settings(v_id);
  perform public.platform_write_audit('create','tenants',v_id::text,jsonb_build_object('plan',p_plan,'trial_days',case when p_plan='trial' then p_trial_days else null end));
  return v_id;
end;
$$;

create or replace function public.platform_tenant_subscription_set(
  p_tenant_id uuid,p_plan text,p_trial_days integer default 14,
  p_subscription_expires_at timestamptz default null,
  p_openrouter_fallback_enabled boolean default false,p_reason text default null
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
    subscription_expires_at=case when p_plan='trial' then null else p_subscription_expires_at end,
    openrouter_fallback_enabled=coalesce(p_openrouter_fallback_enabled,false),updated_at=now()
    where id=p_tenant_id;
  if not found then raise exception 'Không tìm thấy nhà xe' using errcode='P0002'; end if;
  perform public.platform_write_audit('update','tenant_subscription',p_tenant_id::text,
    jsonb_build_object('plan',p_plan,'trial_days',case when p_plan='trial' then p_trial_days else null end,
      'subscription_expires_at',p_subscription_expires_at,'openrouter_fallback_enabled',p_openrouter_fallback_enabled,'reason',trim(p_reason)));
end;
$$;

create or replace function public.platform_tenant_gemini_configure(
  p_tenant_id uuid,p_api_key text,p_model text default 'gemini-3.5-flash-lite'
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_secret uuid; v_model text:=coalesce(nullif(trim(p_model),''),'gemini-3.5-flash-lite');
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được cấu hình AI cho nhà xe' using errcode='42501';
  end if;
  if p_api_key is null or length(trim(p_api_key))<20 or length(trim(p_api_key))>256 or trim(p_api_key) !~ '^AIza[0-9A-Za-z_-]+$' then
    raise exception 'Gemini API Key không đúng định dạng' using errcode='22023';
  end if;
  if v_model !~ '^gemini-[A-Za-z0-9.-]{1,80}$' then
    raise exception 'Tên model Gemini không hợp lệ' using errcode='22023';
  end if;
  perform 1 from public.tenants where id=p_tenant_id for update;
  if not found then raise exception 'Không tìm thấy nhà xe' using errcode='P0002'; end if;
  select c.secret_id into v_secret from public.tenant_ai_connections c
    join vault.decrypted_secrets s on s.id=c.secret_id where c.tenant_id=p_tenant_id;
  if v_secret is null then
    v_secret:=vault.create_secret(trim(p_api_key),'tms-gemini-'||p_tenant_id::text,'Gemini API key cho tenant '||p_tenant_id::text);
    insert into public.tenant_ai_connections(tenant_id,provider,secret_id,model,connected_by)
      values(p_tenant_id,'gemini',v_secret,v_model,auth.uid())
      on conflict(tenant_id) do update set provider='gemini',secret_id=excluded.secret_id,model=excluded.model,connected_by=auth.uid(),connected_at=now(),updated_at=now();
  else
    perform vault.update_secret(v_secret,trim(p_api_key),'tms-gemini-'||p_tenant_id::text,'Gemini API key cho tenant '||p_tenant_id::text);
    update public.tenant_ai_connections set provider='gemini',model=v_model,connected_by=auth.uid(),updated_at=now() where tenant_id=p_tenant_id;
  end if;
  perform public.platform_write_audit('update','tenant_ai_connection',p_tenant_id::text,jsonb_build_object('provider','gemini','model',v_model,'secret_updated',true));
  return jsonb_build_object('connected',true,'model',v_model);
end;
$$;

create or replace function public.platform_tenant_gemini_disconnect(p_tenant_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_secret uuid;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được ngắt kết nối AI của nhà xe' using errcode='42501';
  end if;
  select secret_id into v_secret from public.tenant_ai_connections where tenant_id=p_tenant_id;
  if v_secret is not null then delete from vault.secrets where id=v_secret; end if;
  delete from public.tenant_ai_connections where tenant_id=p_tenant_id;
  perform public.platform_write_audit('delete','tenant_ai_connection',p_tenant_id::text,'{}'::jsonb);
end;
$$;

revoke all on function public.platform_tenants_admin_list() from public,anon;
revoke all on function public.platform_create_tenant(text,text,text,text,text,integer) from public,anon;
revoke all on function public.platform_tenant_subscription_set(uuid,text,integer,timestamptz,boolean,text) from public,anon;
revoke all on function public.platform_tenant_gemini_configure(uuid,text,text) from public,anon;
revoke all on function public.platform_tenant_gemini_disconnect(uuid) from public,anon;
grant execute on function public.platform_tenants_admin_list() to authenticated;
grant execute on function public.platform_create_tenant(text,text,text,text,text,integer) to authenticated;
grant execute on function public.platform_tenant_subscription_set(uuid,text,integer,timestamptz,boolean,text) to authenticated;
grant execute on function public.platform_tenant_gemini_configure(uuid,text,text) to authenticated;
grant execute on function public.platform_tenant_gemini_disconnect(uuid) to authenticated;
