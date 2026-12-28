-- M04: the deferred ledger trigger runs at COMMIT after SECURITY DEFINER RPCs return.
-- At that point the caller role is restored and ledger_lines RLS hides counterpart lines
-- (e.g. doanh_thu_hang has holder_id NULL) from ordinary sellers. Run the invariant
-- check as the function owner so it can see every line of this transaction.
create or replace function app.ledger_check_balance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (
    select coalesce(sum(debit), 0) - coalesce(sum(credit), 0)
    from public.ledger_lines
    where tenant_id = new.tenant_id
      and txn_id = new.txn_id
  ) <> 0 then
    raise exception 'Bút toán không cân (Nợ ≠ Có)' using errcode = '23514';
  end if;
  return null;
end;
$$;

revoke execute on function app.ledger_check_balance() from public, anon, authenticated;
