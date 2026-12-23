begin;
select no_plan();

select ok(
  exists (
    select 1
    from pg_extension
    where extname = 'btree_gin'
      and extnamespace = 'extensions'::regnamespace
  ) and exists (
    select 1
    from pg_extension
    where extname = 'pg_trgm'
      and extnamespace = 'extensions'::regnamespace
  ),
  'M06: cài btree_gin và pg_trgm trong schema extensions'
);

select ok(
  exists (
    select 1
    from pg_index i
    join pg_class idx on idx.oid = i.indexrelid
    join pg_class tbl on tbl.oid = i.indrelid
    join pg_am am on am.oid = idx.relam
    where tbl.oid = 'public.archive_items'::regclass
      and idx.relname = 'archive_items_tenant_is_old_note_trgm_idx'
      and am.amname = 'gin'
      and pg_get_indexdef(i.indexrelid) ilike '%tenant_id%'
      and pg_get_indexdef(i.indexrelid) ilike '%is_old%'
      and pg_get_indexdef(i.indexrelid) ilike '%gin_trgm_ops%'
  ),
  'M06: tìm kiếm note dùng GIN trigram có tenant_id và is_old'
);

select * from finish();
rollback;
