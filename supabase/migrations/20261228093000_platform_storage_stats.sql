-- Platform-only aggregate storage telemetry. Tenant users must not see global DB/Storage totals.
create or replace function public.platform_storage_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_buckets jsonb;
  v_storage_bytes bigint;
  v_storage_objects bigint;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;

  select
    coalesce(sum(case when (o.metadata ->> 'size') ~ '^[0-9]+$' then (o.metadata ->> 'size')::bigint else 0 end), 0),
    count(*)
  into v_storage_bytes, v_storage_objects
  from storage.objects o;

  select coalesce(jsonb_agg(jsonb_build_object('bucket_id', b.bucket_id, 'object_count', b.object_count, 'bytes', b.bytes) order by b.bucket_id), '[]'::jsonb)
  into v_buckets
  from (
    select o.bucket_id, count(*)::bigint as object_count,
      coalesce(sum(case when (o.metadata ->> 'size') ~ '^[0-9]+$' then (o.metadata ->> 'size')::bigint else 0 end), 0)::bigint as bytes
    from storage.objects o group by o.bucket_id
  ) b;

  return jsonb_build_object('database_bytes', pg_database_size(current_database()), 'storage_bytes', v_storage_bytes,
    'storage_objects', v_storage_objects, 'buckets', v_buckets, 'updated_at', now());
end;
$$;

revoke all on function public.platform_storage_stats() from public, anon;
grant execute on function public.platform_storage_stats() to authenticated;
