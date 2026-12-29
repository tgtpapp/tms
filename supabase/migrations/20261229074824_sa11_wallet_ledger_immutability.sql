create or replace function public.platform_wallet_ledger_reject_mutation()
returns trigger language plpgsql set search_path=''
as $$ begin raise exception 'SA11 ledger is append-only' using errcode='55000'; end $$;
create trigger platform_wallet_ledger_immutable
before update or delete on public.platform_wallet_ledger
for each row execute function public.platform_wallet_ledger_reject_mutation();
revoke all on function public.platform_wallet_ledger_reject_mutation() from public,anon,authenticated;
