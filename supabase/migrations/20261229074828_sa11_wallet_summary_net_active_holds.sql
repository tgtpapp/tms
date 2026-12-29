create or replace function public.platform_wallet_summary()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_balance bigint; v_credits bigint; v_charges bigint; v_holds bigint; v_pricing integer;
begin
  if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
  select coalesce(sum(amount_vnd),0) into v_balance from public.platform_wallet_ledger;
  select coalesce(sum(amount_vnd) filter (where entry_type='deposit_credit'),0),
         coalesce(-sum(amount_vnd) filter (where entry_type='sms_charge'),0),
         coalesce(-sum(amount_vnd) filter (where entry_type in ('sms_hold','hold_release')),0)
    into v_credits,v_charges,v_holds from public.platform_wallet_ledger;
  select price_per_otp_vnd into v_pricing from public.platform_wallet_sms_pricing order by id desc limit 1;
  return jsonb_build_object('balance_vnd',v_balance,'total_credited_vnd',v_credits,
    'total_sms_charged_vnd',v_charges,'active_holds_vnd',v_holds,
    'price_per_otp_vnd',v_pricing,'currency','VND','backend_ready',true);
end $$;
