-- Fix platform_check_login_lockout: RETURN exits a set-returning PL/pgSQL
-- function without emitting a row. RETURN NEXT emits the computed lockout row.
create or replace function public.platform_check_login_lockout(p_email text)
returns table (
  is_locked boolean,
  failures integer,
  window_start timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_count integer;
  v_since timestamptz;
  v_last_success timestamptz;
begin
  if length(v_email) = 0 then
    raise exception 'Email không hợp lệ' using errcode = '22023';
  end if;

  select max(created_at) into v_last_success
  from public.platform_login_attempts
  where email = v_email and status = 'success';

  select count(*), min(created_at) into v_count, v_since
  from public.platform_login_attempts
  where email = v_email
    and status = 'failure'
    and created_at > greatest(
      now() - interval '15 minutes',
      coalesce(v_last_success, '-infinity'::timestamptz)
    );

  is_locked := coalesce(v_count, 0) >= 5;
  failures := coalesce(v_count, 0);
  window_start := v_since;
  return next;
end;
$$;

revoke execute on function public.platform_check_login_lockout(text) from public, anon, authenticated;
grant execute on function public.platform_check_login_lockout(text) to service_role;
