-- Production camera schema drift diagnostic (READ ONLY)
-- Run in Supabase SQL Editor with a role that can inspect catalog metadata.
-- This script does not create, alter, drop, repair, or modify application data.
-- Capture the complete result set and compare it with:
-- supabase/migrations/20270112000001_camera_phong_ve.sql

-- 1) Relation identity and ownership.
select n.nspname as schema_name, c.relname, c.relkind,
       pg_get_userbyid(c.relowner) as owner,
       c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'place_cameras';

-- 2) Exact columns, types, nullability, defaults, and ordinal order.
select ordinal_position, column_name, data_type, udt_schema, udt_name,
       is_nullable, column_default, character_maximum_length
from information_schema.columns
where table_schema = 'public' and table_name = 'place_cameras'
order by ordinal_position;

-- 3) Constraints and their definitions.
select con.conname, con.contype, pg_get_constraintdef(con.oid, true) as definition,
       con.convalidated
from pg_constraint con
join pg_class rel on rel.oid = con.conrelid
join pg_namespace ns on ns.oid = rel.relnamespace
where ns.nspname = 'public' and rel.relname = 'place_cameras'
order by con.conname;

-- 4) Index definitions and validity.
select indexname, indexdef
from pg_indexes
where schemaname = 'public' and tablename = 'place_cameras'
order by indexname;

select idx.relname as index_name, i.indisvalid, i.indisready, i.indisunique,
       pg_get_indexdef(i.indexrelid) as definition
from pg_index i
join pg_class tbl on tbl.oid = i.indrelid
join pg_namespace ns on ns.oid = tbl.relnamespace
join pg_class idx on idx.oid = i.indexrelid
where ns.nspname = 'public' and tbl.relname = 'place_cameras'
order by idx.relname;

-- 5) RLS policies.
select policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename = 'place_cameras'
order by policyname;

-- 6) Triggers and trigger definitions.
select tg.tgname, pg_get_triggerdef(tg.oid, true) as definition,
       tg.tgenabled
from pg_trigger tg
join pg_class rel on rel.oid = tg.tgrelid
join pg_namespace ns on ns.oid = rel.relnamespace
where ns.nspname = 'public' and rel.relname = 'place_cameras'
  and not tg.tgisinternal
order by tg.tgname;

-- 7) Table and column privileges visible to the current role.
select grantee, privilege_type, is_grantable
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'place_cameras'
order by grantee, privilege_type;

select grantee, column_name, privilege_type, is_grantable
from information_schema.column_privileges
where table_schema = 'public' and table_name = 'place_cameras'
order by grantee, column_name, privilege_type;

-- 8) Functions whose names or definitions reference place_cameras / camera URL validation.
select n.nspname as schema_name, p.proname, pg_get_function_identity_arguments(p.oid) as arguments,
       pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where p.prokind = 'f'
  and (p.proname ilike '%camera%'
       or pg_get_functiondef(p.oid) ilike '%place_cameras%'
       or pg_get_functiondef(p.oid) ilike '%camera_http_url_valid%')
order by n.nspname, p.proname;

-- 9) Migration ledger entries related to camera / Vexere migrations.
-- If the ledger table is unavailable, run this query separately after confirming
-- the actual migration-history schema used by this Supabase project.
select *
from supabase_migrations.schema_migrations
where version in ('20270112000001', '20270112000002',
                  '20270113000000', '20270113100000', '20270113110000')
order by version;

-- 10) Approximate row count only; no row contents or secrets are selected.
select c.reltuples::bigint as estimated_rows
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'place_cameras';
