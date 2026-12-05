-- =====================================================================
-- Nhắn tin cho AI để lưu vé + lịch chạy (dán tin Vexere / tin khách gửi).
-- - Thêm 2 trạng thái ghế có tiền riêng: 'coc' (khách đã cọc) và 'giu_cho' (giữ chỗ, chưa cọc).
--   Cả 2 đang giữ ghế (chống bán trùng) nhưng KHÔNG ghi tiền vào sổ cái: tiền chỉ ghi khi Thu tiền
--   (pay_booking / crew_collect) hoặc Nhận cọc (deposit_booking). Vé 'coc' để số tiền cọc ở cột deposit;
--   vé 'coc' / 'giu_cho' giữ tới giờ chạy (hold_until = null), không tự nhả theo phút.
-- - Các hàm sẵn có nhận thêm 2 trạng thái: chỗ đọc "vé còn hiệu lực" thêm coc / giu_cho; chỗ xử lý tiền
--   chốt theo 'dat' / 'da_tt' giữ nguyên để vé cọc / giữ chỗ không bị tính là đã thu tiền.
-- - Nhật ký thao tác AI (bảng ai_actions) để Hoàn tác lần ghi gần nhất, xóa cùng nhật ký 90 ngày.
-- - Hàm ghi: public.ai_apply (lịch chạy + vé trong 1 lần), public.ai_schedule_preview (bảng so sánh),
--   public.ai_undo (hoàn tác lần ghi). Vé ghi thẳng bằng mã vé TMS, đúng tenant_id; AI không chọn bảng / SQL.
-- =====================================================================

-- ---------------------------------------------------------------- 1. Trạng thái ghế
alter table public.seat_inventory drop constraint seat_inventory_status_check;
alter table public.seat_inventory add constraint seat_inventory_status_check
  check (status in ('giu', 'dat', 'coc', 'giu_cho', 'da_tt', 'cho_xep', 'het_han', 'huy'));
alter table public.seat_inventory drop constraint seat_no_double_sale;
alter table public.seat_inventory add constraint seat_no_double_sale exclude using gist
  (tenant_id with =, trip_id with =, seat_label with =, int4range(from_idx, to_idx) with &&)
  where (status in ('giu', 'dat', 'coc', 'giu_cho', 'da_tt'));
alter table public.seat_inventory add constraint seat_inventory_coc_hold check (status not in ('coc', 'giu_cho') or hold_until is null);
alter table public.seat_inventory add constraint seat_inventory_giu_cho_coc check (status <> 'giu_cho' or deposit = 0);
alter table public.seat_inventory add constraint seat_inventory_coc_tien check (status <> 'coc' or deposit > 0);

-- ---------------------------------------------------------------- 2. Nhật ký thao tác AI
create table public.ai_actions (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id),
  kind        text not null check (kind in ('ve', 'lich', 'ca_hai')),
  summary     text,
  trip_ids    uuid[] not null default '{}',
  ticket_ids  uuid[] not null default '{}',
  booking_ids uuid[] not null default '{}',
  reverted_at timestamptz,
  reverted_by uuid,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  unique (tenant_id, id)
);
create index ai_actions_recent_idx on public.ai_actions (tenant_id, created_at desc);
-- đọc nhanh nhật ký theo mã vé trong lần ghi
create index ai_actions_ticket_idx on public.ai_actions using gin (ticket_ids);
alter table public.ai_actions enable row level security;
create policy ai_actions_read on public.ai_actions for select to authenticated
  using (tenant_id = app.current_tenant_id()
         and (app.has_permission('sell.view') or app.has_permission('trip.view')));
revoke all on public.ai_actions from public, anon, authenticated;
grant select on public.ai_actions to authenticated;
grant all on public.ai_actions to service_role;

-- Nhật ký thao tác AI giữ cùng số ngày với nhật ký thao tác (mặc định 90 ngày, đổi theo nhà xe)
create or replace function app.svc_purge_audit()
returns int
language plpgsql security definer set search_path = ''
as $$
declare n int; m int;
begin
  delete from public.audit_logs a
  where a.created_at < now() - make_interval(days => greatest(30, case when a.tenant_id is null then 90
                                                                 else app.setting_int(a.tenant_id, 'nhat_ky.giu_ngay', 90) end));
  get diagnostics n = row_count;
  delete from public.ai_actions x
  where x.created_at < now() - make_interval(days => greatest(30, app.setting_int(x.tenant_id, 'nhat_ky.giu_ngay', 90)));
  get diagnostics m = row_count;
  return n + m;
end;
$$;
revoke execute on function app.svc_purge_audit() from public, anon, authenticated;
grant execute on function app.svc_purge_audit() to service_role;

-- ---------------------------------------------------------------- 3. Hàm sẵn có nhận thêm 'coc' / 'giu_cho'

/** Nhả ghế hết hạn: chỉ vé 'giu' / 'dat' giữ theo phút; cọc / giữ chỗ giữ tới giờ chạy */
create or replace function app.release_expired(p_tenant uuid, p_trip uuid default null)
returns int
language plpgsql security definer set search_path = ''
as $$
declare v_n int;
begin
  update public.seat_inventory set status = 'het_han'
  where (p_tenant is null or tenant_id = p_tenant) and (p_trip is null or trip_id = p_trip)
    and status in ('giu', 'dat') and hold_until is not null and hold_until < now();
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

/** Đổi xe: vé cọc / giữ chỗ cũng phải có ghế trên sơ đồ xe mới */
create or replace function app.check_trip_type_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_type uuid;
begin
  if new.vehicle_id is distinct from old.vehicle_id and new.vehicle_id is not null then
    select vehicle_type_id into v_type from public.vehicles where id = new.vehicle_id and tenant_id = new.tenant_id;
    if new.vehicle_type_id is null then
      new.vehicle_type_id := v_type;
    elsif v_type <> new.vehicle_type_id then
      if exists (select 1 from public.seat_inventory s where s.tenant_id = new.tenant_id and s.trip_id = new.id
                   and s.status in ('giu', 'dat', 'coc', 'giu_cho', 'da_tt')
                   and not exists (select 1 from public.vehicle_type_seats v where v.tenant_id = s.tenant_id
                                     and v.vehicle_type_id = v_type and v.label = s.seat_label)) then
        raise exception 'Xe khác loại sơ đồ ghế: có vé đã bán ở ghế không có trên xe mới' using errcode = '22023';
      end if;
      new.vehicle_type_id := v_type;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.set_trip_vehicle_type(p_trip_id uuid, p_vehicle_type_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_tid uuid := app.current_tenant_id();
begin
  if v_tid is null or not app.has_permission('trip.edit') then
    raise exception 'Không có quyền điều hành' using errcode = '42501';
  end if;
  if not exists (select 1 from public.vehicle_types where id = p_vehicle_type_id and tenant_id = v_tid) then
    raise exception 'Không tìm thấy loại xe' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.seat_inventory s where s.tenant_id = v_tid and s.trip_id = p_trip_id and s.status in ('giu', 'dat', 'coc', 'giu_cho', 'da_tt')
               and not exists (select 1 from public.vehicle_type_seats v where v.tenant_id = v_tid
                                 and v.vehicle_type_id = p_vehicle_type_id and v.label = s.seat_label)) then
    raise exception 'Có vé đã bán ở ghế không có trên sơ đồ mới' using errcode = '22023';
  end if;
  update public.trips set vehicle_type_id = p_vehicle_type_id where id = p_trip_id and tenant_id = v_tid;
  if not found then
    raise exception 'Không tìm thấy chuyến' using errcode = 'P0002';
  end if;
