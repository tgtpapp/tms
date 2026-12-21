-- Safe, authenticated read API for private platform health telemetry.
create or replace function public.platform_health_stats()
returns table(key text,value jsonb,updated_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode='42501';
  end if;
  return query select s.key,s.value,s.updated_at from app.platform_stats s order by s.key;
end;
$$;
revoke all on function public.platform_health_stats() from public,anon;
grant execute on function public.platform_health_stats() to authenticated;
