begin;
select no_plan();

-- Materialize one catalog snapshot so every pgTAP assertion reads the same policies.
create temporary table actual on commit drop as
with target_policies(schema_name, table_name, policy_name) as (
  values
    ('public', 'ai_live_sessions', 'ai_live_sessions_insert'),
    ('public', 'ai_live_sessions', 'ai_live_sessions_select'),
    ('public', 'company_photo_assets', 'company_photo_assets_insert'),
    ('public', 'file_store', 'file_store_delete'),
    ('public', 'file_store', 'file_store_insert'),
    ('public', 'file_store', 'file_store_select'),
    ('public', 'file_store', 'file_store_tenant'),
    ('public', 'file_store', 'file_store_update')
)
select p.schemaname, p.tablename, p.policyname, p.permissive,
       coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') as expression
from pg_policies p
join target_policies t
  on t.schema_name = p.schemaname
 and t.table_name = p.tablename
 and t.policy_name = p.policyname;

select is((select count(*)::int from actual), 8,
  'Có đủ 8 policy RLS mục tiêu');

select is((select permissive from actual where policyname = 'file_store_tenant'), 'RESTRICTIVE',
  'Ranh giới tenant của file_store vẫn là policy restrictive');

select is((select count(*)::int from actual
           where expression ~* 'select[[:space:]]+auth\.uid\(\)'
             and expression ilike '%current_tenant_id%'), 7,
  'Cả 7 policy có auth.uid() đánh giá qua InitPlan và vẫn giữ điều kiện tenant');

select is((select count(*)::int from actual
           where expression ~* 'select[[:space:]]+app\.current_tenant_id\(\)'), 8,
  'Cả 8 policy đánh giá tenant context qua InitPlan');

select ok(
  (select expression ~* 'select[[:space:]]+app\.has_permission\(''fuel\.view''::text\)'
          and expression ~* 'select[[:space:]]+app\.has_permission\(''vehicle\.edit''::text\)'
          and expression ~* 'select[[:space:]]+app\.has_permission\(''ai\.kb\.edit''::text\)'
          and expression ~* 'select[[:space:]]+app\.fuel_self_only\(\)'
          and expression ~* 'select[[:space:]]+app\.vehicle_self_only\(\)'
          and expression ~* 'select[[:space:]]+app\.is_tenant_admin\(\)'
   from actual where policyname = 'file_store_select'),
  'Các quyền tĩnh trong file_store được tính một lần thay vì lặp theo từng file'
);

select ok(not exists (
  select 1 from actual
  where expression not ilike '%current_tenant_id%'
), 'Không policy nào bị mất điều kiện cách ly tenant');

select * from finish();
rollback;
