begin;
select no_plan();

-- A CTE is scoped to one SQL statement. Materialize the catalog snapshot so
-- every pgTAP assertion below reads the same seven policy definitions.
create temporary table actual on commit drop as
with target_policies(schema_name, table_name, policy_name) as (
  values
    ('public', 'ai_live_sessions', 'ai_live_sessions_insert'),
    ('public', 'ai_live_sessions', 'ai_live_sessions_select'),
    ('public', 'company_photo_assets', 'company_photo_assets_insert'),
    ('public', 'file_store', 'file_store_delete'),
    ('public', 'file_store', 'file_store_insert'),
    ('public', 'file_store', 'file_store_select'),
    ('public', 'file_store', 'file_store_update')
)
select p.schemaname, p.tablename, p.policyname,
       coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') as expression
from pg_policies p
join target_policies t
  on t.schema_name = p.schemaname
 and t.table_name = p.tablename
 and t.policy_name = p.policyname;

select is((select count(*)::int from actual), 7,
  'Có đủ 7 policy RLS mục tiêu, không bị thiếu hoặc đổi tên');

select is((select count(*)::int from actual
           where expression ~* 'select[[:space:]]+auth\\.uid\\(\\)'
             and expression ilike '%current_tenant_id%'), 7,
  'Cả 7 policy đánh giá auth.uid() qua InitPlan và vẫn giữ điều kiện tenant');

select ok(not exists (
  select 1 from actual
  where expression not ilike '%current_tenant_id%'
), 'Không policy nào bị mất điều kiện cách ly tenant');

select * from finish();
rollback;
