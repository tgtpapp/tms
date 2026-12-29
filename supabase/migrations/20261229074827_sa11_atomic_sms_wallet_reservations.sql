-- SA11 atomic OTP reservation and settlement. Only server-side service_role may call these RPCs.
create unique index if not exists platform_wallet_one_sms_hold_per_request
on public.platform_wallet_ledger(reference_type,reference_id)
where entry_type='sms_hold';
create unique index if not exists platform_wallet_one_sms_charge_per_request
on public.platform_wallet_ledger(reference_type,reference_id)
where entry_type='sms_charge';
create unique index if not exists platform_wallet_one_sms_release_per_request
on public.platform_wallet_ledger(reference_type,reference_id)
where entry_type='hold_release';

create or replace function public.platform_wallet_sms_hold(
  p_reference_id text,p_idempotency_key text,p_amount_vnd bigint,p_metadata jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_existing public.platform_wallet_ledger; v_balance bigint; v_id uuid;
begin
  if coalesce(auth.role(),'') <> 'service_role' then raise exception 'Chỉ dịch vụ SMS phía máy chủ được giữ phí' using errcode='42501'; end if;
  if p_reference_id is null or length(p_reference_id) not between 1 and 128
     or p_idempotency_key is null or length(p_idempotency_key) not between 8 and 128
     or p_amount_vnd is null or p_amount_vnd < 1 or p_amount_vnd > 100000 then
    raise exception 'Thông tin giữ phí OTP không hợp lệ' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tms-platform-wallet-ledger',0));
  select * into v_existing from public.platform_wallet_ledger where idempotency_key=p_idempotency_key;
  if found then
    if v_existing.entry_type <> 'sms_hold' or v_existing.reference_id <> p_reference_id or v_existing.amount_vnd <> -p_amount_vnd then
      raise exception 'Idempotency key đã được dùng cho giao dịch khác' using errcode='23505';
    end if;
    return jsonb_build_object('ok',true,'duplicate',true,'ledger_id',v_existing.id,'held_vnd',p_amount_vnd);
  end if;
  if exists(select 1 from public.platform_wallet_ledger where reference_type='sms_request' and reference_id=p_reference_id) then
    raise exception 'Mã yêu cầu SMS đã tồn tại trong sổ cái' using errcode='23505';
  end if;
  select coalesce(sum(amount_vnd),0) into v_balance from public.platform_wallet_ledger;
  if v_balance < p_amount_vnd then raise exception 'Số dư ví không đủ' using errcode='P0001'; end if;
  insert into public.platform_wallet_ledger(entry_type,amount_vnd,reference_type,reference_id,idempotency_key,description,metadata)
  values('sms_hold',-p_amount_vnd,'sms_request',p_reference_id,p_idempotency_key,'Giữ phí xác minh SMS',coalesce(p_metadata,'{}'::jsonb))
  returning id into v_id;
  return jsonb_build_object('ok',true,'duplicate',false,'ledger_id',v_id,'held_vnd',p_amount_vnd);
end $$;

create or replace function public.platform_wallet_sms_settle(
  p_reference_id text,p_actual_cost_vnd bigint,p_idempotency_key text
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_hold public.platform_wallet_ledger; v_existing public.platform_wallet_ledger; v_hold_vnd bigint; v_release_id uuid; v_charge_id uuid;
begin
  if coalesce(auth.role(),'') <> 'service_role' then raise exception 'Chỉ dịch vụ SMS phía máy chủ được quyết toán' using errcode='42501'; end if;
  if p_reference_id is null or length(p_reference_id) not between 1 and 128
     or p_idempotency_key is null or length(p_idempotency_key) not between 8 and 128
     or p_actual_cost_vnd is null or p_actual_cost_vnd < 0 or p_actual_cost_vnd > 100000 then
    raise exception 'Thông tin quyết toán SMS không hợp lệ' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tms-platform-wallet-ledger',0));
  select * into v_existing from public.platform_wallet_ledger where idempotency_key=p_idempotency_key;
  if found then
    if v_existing.entry_type <> 'sms_charge' or v_existing.reference_id <> p_reference_id or v_existing.amount_vnd <> -p_actual_cost_vnd then
      raise exception 'Idempotency key quyết toán bị trùng khác nội dung' using errcode='23505';
    end if;
    return jsonb_build_object('ok',true,'duplicate',true,'charged_vnd',p_actual_cost_vnd);
  end if;
  select * into v_hold from public.platform_wallet_ledger where reference_type='sms_request' and reference_id=p_reference_id and entry_type='sms_hold' order by created_at desc limit 1 for update;
  if not found then raise exception 'Không tìm thấy khoản giữ phí' using errcode='P0002'; end if;
  if exists(select 1 from public.platform_wallet_ledger where reference_type='sms_request' and reference_id=p_reference_id and entry_type in ('sms_charge','hold_release')) then
    raise exception 'Yêu cầu SMS đã được quyết toán hoặc hoàn phí' using errcode='23505';
  end if;
  v_hold_vnd := -v_hold.amount_vnd;
  if p_actual_cost_vnd > v_hold_vnd then raise exception 'Chi phí thực tế vượt khoản đã giữ' using errcode='22003'; end if;
  insert into public.platform_wallet_ledger(entry_type,amount_vnd,reference_type,reference_id,idempotency_key,description,metadata)
  values('hold_release',v_hold_vnd,'sms_request',p_reference_id,'release:'||p_idempotency_key,'Giải phóng phần giữ phí SMS',jsonb_build_object('hold_ledger_id',v_hold.id))
  returning id into v_release_id;
  if p_actual_cost_vnd > 0 then
    insert into public.platform_wallet_ledger(entry_type,amount_vnd,reference_type,reference_id,idempotency_key,description,metadata)
    values('sms_charge',-p_actual_cost_vnd,'sms_request',p_reference_id,p_idempotency_key,'Phí xác minh SMS',jsonb_build_object('hold_ledger_id',v_hold.id))
    returning id into v_charge_id;
  end if;
  return jsonb_build_object('ok',true,'duplicate',false,'charged_vnd',p_actual_cost_vnd,'released_vnd',v_hold_vnd,'release_ledger_id',v_release_id,'charge_ledger_id',v_charge_id);
end $$;

create or replace function public.platform_wallet_sms_release(p_reference_id text,p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_hold public.platform_wallet_ledger; v_existing public.platform_wallet_ledger; v_release_id uuid; v_hold_vnd bigint;
begin
  if coalesce(auth.role(),'') <> 'service_role' then raise exception 'Chỉ dịch vụ SMS phía máy chủ được hoàn giữ phí' using errcode='42501'; end if;
  if p_reference_id is null or length(p_reference_id) not between 1 and 128 or p_idempotency_key is null or length(p_idempotency_key) not between 8 and 128 then
    raise exception 'Thông tin hoàn giữ phí không hợp lệ' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tms-platform-wallet-ledger',0));
  select * into v_existing from public.platform_wallet_ledger where idempotency_key=p_idempotency_key;
  if found then
    if v_existing.entry_type <> 'hold_release' or v_existing.reference_id <> p_reference_id then raise exception 'Idempotency key hoàn phí bị trùng' using errcode='23505'; end if;
    return jsonb_build_object('ok',true,'duplicate',true,'released_vnd',v_existing.amount_vnd);
  end if;
  select * into v_hold from public.platform_wallet_ledger where reference_type='sms_request' and reference_id=p_reference_id and entry_type='sms_hold' order by created_at desc limit 1 for update;
  if not found then raise exception 'Không tìm thấy khoản giữ phí' using errcode='P0002'; end if;
  if exists(select 1 from public.platform_wallet_ledger where reference_type='sms_request' and reference_id=p_reference_id and entry_type in ('sms_charge','hold_release')) then
    raise exception 'Yêu cầu SMS đã được quyết toán hoặc hoàn phí' using errcode='23505';
  end if;
  v_hold_vnd := -v_hold.amount_vnd;
  insert into public.platform_wallet_ledger(entry_type,amount_vnd,reference_type,reference_id,idempotency_key,description,metadata)
  values('hold_release',v_hold_vnd,'sms_request',p_reference_id,p_idempotency_key,'Hoàn phí giữ do gửi SMS thất bại',jsonb_build_object('hold_ledger_id',v_hold.id))
  returning id into v_release_id;
  return jsonb_build_object('ok',true,'duplicate',false,'released_vnd',v_hold_vnd,'ledger_id',v_release_id);
end $$;

revoke all on function public.platform_wallet_sms_hold(text,text,bigint,jsonb) from public,anon,authenticated;
revoke all on function public.platform_wallet_sms_settle(text,bigint,text) from public,anon,authenticated;
revoke all on function public.platform_wallet_sms_release(text,text) from public,anon,authenticated;
grant execute on function public.platform_wallet_sms_hold(text,text,bigint,jsonb) to service_role;
grant execute on function public.platform_wallet_sms_settle(text,bigint,text) to service_role;
grant execute on function public.platform_wallet_sms_release(text,text) to service_role;