end;
$$;

/** Chuyến đã xuất bến: vé cọc / giữ chỗ vẫn thu tiền được */
create or replace function app.seat_lock_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  o jsonb;
  n jsonb;
  k text;
begin
  -- đang phục hồi dữ liệu cũ từ Drive: không chặn
  if current_setting('app.chuyen_du_lieu', true) = 'on' then return coalesce(new, old); end if;
  if tg_op = 'INSERT' then
    if app.trip_locked(new.tenant_id, new.trip_id) then
      raise exception 'Chuyến đã xuất bến: không bán thêm. Cần quản trị mở khóa' using errcode = '42501';
    end if;
    return new;
  end if;
  if not app.trip_locked(old.tenant_id, old.trip_id) and not app.trip_locked(new.tenant_id, new.trip_id) then
    return new;
  end if;
  o := to_jsonb(old);
  n := to_jsonb(new);
  for k in select jsonb_object_keys(n) loop
    continue when k in ('boarded', 'paid_at', 'paid_by', 'pay_method', 'hold_until', 'updated_at', 'status', 'printed_at', 'print_count',
                        'crew_call', 'crew_call_at', 'no_show', 'dropped', 'crew_by');
    if o -> k is distinct from n -> k then
      raise exception 'Chuyến đã xuất bến: không sửa vé. Cần quản trị mở khóa' using errcode = '42501';
    end if;
  end loop;
  if old.status is distinct from new.status
     and not ((old.status in ('dat', 'coc', 'giu_cho') and new.status = 'da_tt')
              or (old.status in ('giu', 'dat', 'coc', 'giu_cho') and new.status = 'het_han')) then
    raise exception 'Chuyến đã xuất bến: không hủy / đổi vé. Cần quản trị mở khóa' using errcode = '42501';
  end if;
  return new;
end;
$$;

/** Thông báo lái xe khi có khách mới (vé cọc / giữ chỗ cũng là khách mới) */
create or replace function app.notify_seats_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare r record;
begin
  if current_setting('app.chuyen_du_lieu', true) = 'on' then return null; end if;
  for r in select n.tenant_id, n.trip_id, coalesce(nullif(n.passenger_phone, ''), b.customer_phone, '') phone, count(*) k
           from new_rows n left join public.bookings b on b.tenant_id = n.tenant_id and b.id = n.booking_id
           where n.status in ('dat', 'coc', 'giu_cho', 'da_tt')
           group by 1, 2, 3
  loop
    if app.trip_today(r.tenant_id, r.trip_id) then
      perform app.notify_crew(r.tenant_id, r.trip_id, format('Thêm %s khách %s', r.k, nullif(r.phone, '')));
    end if;
  end loop;
  return null;
end;
$$;

create or replace function app.notify_seats_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare r record;
begin
  -- khách mới (giữ ghế → cọc / đặt / đã thanh toán)
  for r in select n.tenant_id, n.trip_id, coalesce(nullif(n.passenger_phone, ''), b.customer_phone, '') phone, count(*) k
           from new_rows n join old_rows o on o.id = n.id
           left join public.bookings b on b.tenant_id = n.tenant_id and b.id = n.booking_id
           where n.status in ('dat', 'coc', 'giu_cho', 'da_tt') and o.status not in ('dat', 'coc', 'giu_cho', 'da_tt')
             and n.trip_id = o.trip_id
           group by 1, 2, 3
  loop
    if app.trip_today(r.tenant_id, r.trip_id) then
      perform app.notify_crew(r.tenant_id, r.trip_id, format('Thêm %s khách %s', r.k, nullif(r.phone, '')));
    end if;
  end loop;
  -- hủy vé / hết hạn giữ chỗ
  for r in select n.tenant_id, n.trip_id, n.status, coalesce(nullif(n.passenger_phone, ''), b.customer_phone, '') phone, count(*) k
           from new_rows n join old_rows o on o.id = n.id
           left join public.bookings b on b.tenant_id = n.tenant_id and b.id = n.booking_id
           where o.status in ('dat', 'coc', 'giu_cho', 'da_tt') and n.status in ('huy', 'het_han') and n.trip_id = o.trip_id
           group by 1, 2, 3, 4
  loop
    if app.trip_today(r.tenant_id, r.trip_id) then
      perform app.notify_crew(r.tenant_id, r.trip_id,
        format('Khách %s %s (%s ghế)', coalesce(nullif(r.phone, ''), 'không SĐT'), case when r.status = 'huy' then 'hủy vé' else 'hết hạn giữ chỗ, đã nhả' end, r.k));
    end if;
  end loop;
  -- chuyển vé sang chuyến khác
  for r in select n.tenant_id, o.trip_id old_trip, n.trip_id new_trip, coalesce(nullif(n.passenger_phone, ''), b.customer_phone, '') phone, count(*) k
           from new_rows n join old_rows o on o.id = n.id
           left join public.bookings b on b.tenant_id = n.tenant_id and b.id = n.booking_id
           where n.trip_id <> o.trip_id and n.status in ('dat', 'coc', 'giu_cho', 'da_tt')
           group by 1, 2, 3, 4
  loop
    if app.trip_today(r.tenant_id, r.old_trip) then
      perform app.notify_crew(r.tenant_id, r.old_trip, format('Khách %s chuyển sang chuyến %s', coalesce(nullif(r.phone, ''), 'không SĐT'),
        coalesce(split_part(app.trip_label(r.tenant_id, r.new_trip), ' · ', 1), '?')));
    end if;
    if app.trip_today(r.tenant_id, r.new_trip) then
      perform app.notify_crew(r.tenant_id, r.new_trip, format('Thêm %s khách %s (chuyển từ chuyến %s)', r.k, coalesce(nullif(r.phone, ''), ''),
        coalesce(split_part(app.trip_label(r.tenant_id, r.old_trip), ' · ', 1), '?')));
    end if;
  end loop;
  -- lái xe báo khách thuê bao / khách báo hủy → người bán vé đó
  for r in select n.tenant_id, n.trip_id, n.crew_call, b.created_by, coalesce(nullif(n.passenger_phone, ''), b.customer_phone, '') phone
           from new_rows n join old_rows o on o.id = n.id
           join public.bookings b on b.tenant_id = n.tenant_id and b.id = n.booking_id
           where n.crew_call in ('thue_bao', 'bao_huy') and o.crew_call is distinct from n.crew_call
           group by 1, 2, 3, 4, 5
  loop
    perform app.notify_user(r.tenant_id, r.created_by, 'lai_xe_bao', 'Lái xe báo · chuyến ' || coalesce(app.trip_label(r.tenant_id, r.trip_id), ''),
      format('Khách %s %s', coalesce(nullif(r.phone, ''), 'không SĐT'), case when r.crew_call = 'thue_bao' then 'thuê bao / không nghe máy' else 'báo hủy, cần xử lý vé' end),
      r.trip_id);
  end loop;
  return null;
