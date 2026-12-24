-- Serialize stop-code allocation per tenant.
-- app.fare_stop previously used SELECT NOT EXISTS followed by INSERT; concurrent
-- calls could both choose the same BG<n> code and one would fail with 23505.
-- Transaction-scoped lock keeps lookup + code allocation + insert atomic per tenant.
create or replace function app.fare_stop(p_tenant uuid, p_route uuid, p_name text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := regexp_replace(trim(coalesce(p_name, '')), '\\s+', ' ', 'g');
  v_id uuid;
  v_active boolean;
  v_code text;
  k int := 1;
begin
  if v_name = '' then return null; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_tenant::text, 0)
  );

  select s.id, s.is_active into v_id, v_active
  from public.stops s
  left join public.route_stops rs on rs.tenant_id = s.tenant_id and rs.route_id = p_route and rs.stop_id = s.id
  where s.tenant_id = p_tenant and app.norm_name(s.name) = app.norm_name(v_name)
  order by (rs.stop_id is not null) desc, s.is_active desc, s.created_at
  limit 1;
  if v_id is not null then
    if not v_active then update public.stops set is_active = true where tenant_id = p_tenant and id = v_id; end if;
    return v_id;
  end if;
  loop
    v_code := 'BG' || k;
    exit when not exists (select 1 from public.stops where tenant_id = p_tenant and code = v_code);
    k := k + 1;
  end loop;
  insert into public.stops (tenant_id, code, name, kind)
  values (p_tenant, v_code, v_name, case when v_name ~* '^(bx|bến xe)\\s' then 'ben_xe' else 'diem_don_tra' end)
  returning id into v_id;
  return v_id;
end;
$$;
