-- pg_net is used by trusted SECURITY DEFINER/cron functions only.
-- Do not expose arbitrary outbound HTTP requests to browser roles.
revoke usage on schema net from public, anon, authenticated;
revoke execute on all functions in schema net from public, anon, authenticated;

grant usage on schema net to postgres;
grant execute on all functions in schema net to postgres;

do $migration$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_functions_admin') then
    grant usage on schema net to supabase_functions_admin;
    grant execute on all functions in schema net to supabase_functions_admin;
  end if;
end
$migration$;