end;
$$;

/** Thu tiền vé: thu được vé đặt chỗ, vé cọc và vé giữ chỗ; vé cọc / giữ chỗ có cọc chỉ thu phần còn lại (giá - đã cọc) */
create or replace function public.pay_booking(p_booking_id uuid, p_ticket_ids uuid[], p_method text default 'tien_mat')
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_b public.bookings;
  v_total bigint;
  v_n int;
begin
  if v_tid is null or not app.has_permission('sell.add') then
    raise exception 'Không có quyền bán vé' using errcode = '42501';
  end if;
  if coalesce(p_method, '') not in ('tien_mat', 'chuyen_khoan') then
    raise exception 'Chọn tiền mặt hoặc chuyển khoản' using errcode = '22023';
  end if;
  select * into v_b from public.bookings where id = p_booking_id and tenant_id = v_tid for update;
  if not found then
    raise exception 'Không tìm thấy đơn vé' using errcode = 'P0002';
  end if;
  perform app.release_expired(v_tid, null);
  with paid as (
    update public.seat_inventory set status = 'da_tt', paid_at = now(), paid_by = auth.uid(), hold_until = null, pay_method = p_method
    where tenant_id = v_tid and booking_id = p_booking_id and status in ('dat', 'coc', 'giu_cho') and (p_ticket_ids is null or id = any (p_ticket_ids))
    returning price - coalesce(deposit, 0) as price
  )
  select coalesce(sum(price), 0), count(*) into v_total, v_n from paid;
  if v_n = 0 then
    if exists (select 1 from public.seat_inventory where tenant_id = v_tid and booking_id = p_booking_id and status = 'da_tt') then
      return 0;   -- đã thu rồi (bấm 2 lần)
    end if;
    raise exception 'Chỗ đặt đã hết hạn hoặc đã hủy' using errcode = '22023';
  end if;
  perform app.post_sale(v_tid, p_booking_id, v_total,
                        case p_method when 'chuyen_khoan' then 'Nhận chuyển khoản vé ' else 'Thu tiền vé ' end || v_b.code, p_method);
  return v_total;
end;
$$;

/** Thu tiền trên xe: vé đặt chỗ, vé cọc và vé giữ chỗ đều thu được; vé đã cọc chỉ thu phần còn lại (giá - đã cọc) */
create or replace function public.crew_collect(p_ticket_id uuid, p_method text)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_s public.seat_inventory;
  v_code text;
  v_due int;
  v_m text := case when p_method = 'chuyen_khoan' then 'chuyen_khoan' else 'tien_mat' end;
begin
  select * into v_s from public.seat_inventory where id = p_ticket_id and tenant_id = v_tid for update;
  if v_tid is null or not found or not app.is_my_trip(v_s.trip_id) then
    raise exception 'Không tìm thấy vé' using errcode = 'P0002';
  end if;
  if v_s.status = 'da_tt' then return 0; end if;   -- đã thu (bấm 2 lần)
  if v_s.status not in ('dat', 'coc', 'giu_cho') then raise exception 'Vé không còn hiệu lực' using errcode = '22023'; end if;
  v_due := greatest(v_s.price - coalesce(v_s.deposit, 0), 0);
  update public.seat_inventory set status = 'da_tt', paid_at = now(), paid_by = auth.uid(), hold_until = null, pay_method = v_m,
         boarded = true, no_show = false
  where id = p_ticket_id;
  select code into v_code from public.bookings where tenant_id = v_tid and id = v_s.booking_id;
  if v_due > 0 then
    perform app.post_sale(v_tid, v_s.booking_id, v_due,
      'Thu trên xe vé ' || coalesce(v_code, '') || ' ghế ' || v_s.seat_label || case when v_m = 'chuyen_khoan' then ' (chuyển khoản)' else '' end, v_m);
  end if;
  return v_due;
end;
$$;

/** Báo Zalo cho khách: vé cọc / giữ chỗ cũng gửi (trước đây chỉ vé đặt chỗ / đã trả) */
create or replace function app.zalo_on_ticket()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if current_setting('app.chuyen_du_lieu', true) = 'on' then return null; end if;
  if new.status in ('dat', 'coc', 'giu_cho', 'da_tt') and (tg_op = 'INSERT' or old.status not in ('dat', 'coc', 'giu_cho', 'da_tt')) then
    perform app.zalo_enqueue(new.tenant_id, 've', new.booking_id,
      coalesce((select b.customer_phone from public.bookings b where b.tenant_id = new.tenant_id and b.id = new.booking_id), new.passenger_phone));
  end if;
  return null;
end;
$$;

