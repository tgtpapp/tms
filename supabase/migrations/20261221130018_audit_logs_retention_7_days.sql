-- Giữ audit_logs trong 7 ngày; cron job hiện có gọi app.svc_purge_audit() hằng ngày.
create or replace function app.svc_purge_audit()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  n int;
begin
  delete from public.audit_logs a
  where a.created_at < now() - interval '7 days';
  get diagnostics n = row_count;
  return n;
end;
$function$;
