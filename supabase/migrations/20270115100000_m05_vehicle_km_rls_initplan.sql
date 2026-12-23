-- M05: Evaluate tenant context and permission checks once per statement for vehicle_km.
-- The original SELECT policy accidentally repeated km.view twice with OR; removing
-- the duplicate preserves its boolean result and avoids repeated SECURITY DEFINER work.
alter policy vehicle_km_select on public.vehicle_km using (
  tenant_id = (select app.current_tenant_id())
  and (select app.has_permission('km.view'::text))
);

alter policy vehicle_km_write_del on public.vehicle_km using (
  tenant_id = (select app.current_tenant_id())
  and (select app.has_permission('km.delete'::text))
);

alter policy vehicle_km_write_ins on public.vehicle_km with check (
  tenant_id = (select app.current_tenant_id())
  and (select app.has_permission('km.add'::text))
);

alter policy vehicle_km_write_upd on public.vehicle_km
  using (
    tenant_id = (select app.current_tenant_id())
    and (select app.has_permission('km.edit'::text))
  )
  with check (
    tenant_id = (select app.current_tenant_id())
    and (select app.has_permission('km.edit'::text))
  );
