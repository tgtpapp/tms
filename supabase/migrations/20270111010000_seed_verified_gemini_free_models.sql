-- Verified Gemini Developer API Free Tier models for TMS runtime rotation.
-- Source: official Gemini Developer API pricing page. The tenant's Google project
-- must still be eligible for Free Tier; a paid-tier project is billed at paid-tier rates.
do $$
declare
  v_admin_uid uuid;
  v_pricing_url text := 'https://ai.google.dev/gemini-api/docs/pricing';
begin
  select user_id into v_admin_uid
  from public.platform_admins
  order by created_at
  limit 1;

  if v_admin_uid is null then
    raise notice 'No platform admin exists yet; skip model registry seed safely.';
    return;
  end if;

  insert into public.platform_ai_models (
    provider, model_id, capability, free_tier, enabled, fallback_priority,
    free_source_url, free_verified_at, free_verified_by, updated_by
  ) values
    ('gemini','gemini-helium','text',true,true,10,v_pricing_url,now(),v_admin_uid,v_admin_uid),
    ('gemini','gemini-4-hydrogen','text',true,true,20,v_pricing_url,now(),v_admin_uid,v_admin_uid),
    ('gemini','gemini-3.8-flash','text',true,true,30,v_pricing_url,now(),v_admin_uid,v_admin_uid),
    ('gemini','gemini-3.6-flash','text',true,true,40,v_pricing_url,now(),v_admin_uid,v_admin_uid),
    ('gemini','gemini-3.5-flash-lite','text',true,true,50,v_pricing_url,now(),v_admin_uid,v_admin_uid)
  on conflict (provider, model_id, capability) do nothing;
end $$;

-- Gemini 4 Neon and Carbon are intentionally excluded from the Free Tier registry.
