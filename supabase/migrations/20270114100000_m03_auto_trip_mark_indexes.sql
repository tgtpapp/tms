-- M03: Partial indexes for the once-per-minute automatic departure/arrival marker.
-- The predicates mirror app.svc_auto_trip_marks() exactly; no row data is changed.
create index if not exists trips_auto_depart_due_idx
  on public.trips (depart_at, tenant_id, id)
  where status = 'mo' and departed_at is null and vehicle_id is not null;

create index if not exists trips_auto_arrive_due_idx
  on public.trips (departed_at, tenant_id, id)
  where status = 'mo' and departed_at is not null and arrived_at is null;
