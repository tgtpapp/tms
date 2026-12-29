-- Explicit deny policies complement revoked table grants. Super Admin access is via guarded SECURITY DEFINER RPCs only.
create policy platform_wallet_ledger_deny_direct_access on public.platform_wallet_ledger
for all to anon, authenticated using (false) with check (false);
create policy platform_wallet_deposit_intents_deny_direct_access on public.platform_wallet_deposit_intents
for all to anon, authenticated using (false) with check (false);
create policy platform_wallet_sms_pricing_deny_direct_access on public.platform_wallet_sms_pricing
for all to anon, authenticated using (false) with check (false);
