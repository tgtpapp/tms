-- Keep the legacy overlap exclusion removed for Vexere source authority.
-- Manual dispatch intentionally permits operator-controlled overlaps too (see
-- 20261219190000_simplify_dispatch_assignment_rules.sql). Vexere sync records
-- its source collisions in vexere_assignment_conflicts; it never rewrites
-- another trip merely to satisfy an internal overlap rule.
alter table public.trip_crew
  drop constraint if exists trip_crew_no_overlap;

notify pgrst, 'reload schema';
