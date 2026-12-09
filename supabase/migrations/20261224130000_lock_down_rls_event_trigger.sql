-- Event trigger is invoked by PostgreSQL DDL events, never by PostgREST clients.
-- Revoke the default function EXECUTE grant without disabling the event trigger itself.
do $migration$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end
$migration$;
