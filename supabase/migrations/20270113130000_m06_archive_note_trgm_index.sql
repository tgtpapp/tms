-- M06: Tăng tốc các truy vấn hồ sơ tìm theo mã trong note (LIKE '%[tag:%').
-- Giữ tenant_id đứng đầu index theo quy ước đa nhà xe; GIN kết hợp tenant/is_old và trigram note.
create extension if not exists btree_gin with schema extensions;
create extension if not exists pg_trgm with schema extensions;

create index if not exists archive_items_tenant_is_old_note_trgm_idx
  on public.archive_items
  using gin (
    tenant_id extensions.uuid_ops,
    is_old extensions.bool_ops,
    note extensions.gin_trgm_ops
  )
  where note is not null;