/** Dựng lại thứ tự điểm của vé khi tuyến đổi điểm dừng: vé cọc / giữ chỗ cũng phải theo */
create or replace function app.reindex_route_seats(p_tenant uuid, p_route uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.seat_inventory s set from_idx = s.from_idx + 100000, to_idx = s.to_idx + 100000
  from public.trips t
  where t.tenant_id = s.tenant_id and t.id = s.trip_id and t.tenant_id = p_tenant and t.route_id = p_route
    and not app.trip_locked(t.tenant_id, t.id) and s.status in ('giu', 'dat', 'coc', 'giu_cho', 'da_tt')
    and app.stop_idx(p_tenant, p_route, t.direction, s.from_stop_id) is not null
    and app.stop_idx(p_tenant, p_route, t.direction, s.to_stop_id) is not null
    and (s.from_idx, s.to_idx) is distinct from (app.stop_idx(p_tenant, p_route, t.direction, s.from_stop_id),
                                                 app.stop_idx(p_tenant, p_route, t.direction, s.to_stop_id));
  update public.seat_inventory s
  set from_idx = app.stop_idx(p_tenant, p_route, t.direction, s.from_stop_id),
      to_idx = app.stop_idx(p_tenant, p_route, t.direction, s.to_stop_id)
  from public.trips t
  where t.tenant_id = s.tenant_id and t.id = s.trip_id and t.tenant_id = p_tenant and t.route_id = p_route
    and not app.trip_locked(t.tenant_id, t.id)
    and app.stop_idx(p_tenant, p_route, t.direction, s.from_stop_id) is not null
    and app.stop_idx(p_tenant, p_route, t.direction, s.to_stop_id) is not null
    and (s.from_idx, s.to_idx) is distinct from (app.stop_idx(p_tenant, p_route, t.direction, s.from_stop_id),
                                                 app.stop_idx(p_tenant, p_route, t.direction, s.to_stop_id));
end;
$$;

/** Lịch chạy theo tuyến: bỏ giờ chỉ khi chuyến chưa có vé cọc / giữ chỗ */
create or replace function public.save_timetable(p_route_id uuid, p_direction text, p_valid_from date, p_valid_to date, p_note text,
                                                 p_items jsonb, p_stop_ids uuid[])
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  e jsonb;
  v_id uuid;
  v_time time;
  v_rule text;
  v_days int[];
  v_type uuid;
  v_biz text;
  v_saved int := 0;
  v_stopped int := 0;
  v_cancel int := 0;
  v_sid uuid;
  v_n int;
begin
  if v_tid is null or not app.has_permission('trip.edit') then
    raise exception 'Không có quyền điều hành' using errcode = '42501';
  end if;
  if not exists (select 1 from public.routes where id = p_route_id and tenant_id = v_tid and is_active) then
    raise exception 'Không tìm thấy tuyến' using errcode = 'P0002';
  end if;
  if p_direction not in ('di', 've') then
    raise exception 'Chọn chiều chạy' using errcode = '22023';
  end if;
  if app.route_minutes(v_tid, p_route_id) <= 0 then
    raise exception 'Tuyến chưa có thời gian chạy: khai số phút đến điểm cuối ở mục Tuyến' using errcode = '22023';
  end if;
  if p_valid_to is not null and p_valid_to < coalesce(p_valid_from, app.local_today()) then
    raise exception 'Ngày kết thúc phải sau ngày bắt đầu' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]')) <> 'array' then
    raise exception 'Bảng giờ không hợp lệ' using errcode = '22023';
  end if;

  -- Bỏ giờ
  foreach v_sid in array coalesce(p_stop_ids, '{}') loop
    if exists (select 1 from public.schedules where id = v_sid and tenant_id = v_tid and route_id = p_route_id
                 and direction = p_direction and is_active) then
      perform public.stop_schedule(v_sid, app.local_today() + 1, 'Bỏ giờ khỏi lịch chạy');
      v_stopped := v_stopped + 1;
    end if;
  end loop;

  for e in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    begin
      v_time := (e ->> 'depart_time')::time;
    exception when others then
      raise exception 'Giờ chạy không hợp lệ: %', e ->> 'depart_time' using errcode = '22023';
    end;
    if v_time is null then
      raise exception 'Thiếu giờ chạy' using errcode = '22023';
    end if;
    v_rule := coalesce(e ->> 'day_rule', 'thu');
    if v_rule not in ('thu', 'chan', 'le') then
      raise exception 'Ngày chạy không hợp lệ' using errcode = '22023';
    end if;
    v_days := case when jsonb_typeof(e -> 'days') = 'array'
                then (select array_agg(distinct x::int order by x::int) from jsonb_array_elements_text(e -> 'days') x where x ~ '^[1-7]$')
              end;
    if v_days is null and v_rule <> 'thu' then v_days := '{1,2,3,4,5,6,7}'; end if;
    if v_days is null and jsonb_typeof(e -> 'days') is null then v_days := '{1,2,3,4,5,6,7}'; end if;
    if v_rule = 'thu' and coalesce(cardinality(v_days), 0) = 0 then
      raise exception 'Giờ % chưa chọn thứ chạy', to_char(v_time, 'HH24:MI') using errcode = '22023';
    end if;
    v_type := nullif(e ->> 'vehicle_type_id', '')::uuid;
    if v_type is not null and not exists (select 1 from public.vehicle_types where id = v_type and tenant_id = v_tid) then
      raise exception 'Không tìm thấy loại xe' using errcode = 'P0002';
    end if;
    v_biz := coalesce(e ->> 'business_type', 'tuyen_co_dinh');
    if v_biz not in ('tuyen_co_dinh', 'hop_dong') then
      raise exception 'Loại hình kinh doanh không hợp lệ' using errcode = '22023';
    end if;
    if length(coalesce(e ->> 'trip_no', '')) > 20 then
      raise exception 'Số tài tối đa 20 ký tự' using errcode = '22023';
    end if;

    v_id := nullif(e ->> 'id', '')::uuid;
    if v_id is null then
      begin
        insert into public.schedules (tenant_id, route_id, direction, depart_time, days_of_week, day_rule, valid_from, valid_to, note,
                                      registered_time, trip_no, vehicle_type_id, business_type)
        values (v_tid, p_route_id, p_direction, v_time, v_days, v_rule, coalesce(p_valid_from, app.local_today()), p_valid_to,
                nullif(trim(p_note), ''), nullif(e ->> 'registered_time', '')::time, nullif(trim(e ->> 'trip_no'), ''), v_type, v_biz);
      exception when unique_violation then
        raise exception 'Giờ % đã có trong lịch chạy của tuyến này', to_char(v_time, 'HH24:MI') using errcode = '23505';
      end;
    else
      update public.schedules
      set registered_time = nullif(e ->> 'registered_time', '')::time, trip_no = nullif(trim(e ->> 'trip_no'), ''),
          days_of_week = v_days, day_rule = v_rule, business_type = v_biz, vehicle_type_id = v_type,
          valid_to = p_valid_to, note = coalesce(nullif(trim(p_note), ''), note)
      where id = v_id and tenant_id = v_tid and route_id = p_route_id and direction = p_direction and is_active;
      if not found then
        raise exception 'Không tìm thấy giờ chạy %', to_char(v_time, 'HH24:MI') using errcode = 'P0002';
      end if;
      -- Chuyến đã tạo từ ngày mai không còn đúng ngày chạy mới: hủy nếu chưa bán vé, chưa xếp xe
      update public.trips t set status = 'huy', cancel_reason = 'Đổi ngày chạy trong lịch chạy'
      where t.tenant_id = v_tid and t.schedule_id = v_id and t.status = 'mo' and t.service_date > app.local_today()
        and t.vehicle_id is null and not app.schedule_runs_on(v_rule, v_days, t.service_date)
        and not exists (select 1 from public.seat_inventory si where si.tenant_id = v_tid and si.trip_id = t.id
                          and si.status in ('giu', 'dat', 'coc', 'giu_cho', 'da_tt', 'cho_xep'));
      get diagnostics v_n = row_count;
      v_cancel := v_cancel + v_n;
      -- Loại xe mới áp cho chuyến tương lai chưa có sơ đồ ghế
      update public.trips set vehicle_type_id = v_type
      where tenant_id = v_tid and schedule_id = v_id and service_date >= app.local_today() and vehicle_type_id is null and v_type is not null;
    end if;
    v_saved := v_saved + 1;
  end loop;

  v_n := app.generate_trips_for(v_tid, case when app.auto_trips(v_tid) then app.trip_until(v_tid) else app.local_today() - 1 end, null);
  return jsonb_build_object('saved', v_saved, 'stopped', v_stopped, 'created_trips', v_n, 'cancelled_trips', v_cancel);
