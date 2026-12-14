B=/tmp/venv/lib/python3.11/site-packages/pgserver/pginstall/bin
export PGHOST=/tmp/pgdata PGUSER=postgres
DB=${1:-tms_utf8}
$B/psql -d postgres -q -c "drop database if exists $DB" 2>&1|grep -v NOTICE
$B/psql -d postgres -q -c "create database $DB encoding 'UTF8' lc_collate 'C.utf8' lc_ctype 'C.utf8' template template0" 2>&1|grep -v NOTICE
$B/psql -d $DB -q -c "create schema if not exists extensions" -c "create extension if not exists btree_gist with schema extensions" -c "create extension if not exists pgcrypto with schema extensions" -c "create extension if not exists pgtap with schema extensions" 2>&1|grep -v NOTICE
$B/psql -d $DB -q -f /tmp/lite_storage.sql >/dev/null 2>&1
$B/psql -d $DB -q -f /tmp/lite_auth.sql >/dev/null 2>&1
$B/psql -d $DB -q <<'SQL' 2>&1|grep -v NOTICE
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(nullif(current_setting('request.jwt.claim.sub', true),''),(nullif(current_setting('request.jwt.claims', true),'')::jsonb ->> 'sub')),'')::uuid $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true),'')::jsonb,'{}'::jsonb) $$;
create or replace function auth.role() returns text language sql stable as $$ select coalesce(auth.jwt()->>'role','anon') $$;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
create or replace function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
create or replace function storage.extension(name text) returns text language sql immutable as $$ select nullif(split_part(storage.filename(name),'.',2),'') $$;
SQL
ok=0; fail=0
for f in $(ls /tmp/repo311/supabase/migrations/*.sql|sort); do
  if $B/psql -q -d $DB -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then ok=$((ok+1)); else fail=$((fail+1)); echo "MIGFAIL $(basename $f)"; fi
done
$B/psql -d $DB -q -c "alter database $DB set search_path = public, extensions" \
  -c "grant usage on schema extensions to authenticated, anon, service_role" \
  -c "grant execute on all functions in schema extensions to authenticated, anon, service_role" \
  -c "grant usage on schema storage to authenticated, anon, service_role" \
  -c "grant all on all tables in schema storage to authenticated, anon, service_role" \
  -c "grant all on all sequences in schema storage to authenticated, anon, service_role" \
  -c "grant usage on schema auth to authenticated, anon, service_role" \
  -c "grant all on all tables in schema auth to service_role" \
  -c "grant select on all tables in schema auth to authenticated" 2>&1|grep -v NOTICE
echo "migration OK=$ok FAIL=$fail"
