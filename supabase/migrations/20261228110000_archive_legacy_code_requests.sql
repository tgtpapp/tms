-- Must run before 20270113100000_remove_legacy_coding_agents_and_openrouter.sql,
-- which removes the source table after this migration has preserved its existing rows.
-- Preserve existing request records before the later cleanup migration removes the
-- obsolete coding-agent intake table. The archive remains inaccessible to app roles.
create table if not exists app.platform_code_requests_archive as
select r.*, now() as archived_at
from public.platform_code_requests r
where false;

alter table app.platform_code_requests_archive enable row level security;
revoke all on table app.platform_code_requests_archive from public, anon, authenticated, service_role;

insert into app.platform_code_requests_archive
select r.*, now()
from public.platform_code_requests r;
