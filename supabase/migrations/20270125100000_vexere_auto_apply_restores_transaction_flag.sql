-- Restore the transaction-local Vexere mode after each RPC invocation.
-- PostgREST normally gives each RPC its own transaction, but nested calls and
-- SQL test/worker transactions may invoke Vexere and manual M03 RPCs in sequence.
-- A leaked flag would incorrectly apply Vexere-only master-data restrictions to
-- a later manual import in the same transaction.
create or replace function public.import_schedule_atomic_auto(
  p_rows jsonb,
  p_src text,
  p_scope uuid[],
  p_reopen_ids uuid[],
  p_cancel_ids uuid[],
  p_cancel_reason text,
  p_new_routes jsonb,
  p_new_vehicles jsonb,
  p_new_staff jsonb,
  p_new_trips jsonb
)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  v_previous_flag text := current_setting('app.vexere_auto_apply', true);
  v_result jsonb;
begin
  perform set_config('app.vexere_auto_apply', 'on', true);

  begin
    v_result := public.import_schedule_atomic_full(
      p_rows, p_src, p_scope, p_reopen_ids, p_cancel_ids, p_cancel_reason,
      p_new_routes, p_new_vehicles, p_new_staff, p_new_trips
    );
  exception when others then
    perform set_config('app.vexere_auto_apply', coalesce(v_previous_flag, 'off'), true);
    raise;
  end;

  perform set_config('app.vexere_auto_apply', coalesce(v_previous_flag, 'off'), true);
  return v_result;
end;
$function$;

notify pgrst, 'reload schema';