end;
$$;

-- ---------------------------------------------------------------- 4. Tra tuyến / chuyến / ghế / điểm cho AI
/** Khóa so tuyến hai chiều: "A - B" → "a|b"; đảo được thành "b|a" */
create function app.ai_route_key(p text)
returns text
language sql immutable set search_path = ''
as $$
  select case when app.stop_key(p) = '' then '' else
    (select string_agg(x, '|' order by i) from unnest(string_to_array(app.stop_key(p), ' - ')) with ordinality u(x, i))
  end
$$;
revoke execute on function app.ai_route_key(text) from public, anon, authenticated;

/** Đảo hai đầu của "A - B" (giữ nguyên nếu không có dấu ngăn) */
create function app.ai_route_swap(p text)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := regexp_replace(app.stop_key(p), '\s*(→|⇄|->|<-|—|–)\s*', ' - ', 'g');
  v_parts text[];
begin
  v_parts := string_to_array(v, ' - ');
  if cardinality(v_parts) <> 2 then return ''; end if;
  return trim(v_parts[2]) || ' - ' || trim(v_parts[1]);
end;
$$;
revoke execute on function app.ai_route_swap(text) from public, anon, authenticated;

/** Tuyến theo tên / mã, nhận cả chiều xuôi và chiều ngược → [{route_id, direction}] (không có: []) */
create function app.ai_find_routes(p_tenant uuid, p_route text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_key text := app.ai_route_key(p_route);
  v_swap text := app.ai_route_key(app.ai_route_swap(p_route));
  v_code text := upper(trim(coalesce(p_route, '')));
  v_out jsonb := '[]'::jsonb;
  v_dir text;
  r record;
begin
  if v_key = '' then return v_out; end if;
  for r in select x.id, x.code, x.name, x.name_ve from public.routes x where x.tenant_id = p_tenant and x.is_active loop
    v_dir := null;
    if app.ai_route_key(r.name) = v_key or upper(trim(r.code)) = v_code then
      v_dir := 'di';
    elsif app.ai_route_key(coalesce(r.name_ve, '')) = v_key then
      v_dir := 've';
    elsif v_swap <> '' and app.ai_route_key(coalesce(r.name_ve, '')) = v_swap then
      v_dir := 'di';
    elsif v_swap <> '' and app.ai_route_key(r.name) = v_swap then
      v_dir := 've';
    end if;
    if v_dir is not null then
      v_out := v_out || jsonb_build_array(jsonb_build_object('route_id', r.id, 'name', r.name, 'direction', v_dir));
    end if;
  end loop;
  return v_out;
end;
$$;
revoke execute on function app.ai_find_routes(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- 5. Xem trước lịch chạy (bảng so sánh)
/** p_items: [{ngay, tuyen, gio, loai_xe, xe, lai}] → [{ngay, tuyen, gio, trip_id, trang_thai: moi|co|khac|khoa, ly_do}] */
create function public.ai_schedule_preview(p_items jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  e jsonb;
  v_out jsonb := '[]'::jsonb;
  v_route uuid;
  v_dir text;
  v_date date;
  v_time time;
  v_t public.trips;
  v_type uuid;
begin
  if v_tid is null or not (app.has_permission('sell.view') or app.can_issue_order() or app.has_permission('trip.view')) then
    raise exception 'Không có quyền' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]')) <> 'array' then
    raise exception 'Danh sách lịch chạy không hợp lệ' using errcode = '22023';
  end if;
  for e in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    v_route := null; v_dir := 'di'; v_t := null; v_type := null;
    begin v_date := nullif(e ->> 'ngay', '')::date; exception when others then v_date := null; end;
    begin v_time := nullif(e ->> 'gio', '')::time; exception when others then v_time := null; end;
    if v_date is null or v_time is null then
      v_out := v_out || jsonb_build_array(jsonb_build_object('ngay', e ->> 'ngay', 'tuyen', e ->> 'tuyen', 'gio', e ->> 'gio',
        'trang_thai', 'thieu', 'ly_do', 'Thiếu ngày hoặc giờ chạy'));
      continue;
    end if;
    select (x ->> 'route_id')::uuid, x ->> 'direction' into v_route, v_dir
    from jsonb_array_elements(app.ai_find_routes(v_tid, e ->> 'tuyen')) x limit 1;
    if v_route is null then
      v_out := v_out || jsonb_build_array(jsonb_build_object('ngay', v_date::text, 'tuyen', e ->> 'tuyen', 'gio', to_char(v_time, 'HH24:MI'),
        'trang_thai', 'thieu', 'ly_do', 'Không có tuyến này trong TMS'));
      continue;
    end if;
    select coalesce(nullif(trim(e ->> 'direction'), ''), v_dir) into v_dir;
    select * into v_t from public.trips t
    where t.tenant_id = v_tid and t.route_id = v_route and t.direction = v_dir and t.service_date = v_date
      and to_char(t.depart_at at time zone app.tenant_tz(v_tid), 'HH24:MI') = to_char(v_time, 'HH24:MI')
      and t.status = 'mo' limit 1;
    if nullif(e ->> 'loai_xe', '') is not null then
      select id into v_type from public.vehicle_types
      where tenant_id = v_tid and is_active and (app.stop_key(name) = app.stop_key(e ->> 'loai_xe') or code = e ->> 'loai_xe') limit 1;
    end if;
    if v_t.id is null then
      v_out := v_out || jsonb_build_array(jsonb_build_object('ngay', v_date::text, 'tuyen', e ->> 'tuyen', 'direction', v_dir,
        'gio', to_char(v_time, 'HH24:MI'), 'route_id', v_route, 'trang_thai', 'moi', 'ly_do', 'Chưa có chuyến: sẽ thêm'));
    elsif v_t.departed_at is not null and v_t.edit_unlocked_at is null then
      v_out := v_out || jsonb_build_array(jsonb_build_object('ngay', v_date::text, 'tuyen', e ->> 'tuyen', 'direction', v_dir,
        'gio', to_char(v_time, 'HH24:MI'), 'route_id', v_route, 'trip_id', v_t.id,
        'trang_thai', 'khoa', 'ly_do', 'Chuyến đã xuất bến: không ghi đè'));
    elsif v_t.vehicle_id is not null or exists (select 1 from public.trip_crew c where c.tenant_id = v_tid and c.trip_id = v_t.id and c.active) then
      v_out := v_out || jsonb_build_array(jsonb_build_object('ngay', v_date::text, 'tuyen', e ->> 'tuyen', 'direction', v_dir,
        'gio', to_char(v_time, 'HH24:MI'), 'route_id', v_route, 'trip_id', v_t.id, 'xe', v_t.vehicle_id,
        'trang_thai', 'co', 'ly_do', 'Đã có chuyến và đã gán xe / lái xe: giữ nguyên'));
    elsif v_t.vehicle_type_id is null and v_type is not null then
      v_out := v_out || jsonb_build_array(jsonb_build_object('ngay', v_date::text, 'tuyen', e ->> 'tuyen', 'direction', v_dir,
        'gio', to_char(v_time, 'HH24:MI'), 'route_id', v_route, 'trip_id', v_t.id,
        'trang_thai', 'khac', 'ly_do', 'Đã có chuyến: sẽ điền loại xe'));
    else
      v_out := v_out || jsonb_build_array(jsonb_build_object('ngay', v_date::text, 'tuyen', e ->> 'tuyen', 'direction', v_dir,
        'gio', to_char(v_time, 'HH24:MI'), 'route_id', v_route, 'trip_id', v_t.id,
        'trang_thai', 'co', 'ly_do', 'Đã có chuyến trong lịch'));
    end if;
  end loop;
  return v_out;
end;
$$;
revoke execute on function public.ai_schedule_preview(jsonb) from public, anon, authenticated;
grant execute on function public.ai_schedule_preview(jsonb) to authenticated;

-- ---------------------------------------------------------------- 6. Ghi lịch chạy + vé trong 1 lần
/** p_ve: [{ngay, tuyen, gio, direction, ten, sdt, ghe, trang_thai (da_tt|coc|giu_cho), don, tra, coc, ghi_chu}]
 *  p_lich: [{ngay, tuyen, gio, direction, loai_xe}]
 *  → {action_id, ve: {saved, loi: [{ghe, loi}]}, lich: {moi, cap_nhat, loi: []}} */
create function public.ai_apply(p_ve jsonb, p_lich jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_ve jsonb := coalesce(p_ve, '[]'::jsonb);
  v_lich jsonb := coalesce(p_lich, '[]'::jsonb);
  e jsonb;
  v_action uuid;
  v_trip_ids uuid[] := '{}';
  v_ticket_ids uuid[] := '{}';
  v_booking_ids uuid[] := '{}';
  v_n int := 0;
  -- chuyến
  v_route uuid; v_dir text; v_date date; v_time time; v_trip uuid; v_type uuid;
  v_t public.trips;
  v_lich_moi int := 0; v_lich_upd int := 0; v_lich_loi jsonb := '[]'::jsonb;
  -- vé
  v_label text; v_from uuid; v_to uuid; v_fi int; v_ti int; v_first uuid; v_last uuid;
  v_price int; v_status text; v_dep bigint; v_phone text; v_name text; v_don text; v_tra text; v_note text;
  v_b uuid; v_sid uuid; v_ve_loi jsonb := '[]'::jsonb; v_ve_saved int := 0;
begin
  if v_tid is null or not (app.has_permission('sell.add') or app.has_permission('trip.edit') or app.can_issue_order()) then
    raise exception 'Không có quyền' using errcode = '42501';
  end if;
  if jsonb_typeof(v_ve) <> 'array' or jsonb_typeof(v_lich) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ' using errcode = '22023';
  end if;
  if jsonb_array_length(v_ve) > 200 or jsonb_array_length(v_lich) > 100 then
    raise exception 'Quá nhiều dòng trong một lần' using errcode = '22023';
  end if;
  if jsonb_array_length(v_ve) + jsonb_array_length(v_lich) = 0 then
    raise exception 'Không có dòng nào để ghi' using errcode = '22023';
  end if;
  if jsonb_array_length(v_lich) > 0 and not (app.has_permission('trip.edit') or app.can_issue_order()) then
    raise exception 'Không có quyền ghi lịch chạy' using errcode = '42501';
  end if;
  if jsonb_array_length(v_ve) > 0 and not app.has_permission('sell.add') then
    raise exception 'Không có quyền bán vé' using errcode = '42501';
  end if;

  -- ------------------------------------------------ lịch chạy: thêm chuyến còn thiếu, điền loại xe còn trống
  for e in select * from jsonb_array_elements(v_lich) loop
    v_trip := null; v_type := null;
    begin v_date := nullif(e ->> 'ngay', '')::date; exception when others then v_date := null; end;
    begin v_time := nullif(e ->> 'gio', '')::time; exception when others then v_time := null; end;
    if v_date is null or v_time is null then
      v_lich_loi := v_lich_loi || jsonb_build_array(jsonb_build_object('dong', e ->> 'tuyen', 'loi', 'Thiếu ngày hoặc giờ chạy'));
      continue;
    end if;
    select (x ->> 'route_id')::uuid, coalesce(nullif(trim(e ->> 'direction'), ''), x ->> 'direction')
      into v_route, v_dir
    from jsonb_array_elements(app.ai_find_routes(v_tid, e ->> 'tuyen')) x limit 1;
    if v_route is null then
      v_lich_loi := v_lich_loi || jsonb_build_array(jsonb_build_object('dong', e ->> 'tuyen', 'loi', 'Không có tuyến này trong TMS'));
      continue;
    end if;
    select t.id into v_trip from public.trips t
    where t.tenant_id = v_tid and t.route_id = v_route and t.direction = v_dir and t.service_date = v_date
      and to_char(t.depart_at at time zone app.tenant_tz(v_tid), 'HH24:MI') = to_char(v_time, 'HH24:MI')
      and t.status = 'mo' limit 1;
    if v_trip is null then
      if not app.has_permission('trip.edit') then
        v_lich_loi := v_lich_loi || jsonb_build_array(jsonb_build_object('dong', format('%s %s %s', v_date, to_char(v_time, 'HH24:MI'), e ->> 'tuyen'),
          'loi', 'Không có quyền thêm chuyến vào lịch'));
        continue;
      end if;
      begin
        v_trip := public.add_extra_trip(v_route, v_dir, v_date, v_time, null);
        v_trip_ids := v_trip_ids || v_trip;
        v_lich_moi := v_lich_moi + 1;
      exception when others then
        v_lich_loi := v_lich_loi || jsonb_build_array(jsonb_build_object('dong', format('%s %s %s', v_date, to_char(v_time, 'HH24:MI'), e ->> 'tuyen'),
          'loi', sqlerrm));
        continue;
      end;
    end if;
    -- đã có chuyến: không đụng xe / lái xe; chỉ điền loại xe khi chuyến chưa có sơ đồ ghế
    if nullif(e ->> 'loai_xe', '') is not null then
      select id into v_type from public.vehicle_types
      where tenant_id = v_tid and is_active and (app.stop_key(name) = app.stop_key(e ->> 'loai_xe') or code = e ->> 'loai_xe') limit 1;
    end if;
    if v_type is not null then
      begin
        update public.trips set vehicle_type_id = v_type
        where id = v_trip and tenant_id = v_tid and vehicle_type_id is null and departed_at is null;
        get diagnostics v_n = row_count;
        v_lich_upd := v_lich_upd + v_n;
      exception when others then
        v_lich_loi := v_lich_loi || jsonb_build_array(jsonb_build_object('dong', format('%s %s %s', v_date, to_char(v_time, 'HH24:MI'), e ->> 'tuyen'),
          'loi', sqlerrm));
      end;
    end if;
  end loop;

  -- ------------------------------------------------ vé
  for e in select * from jsonb_array_elements(v_ve) loop
    v_label := null; v_from := null; v_to := null; v_price := 0; v_dep := 0; v_b := null;
    v_status := case lower(coalesce(e ->> 'trang_thai', ''))
                  when 'da_tt' then 'da_tt' when 'da_thanh_toan' then 'da_tt'
                  when 'coc' then 'coc' when 'giu_cho' then 'giu_cho' when 'giu' then 'giu_cho' else null end;
    if v_status is null then
      v_ve_loi := v_ve_loi || jsonb_build_array(jsonb_build_object('ghe', e ->> 'ghe', 'loi', 'Trạng thái vé không hợp lệ'));
      continue;
    end if;
    begin v_date := nullif(e ->> 'ngay', '')::date; exception when others then v_date := null; end;
    begin v_time := nullif(e ->> 'gio', '')::time; exception when others then v_time := null; end;
    if v_date is null or v_time is null then
      v_ve_loi := v_ve_loi || jsonb_build_array(jsonb_build_object('ghe', e ->> 'ghe', 'loi', 'Thiếu ngày hoặc giờ chạy'));
      continue;
    end if;
    v_route := null;
    select (x ->> 'route_id')::uuid, coalesce(nullif(trim(e ->> 'direction'), ''), x ->> 'direction')
      into v_route, v_dir
    from jsonb_array_elements(app.ai_find_routes(v_tid, e ->> 'tuyen')) x limit 1;
    if v_route is null then
      v_ve_loi := v_ve_loi || jsonb_build_array(jsonb_build_object('ghe', e ->> 'ghe', 'loi', 'Không có tuyến này trong TMS'));
      continue;
    end if;
    v_t := null;
    select * into v_t from public.trips t
    where t.tenant_id = v_tid and t.route_id = v_route and t.direction = v_dir and t.service_date = v_date
      and to_char(t.depart_at at time zone app.tenant_tz(v_tid), 'HH24:MI') = to_char(v_time, 'HH24:MI')
      and t.status = 'mo' limit 1;
    if v_t.id is null then
      v_ve_loi := v_ve_loi || jsonb_build_array(jsonb_build_object('ghe', e ->> 'ghe', 'loi',
        format('Không có chuyến %s %s %s', v_date, to_char(v_time, 'HH24:MI'), e ->> 'tuyen')));
      continue;
    end if;
    if app.trip_locked(v_tid, v_t.id) then
      v_ve_loi := v_ve_loi || jsonb_build_array(jsonb_build_object('ghe', e ->> 'ghe', 'loi', 'Chuyến đã xuất bến: không ghi vé'));
      continue;
    end if;
    if v_t.vehicle_type_id is null then
      v_ve_loi := v_ve_loi || jsonb_build_array(jsonb_build_object('ghe', e ->> 'ghe', 'loi', 'Chuyến chưa có sơ đồ ghế'));
      continue;
    end if;
    -- ghế
    select label into v_label from public.vehicle_type_seats
    where tenant_id = v_tid and vehicle_type_id = v_t.vehicle_type_id and is_sellable
      and app.seat_key(label) = app.seat_key(e ->> 'ghe') limit 1;
    if v_label is null then
      v_ve_loi := v_ve_loi || jsonb_build_array(jsonb_build_object('ghe', e ->> 'ghe', 'loi', 'Ghế không có trên sơ đồ xe của chuyến'));
      continue;
    end if;
    -- điểm đầu / cuối theo chiều chạy
    select stop_id into v_first from public.route_stops where tenant_id = v_tid and route_id = v_route
    order by case when v_dir = 'di' then seq else -seq end limit 1;
    select stop_id into v_last from public.route_stops where tenant_id = v_tid and route_id = v_route
    order by case when v_dir = 'di' then -seq else seq end limit 1;
    if v_first is null or v_last is null or v_first = v_last then
      v_ve_loi := v_ve_loi || jsonb_build_array(jsonb_build_object('ghe', e ->> 'ghe', 'loi', 'Tuyến chưa có điểm dừng'));
      continue;
    end if;
    select rs.stop_id into v_from from public.route_stops rs join public.stops s on s.tenant_id = rs.tenant_id and s.id = rs.stop_id
    where rs.tenant_id = v_tid and rs.route_id = v_route
      and (upper(s.code) = upper(coalesce(e ->> 'tu_ma', '')) or app.stop_key(s.name) = app.stop_key(e ->> 'tu_ten')
           or app.stop_key(s.name) = app.stop_key(e ->> 'don')) limit 1;
    select rs.stop_id into v_to from public.route_stops rs join public.stops s on s.tenant_id = rs.tenant_id and s.id = rs.stop_id
    where rs.tenant_id = v_tid and rs.route_id = v_route
      and (upper(s.code) = upper(coalesce(e ->> 'den_ma', '')) or app.stop_key(s.name) = app.stop_key(e ->> 'den_ten')
           or app.stop_key(s.name) = app.stop_key(e ->> 'tra')) limit 1;
    v_from := coalesce(v_from, v_first); v_to := coalesce(v_to, v_last);
    v_fi := app.stop_idx(v_tid, v_route, v_dir, v_from);
    v_ti := app.stop_idx(v_tid, v_route, v_dir, v_to);
    if v_fi is null or v_ti is null or v_ti <= v_fi then
      v_from := v_first; v_to := v_last;
      v_fi := app.stop_idx(v_tid, v_route, v_dir, v_from);
      v_ti := app.stop_idx(v_tid, v_route, v_dir, v_to);
    end if;
    begin
      v_price := public.fare_for(v_route, v_from, v_to, v_date);
    exception when others then v_price := 0;
    end;
    v_price := coalesce(v_price, 0);
    v_phone := nullif(regexp_replace(coalesce(e ->> 'sdt', ''), '[^0-9]', '', 'g'), '');
    v_name := nullif(left(trim(coalesce(e ->> 'ten', '')), 120), '');
    v_don := nullif(left(trim(coalesce(e ->> 'don', '')), 300), '');
    v_tra := nullif(left(trim(coalesce(e ->> 'tra', '')), 300), '');
    v_note := nullif(left(trim(coalesce(e ->> 'ghi_chu', '')), 300), '');
    v_dep := 0;
    if v_status = 'coc' then
      if coalesce(e ->> 'coc', '') !~ '^[0-9]+$' or (e ->> 'coc')::bigint <= 0 then
        v_ve_loi := v_ve_loi || jsonb_build_array(jsonb_build_object('ghe', v_label, 'loi', 'Thiếu số tiền cọc'));
        continue;
      end if;
      v_dep := least((e ->> 'coc')::bigint, v_price);
      if v_dep <= 0 then
        v_ve_loi := v_ve_loi || jsonb_build_array(jsonb_build_object('ghe', v_label, 'loi', 'Chưa có giá vé để nhận cọc'));
        continue;
      end if;
    end if;
    if v_phone is not null and v_phone !~ '^0[0-9]{9}$' then
      v_ve_loi := v_ve_loi || jsonb_build_array(jsonb_build_object('ghe', v_label, 'loi', 'Số điện thoại phải gồm 10 số, bắt đầu bằng 0'));
      continue;
    end if;
    begin
      insert into public.bookings (tenant_id, code, channel, customer_phone, customer_name, note, created_by)
      values (v_tid, app.new_booking_code(v_tid), 'quay', v_phone, v_name, v_note, auth.uid())
      returning id into v_b;
      insert into public.seat_inventory (tenant_id, booking_id, trip_id, seat_label, from_stop_id, to_stop_id, from_idx, to_idx,
                                         price, deposit, status, hold_until, keep_reason, paid_at, paid_by,
                                         passenger_name, passenger_phone, pickup_note, dropoff_note, created_by)
      values (v_tid, v_b, v_t.id, v_label, v_from, v_to, v_fi, v_ti, v_price, v_dep, v_status, null, 'Nhập bằng AI',
              case when v_status = 'da_tt' then now() end, case when v_status = 'da_tt' then auth.uid() end,
              v_name, v_phone, v_don, v_tra, auth.uid())
      returning id into v_sid;
      v_ticket_ids := v_ticket_ids || v_sid;
      v_booking_ids := v_booking_ids || v_b;
      v_ve_saved := v_ve_saved + 1;
    exception when exclusion_violation then
      v_ve_loi := v_ve_loi || jsonb_build_array(jsonb_build_object('ghe', v_label, 'loi', 'Ghế đã có người, không ghi đè'));
    end;
  end loop;

  insert into public.ai_actions (tenant_id, kind, summary, trip_ids, ticket_ids, booking_ids, created_by)
  values (v_tid,
          case when jsonb_array_length(v_ve) > 0 and jsonb_array_length(v_lich) > 0 then 'ca_hai'
               when jsonb_array_length(v_lich) > 0 then 'lich' else 've' end,
          format('Thêm %s vé, thêm %s chuyến', v_ve_saved, v_lich_moi),
          v_trip_ids, v_ticket_ids, v_booking_ids, auth.uid())
  returning id into v_action;

  return jsonb_build_object(
    'action_id', v_action,
    've', jsonb_build_object('saved', v_ve_saved, 'loi', v_ve_loi),
    'lich', jsonb_build_object('moi', v_lich_moi, 'cap_nhat', v_lich_upd, 'loi', v_lich_loi));
end;
$$;
revoke execute on function public.ai_apply(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.ai_apply(jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------- 7. Hoàn tác lần ghi gần nhất
create function public.ai_undo(p_action_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_a public.ai_actions;
  v_ve int := 0;
  v_lich int := 0;
  v_id uuid;
  v_n int;
begin
  if v_tid is null or not (app.has_permission('sell.edit') or app.has_permission('trip.edit')) then
    raise exception 'Không có quyền' using errcode = '42501';
  end if;
  if p_action_id is null then
    select * into v_a from public.ai_actions
    where tenant_id = v_tid and reverted_at is null order by created_at desc limit 1;
  else
    select * into v_a from public.ai_actions where tenant_id = v_tid and id = p_action_id;
  end if;
  if v_a.id is null then raise exception 'Không có lần ghi nào để hoàn tác' using errcode = 'P0002'; end if;
  if v_a.reverted_at is not null then raise exception 'Lần ghi này đã hoàn tác' using errcode = '22023'; end if;
  -- vé: vé do AI ghi chưa vào sổ tiền nên hoàn tác được; chỉ chặn khi đã thu tiền thật (có bút toán),
  -- đã lên xe / đã in / lái xe đã báo khách — những việc xảy ra sau khi ghi
  foreach v_id in array coalesce(v_a.ticket_ids, '{}') loop
    if exists (select 1 from public.seat_inventory s
               where s.tenant_id = v_tid and s.id = v_id
                 and (s.status = 'cho_xep' or s.boarded or s.printed_at is not null or s.crew_call is not null
                      or exists (select 1 from public.ledger_transactions x
                                 where x.tenant_id = v_tid and x.booking_id = s.booking_id))) then
      raise exception 'Vé đã thu tiền / đã lên xe / đã in: không hoàn tác được, hủy vé ở màn Bán vé' using errcode = '22023';
    end if;
  end loop;
  foreach v_id in array coalesce(v_a.ticket_ids, '{}') loop
    delete from public.seat_inventory where tenant_id = v_tid and id = v_id;
    get diagnostics v_n = row_count;
    v_ve := v_ve + v_n;
  end loop;
  foreach v_id in array coalesce(v_a.booking_ids, '{}') loop
    delete from public.bookings b where b.tenant_id = v_tid and b.id = v_id
      and not exists (select 1 from public.seat_inventory s where s.tenant_id = v_tid and s.booking_id = b.id);
  end loop;

  -- lịch chạy: chỉ xóa chuyến do lần ghi này tạo, chuyến còn trống (chưa có vé, chưa xếp xe / lái xe)
  foreach v_id in array coalesce(v_a.trip_ids, '{}') loop
    delete from public.trips t where t.tenant_id = v_tid and t.id = v_id and t.status = 'mo'
      and t.vehicle_id is null and t.departed_at is null
      and not exists (select 1 from public.seat_inventory s where s.tenant_id = v_tid and s.trip_id = t.id
                        and s.status in ('giu', 'dat', 'coc', 'giu_cho', 'da_tt', 'cho_xep'))
      and not exists (select 1 from public.trip_crew c where c.tenant_id = v_tid and c.trip_id = t.id and c.active);
    get diagnostics v_n = row_count;
    v_lich := v_lich + v_n;
  end loop;

  update public.ai_actions set reverted_at = now(), reverted_by = auth.uid() where tenant_id = v_tid and id = v_a.id;
  return jsonb_build_object('ve', v_ve, 'lich', v_lich);
end;
$$;
revoke execute on function public.ai_undo(uuid) from public, anon, authenticated;
grant execute on function public.ai_undo(uuid) to authenticated;
