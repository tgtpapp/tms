begin;
select no_plan();

select ok(
  exists (
    select 1
    from pg_index i
    join pg_class idx on idx.oid = i.indexrelid
    join pg_class tbl on tbl.oid = i.indrelid
    join pg_am am on am.oid = idx.relam
    where tbl.oid = 'public.trips'::regclass
      and idx.relname = 'trips_auto_depart_due_idx'
      and am.amname = 'btree'
      and pg_get_indexdef(i.indexrelid) ilike '%(depart_at, tenant_id, id)%'
      and pg_get_expr(i.indpred, i.indrelid) ilike '%status = ''mo''%'
      and pg_get_expr(i.indpred, i.indrelid) ilike '%departed_at IS NULL%'
      and pg_get_expr(i.indpred, i.indrelid) ilike '%vehicle_id IS NOT NULL%'
  ),
  'M03: index for automatic departure scan matches its exact eligibility predicate'
);

select ok(
  exists (
    select 1
    from pg_index i
    join pg_class idx on idx.oid = i.indexrelid
    join pg_class tbl on tbl.oid = i.indrelid
    join pg_am am on am.oid = idx.relam
    where tbl.oid = 'public.trips'::regclass
      and idx.relname = 'trips_auto_arrive_due_idx'
      and am.amname = 'btree'
      and pg_get_indexdef(i.indexrelid) ilike '%(departed_at, tenant_id, id)%'
      and pg_get_expr(i.indpred, i.indrelid) ilike '%status = ''mo''%'
      and pg_get_expr(i.indpred, i.indrelid) ilike '%departed_at IS NOT NULL%'
      and pg_get_expr(i.indpred, i.indrelid) ilike '%arrived_at IS NULL%'
  ),
  'M03: index for automatic arrival scan matches its exact eligibility predicate'
);

select * from finish();
rollback;
