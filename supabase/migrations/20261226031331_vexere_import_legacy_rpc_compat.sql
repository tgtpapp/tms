-- Backward-compatible PostgREST overload for already-deployed TMS frontend bundles.
-- Older bundles call import_schedule_atomic_full with the nine named arguments
-- below and do not send p_new_staff. Keep the current ten-argument RPC intact;
-- route legacy calls through it with an empty staff array.
create or replace function public.import_schedule_atomic_full(
  p_cancel_ids uuid[],
  p_cancel_reason text,
  p_new_routes jsonb,
  p_new_trips jsonb,
  p_new_vehicles jsonb,
  p_reopen_ids uuid[],
  p_rows jsonb,
  p_scope uuid[],
  p_src text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select public.import_schedule_atomic_full(
    coalesce(p_rows, '[]'::jsonb),
    p_src,
    coalesce(p_scope, '{}'::uuid[]),
    coalesce(p_reopen_ids, '{}'::uuid[]),
    coalesce(p_cancel_ids, '{}'::uuid[]),
    p_cancel_reason,
    coalesce(p_new_routes, '[]'::jsonb),
    coalesce(p_new_vehicles, '[]'::jsonb),
    '[]'::jsonb,
    coalesce(p_new_trips, '[]'::jsonb)
  );
$$;

revoke all on function public.import_schedule_atomic_full(
  uuid[], text, jsonb, jsonb, jsonb, uuid[], jsonb, uuid[], text
) from public, anon;
grant execute on function public.import_schedule_atomic_full(
  uuid[], text, jsonb, jsonb, jsonb, uuid[], jsonb, uuid[], text
) to authenticated;

-- PostgREST must refresh its function signature cache after this migration.
notify pgrst, 'reload schema';
