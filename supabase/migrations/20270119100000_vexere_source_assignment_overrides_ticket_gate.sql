-- Vexere is the sole source of truth for vehicle/driver assignments and trip times.
-- A booked, shipped, or departed trip must not silently reject the verified source
-- assignment. The sync RPC validates tenant, service date, exact trip identity and
-- payload shape before setting app.vexere_auto_apply. Existing tickets, seats,
-- payments, shipments and history are preserved by the assignment/state routines.
create or replace function app.guard_vexere_auto_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- This trigger runs only for the dedicated Vexere auto-apply transaction.
  -- Do not use ticket/shipment/departure state as a veto against source authority.
  -- Keep the trigger as an explicit audit seam; all source-snapshot validation
  -- remains in sync_vexere_day/import_schedule and ordinary manual dispatch is
  -- unchanged because the transaction-local flag is absent.
  if current_setting('app.vexere_auto_apply', true) = 'on' then
    return new;
  end if;
  return new;
end;
$$;

revoke execute on function app.guard_vexere_auto_assignment() from public, anon, authenticated;
notify pgrst, 'reload schema';
