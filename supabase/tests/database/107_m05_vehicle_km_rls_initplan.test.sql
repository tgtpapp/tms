begin;
select no_plan();

select ok(
  (select relrowsecurity from pg_class where oid = 'public.vehicle_km'::regclass),
  'M05: RLS vẫn được bật trên vehicle_km'
);

select is(
  (select count(*)::int from pg_policies where schemaname='public' and tablename='vehicle_km'),
  4,
  'M05: giữ đủ bốn policy đọc/ghi của vehicle_km'
);

select ok(
  (select qual ~* 'tenant_id[[:space:]]*=[[:space:]]*\\([[:space:]]*select[[:space:]]+app\\.current_tenant_id\\(\\)'
      and qual ~* '\\([[:space:]]*select[[:space:]]+app\\.has_permission\\(''km\\.view''::text\\)'
      and (length(qual)-length(replace(qual,'app.has_permission',''))) / length('app.has_permission') = 1
   from pg_policies where schemaname='public' and tablename='vehicle_km' and policyname='vehicle_km_select'),
  'M05: quyền xem km được kiểm tra đúng một lần qua InitPlan, không còn OR trùng'
);

select ok(
  (select qual ~* 'select[[:space:]]+app\\.current_tenant_id\\(\\)'
      and qual ~* 'select[[:space:]]+app\\.has_permission\\(''km\\.delete''::text\\)'
   from pg_policies where schemaname='public' and tablename='vehicle_km' and policyname='vehicle_km_write_del'),
  'M05: quyền xóa km dùng InitPlan và giữ điều kiện tenant'
);

select ok(
  (select with_check ~* 'select[[:space:]]+app\\.current_tenant_id\\(\\)'
      and with_check ~* 'select[[:space:]]+app\\.has_permission\\(''km\\.add''::text\\)'
   from pg_policies where schemaname='public' and tablename='vehicle_km' and policyname='vehicle_km_write_ins'),
  'M05: quyền thêm km dùng InitPlan và giữ điều kiện tenant'
);

select ok(
  (select qual ~* 'select[[:space:]]+app\\.current_tenant_id\\(\\)'
      and qual ~* 'select[[:space:]]+app\\.has_permission\\(''km\\.edit''::text\\)'
      and with_check ~* 'select[[:space:]]+app\\.current_tenant_id\\(\\)'
      and with_check ~* 'select[[:space:]]+app\\.has_permission\\(''km\\.edit''::text\\)'
   from pg_policies where schemaname='public' and tablename='vehicle_km' and policyname='vehicle_km_write_upd'),
  'M05: quyền sửa km dùng InitPlan ở cả USING và WITH CHECK'
);

select * from finish();
rollback;
