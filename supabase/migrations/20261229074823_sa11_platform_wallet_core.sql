-- SA11 platform wallet core. Ledger values are integer VND.
create table public.platform_wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  entry_type text not null check (entry_type in ('deposit_credit','sms_hold','sms_charge','hold_release','adjustment')),
  amount_vnd bigint not null check (amount_vnd <> 0),
  reference_type text not null,
  reference_id text not null,
  idempotency_key text not null unique,
  description text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (reference_type, reference_id, entry_type, idempotency_key)
);
create index platform_wallet_ledger_created_idx on public.platform_wallet_ledger (created_at desc, id desc);

create table public.platform_wallet_deposit_intents (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  amount_vnd bigint not null check (amount_vnd between 10000 and 500000000),
  status text not null default 'pending' check (status in ('pending','credited','expired','cancelled')),
  idempotency_key text not null unique,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  credited_at timestamptz,
  bank_transaction_id text unique,
  bank_reference text,
  metadata jsonb not null default '{}'::jsonb
);

create table public.platform_wallet_sms_pricing (
  id bigint generated always as identity primary key,
  price_per_otp_vnd integer not null check (price_per_otp_vnd between 1 and 100000),
  reason text not null default '',
  created_by uuid not null,
  created_at timestamptz not null default now()
);

alter table public.platform_wallet_ledger enable row level security;
alter table public.platform_wallet_deposit_intents enable row level security;
alter table public.platform_wallet_sms_pricing enable row level security;
revoke all on public.platform_wallet_ledger, public.platform_wallet_deposit_intents, public.platform_wallet_sms_pricing from anon, authenticated;
revoke all on sequence public.platform_wallet_sms_pricing_id_seq from anon, authenticated;

create or replace function public.platform_wallet_summary()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_balance bigint; v_credits bigint; v_charges bigint; v_holds bigint; v_pricing integer;
begin
  if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
  select coalesce(sum(amount_vnd),0) into v_balance from public.platform_wallet_ledger;
  select coalesce(sum(amount_vnd) filter (where entry_type='deposit_credit'),0),
         coalesce(-sum(amount_vnd) filter (where entry_type='sms_charge'),0),
         coalesce(-sum(amount_vnd) filter (where entry_type='sms_hold'),0)
    into v_credits,v_charges,v_holds from public.platform_wallet_ledger;
  select price_per_otp_vnd into v_pricing from public.platform_wallet_sms_pricing order by id desc limit 1;
  return jsonb_build_object('balance_vnd',v_balance,'total_credited_vnd',v_credits,
    'total_sms_charged_vnd',v_charges,'active_holds_vnd',v_holds,
    'price_per_otp_vnd',v_pricing,'currency','VND','backend_ready',true);
end $$;

create or replace function public.platform_wallet_ledger_list(p_limit integer default 50)
returns setof public.platform_wallet_ledger
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
  return query select * from public.platform_wallet_ledger order by created_at desc,id desc limit least(100,greatest(1,coalesce(p_limit,50)));
end $$;

create or replace function public.platform_wallet_deposit_intent_create(p_amount_vnd bigint,p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_row public.platform_wallet_deposit_intents;
begin
  if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
  if p_amount_vnd not between 10000 and 500000000 or p_idempotency_key is null or length(p_idempotency_key) not between 8 and 128 then
    raise exception 'Yêu cầu nạp tiền không hợp lệ' using errcode='22023';
  end if;
  insert into public.platform_wallet_deposit_intents(reference,amount_vnd,idempotency_key,created_by)
  values ('TMS'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,16)),p_amount_vnd,p_idempotency_key,auth.uid())
  on conflict (idempotency_key) do nothing;
  select * into v_row from public.platform_wallet_deposit_intents where idempotency_key=p_idempotency_key;
  if v_row.amount_vnd <> p_amount_vnd or v_row.created_by <> auth.uid() then
    raise exception 'Idempotency key đã được dùng cho yêu cầu khác' using errcode='23505';
  end if;
  return jsonb_build_object('id',v_row.id,'reference',v_row.reference,'amount_vnd',v_row.amount_vnd,'status',v_row.status,'created_at',v_row.created_at);
end $$;

create or replace function public.platform_wallet_sms_pricing_get()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_row public.platform_wallet_sms_pricing;
begin
  if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
  select * into v_row from public.platform_wallet_sms_pricing order by id desc limit 1;
  if not found then return jsonb_build_object('configured',false,'price_per_otp_vnd',null); end if;
  return jsonb_build_object('configured',true,'price_per_otp_vnd',v_row.price_per_otp_vnd,'reason',v_row.reason,'updated_at',v_row.created_at);
end $$;

create or replace function public.platform_wallet_sms_pricing_set(p_price_per_otp_vnd integer,p_reason text default '')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_id bigint;
begin
  if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
  if p_price_per_otp_vnd not between 1 and 100000 then raise exception 'Đơn giá OTP không hợp lệ' using errcode='22023'; end if;
  insert into public.platform_wallet_sms_pricing(price_per_otp_vnd,reason,created_by)
  values(p_price_per_otp_vnd,left(coalesce(p_reason,''),240),auth.uid()) returning id into v_id;
  perform public.platform_write_audit('update','platform_wallet_sms_pricing',v_id::text,
    jsonb_build_object('price_per_otp_vnd',p_price_per_otp_vnd,'reason',left(coalesce(p_reason,''),240)));
  return jsonb_build_object('ok',true,'id',v_id,'price_per_otp_vnd',p_price_per_otp_vnd);
end $$;

revoke all on function public.platform_wallet_summary() from public,anon;
revoke all on function public.platform_wallet_ledger_list(integer) from public,anon;
revoke all on function public.platform_wallet_deposit_intent_create(bigint,text) from public,anon;
revoke all on function public.platform_wallet_sms_pricing_get() from public,anon;
revoke all on function public.platform_wallet_sms_pricing_set(integer,text) from public,anon;
grant execute on function public.platform_wallet_summary() to authenticated;
grant execute on function public.platform_wallet_ledger_list(integer) to authenticated;
grant execute on function public.platform_wallet_deposit_intent_create(bigint,text) to authenticated;
grant execute on function public.platform_wallet_sms_pricing_get() to authenticated;
grant execute on function public.platform_wallet_sms_pricing_set(integer,text) to authenticated;

comment on table public.platform_wallet_ledger is 'SA11 append-only wallet ledger; all amounts are integer VND; no client table access.';
comment on table public.platform_wallet_deposit_intents is 'SA11 pending deposit references; never credited without trusted bank verification.';
comment on table public.platform_wallet_sms_pricing is 'SA11 versioned SMS OTP internal pricing.';
