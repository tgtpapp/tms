-- =====================================================================
-- Báo cáo bán vé: vé "chờ xếp ghế" (cho_xep) đã thu tiền nhưng bị loại khỏi báo cáo.
-- Hậu quả: doanh thu, số vé đã thu, thống kê theo ngày / tuyến / kênh / người bán thiếu các vé này,
-- lệch với sổ cái. Sửa: vé cho_xep được coi là đã thu (da_tt) trong báo cáo.
-- Chỉ thay định nghĩa report_sales (create or replace giữ quyền đã cấp). Không đổi dữ liệu.
-- =====================================================================

create or replace function public.report_sales(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
begin
  if v_tid is null or not app.has_permission('report.view') then
    raise exception 'Không có quyền xem báo cáo' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    raise exception 'Chọn khoảng ngày (tối đa 400 ngày)' using errcode = '22023';
  end if;
  return (
    with tk as (
      select s.price,
             -- vé chờ xếp ghế đã thu tiền (cho_xep, paid_at bắt buộc): báo cáo coi là đã thu
             case when s.status = 'cho_xep' then 'da_tt' else s.status end as status,
             t.service_date, t.id as trip_id,
             case when t.direction = 've' then coalesce(r.name_ve, r.name || ' (về)') else r.name end as route,
             b.channel, coalesce(u.full_name, 'Khác') as seller
      from public.seat_inventory s
      join public.trips t on t.tenant_id = s.tenant_id and t.id = s.trip_id
      join public.routes r on r.tenant_id = t.tenant_id and r.id = t.route_id
      join public.bookings b on b.tenant_id = s.tenant_id and b.id = s.booking_id
      left join public.app_users u on u.tenant_id = s.tenant_id and u.id = coalesce(s.paid_by, s.created_by)
      where s.tenant_id = v_tid and s.status in ('dat', 'da_tt', 'cho_xep') and t.service_date between p_from and p_to
    ),
    cap as (
      select t.service_date, coalesce(sum(vt.reg_seats + vt.reg_berths), 0) as seats, count(*) as trips
      from public.trips t
      left join public.vehicles v on v.tenant_id = t.tenant_id and v.id = t.vehicle_id
      left join public.vehicle_types vt on vt.tenant_id = v.tenant_id and vt.id = v.vehicle_type_id
      where t.tenant_id = v_tid and t.status = 'mo' and t.service_date between p_from and p_to
      group by t.service_date
    ),
    agg as (
      select jsonb_build_object('tickets', count(*), 'paid', count(*) filter (where status = 'da_tt'),
                                'revenue', coalesce(sum(price) filter (where status = 'da_tt'), 0),
                                'unpaid', coalesce(sum(price) filter (where status = 'dat'), 0)) as o from tk
    )
    select jsonb_build_object(
      'total', (select o from agg) || jsonb_build_object('seats', (select coalesce(sum(seats), 0) from cap), 'trips', (select coalesce(sum(trips), 0) from cap)),
      'days', coalesce((select jsonb_agg(x order by x.day) from (
          select c.service_date as day, c.trips, c.seats,
                 (select count(*) from tk where tk.service_date = c.service_date) as tickets,
                 (select coalesce(sum(price), 0) from tk where tk.service_date = c.service_date and tk.status = 'da_tt') as revenue,
                 (select coalesce(sum(price), 0) from tk where tk.service_date = c.service_date and tk.status = 'dat') as unpaid
          from cap c) x), '[]'),
      'routes', coalesce((select jsonb_agg(x order by x.revenue desc) from (
          select route as name, count(distinct trip_id) as trips, count(*) as tickets,
                 coalesce(sum(price) filter (where status = 'da_tt'), 0) as revenue, coalesce(sum(price) filter (where status = 'dat'), 0) as unpaid
          from tk group by route) x), '[]'),
      'channels', coalesce((select jsonb_agg(x order by x.tickets desc) from (
          select channel as name, count(*) as tickets, coalesce(sum(price) filter (where status = 'da_tt'), 0) as revenue
          from tk group by channel) x), '[]'),
      'sellers', coalesce((select jsonb_agg(x order by x.tickets desc) from (
          select seller as name, count(*) as tickets, coalesce(sum(price) filter (where status = 'da_tt'), 0) as revenue
          from tk group by seller) x), '[]'),
      'cash', coalesce((select jsonb_agg(x order by x.amount desc) from (
          select coalesce(u.full_name, 'Khác') as name,
                 sum(l.credit - l.debit) filter (where l.account = 'doanh_thu_ve') as tickets,
                 sum(l.credit - l.debit) filter (where l.account = 'doanh_thu_hang') as parcels,
                 sum(l.credit - l.debit) filter (where l.account = 'doanh_thu_hop_dong') as charters,
                 sum(l.credit - l.debit) as amount
          from public.ledger_transactions x2
          join public.ledger_lines l on l.tenant_id = x2.tenant_id and l.txn_id = x2.id
            and l.account in ('doanh_thu_ve', 'doanh_thu_hang', 'doanh_thu_hop_dong')
          left join public.app_users u on u.tenant_id = x2.tenant_id and u.id = x2.created_by
          where x2.tenant_id = v_tid and (x2.created_at at time zone 'Asia/Ho_Chi_Minh')::date between p_from and p_to
          group by u.id, u.full_name) x), '[]')
    )
  );
end;
$$;
