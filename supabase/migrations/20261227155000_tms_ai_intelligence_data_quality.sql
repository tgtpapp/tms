-- Forward Phase 03.1: retain historical snapshots; correct zero-coverage conclusions and maintenance baseline.
create or replace function app.ai_intel_du_bao_bao_duong(p_tenant uuid, p_window_days int default 90, p_route uuid default null, p_vehicle uuid default null, p_branch uuid default null, p_office uuid default null)
returns table (vehicle_id uuid, plate text, km_binh_quan_ngay numeric,
               can_bao_duong_km numeric, ngay_toi_moc numeric, confidence numeric)
language sql stable security definer set search_path = ''
as $$
  with km as (
    select k.vehicle_id, sum(k.km) as tong_km, count(*) as so_ngay,
           max(k.run_date) as ngay_cuoi
      from public.vehicle_km k
     where k.tenant_id = p_tenant
       and k.run_date between current_date - (greatest(coalesce(p_window_days,90),1)-1) and current_date
       and app.ai_intel_vehicle_access(k.tenant_id,k.vehicle_id)
     and (p_branch is null or exists(select 1 from public.vehicles v where v.tenant_id=k.tenant_id and v.id=k.vehicle_id and v.branch_id=p_branch))
     and (p_office is null or exists(select 1 from public.vehicles v where v.tenant_id=k.tenant_id and v.id=k.vehicle_id and v.office_id=p_office))
     and (p_vehicle is null or k.vehicle_id = p_vehicle)
       and (p_route is null or exists (select 1 from public.trips t where t.tenant_id = p_tenant and t.vehicle_id = k.vehicle_id and t.route_id = p_route and app.ai_intel_trip_access(t.tenant_id,t.route_id,t.vehicle_id,t.branch_id,t.office_id)
     and (p_branch is null or coalesce(t.branch_id,(select r.branch_id from public.routes r where r.tenant_id=t.tenant_id and r.id=t.route_id))=p_branch or exists(select 1 from public.ai_intel_route_branches x where x.tenant_id=t.tenant_id and x.route_id=t.route_id and x.branch_id=p_branch))
     and (p_office is null or t.office_id=p_office or (t.office_id is null and (exists(select 1 from public.routes r where r.tenant_id=t.tenant_id and r.id=t.route_id and r.office_id=p_office) or exists(select 1 from public.ai_intel_route_offices x where x.tenant_id=t.tenant_id and x.route_id=t.route_id and x.office_id=p_office))))))
     group by k.vehicle_id
  ),
  -- Km kể từ lần bảo dưỡng gần nhất. KHÔNG dùng public.vehicle_maintenance() vì
  -- hàm đó lọc theo app.current_tenant_id() của phiên (sai khi tính cho nhà xe khác).
  lan_cuoi as (
    select v.id as vehicle_id, r.repaired_on, r.odo_km
      from public.vehicles v
      left join lateral (select x.repaired_on,x.odo_km from public.repair_orders x
        where x.tenant_id=v.tenant_id and x.vehicle_id=v.id and x.kind='bao_duong'
        order by x.repaired_on desc,x.created_at desc limit 1) r on true
     where v.tenant_id=p_tenant
  ),
  km_since as (
    select l.vehicle_id,
           coalesce(sum(k.km) filter (where k.run_date <= current_date and (l.repaired_on is null or k.run_date > l.repaired_on)), 0) as km
      from lan_cuoi l
      left join public.vehicle_km k
             on k.tenant_id = p_tenant and k.vehicle_id = l.vehicle_id
     group by l.vehicle_id
  ),
  bq as (
    select km.vehicle_id,
           case when km.so_ngay = 0 then null
                else round(km.tong_km / greatest(km.so_ngay, 1), 2) end as km_ngay,
           km.so_ngay, km.ngay_cuoi
      from km
  )
  select v.id, v.plate,
         bq.km_ngay,
         case when coalesce(bq.km_ngay, 0) <= 0 then null
              else round(app.setting_int(p_tenant,'bao_duong.chu_ky_km',10000) - (coalesce(m.km, 0)), 2) end as can_bao_duong_km,
         case when coalesce(bq.km_ngay, 0) <= 0 then null
              else round((app.setting_int(p_tenant,'bao_duong.chu_ky_km',10000) - coalesce(m.km, 0)) / bq.km_ngay, 1) end as ngay_toi_moc,
         -- 0..100: 90 ngày dữ liệu = tin cậy cao; dưới 7 ngày = rất thấp
         round(least(100, 100.0 * least(coalesce(bq.so_ngay, 0), 90) / 90), 2) as confidence
    from public.vehicles v
    left join bq on bq.vehicle_id = v.id
    left join lan_cuoi lc on lc.vehicle_id = v.id
    left join km_since m on m.vehicle_id = v.id
   where v.tenant_id = p_tenant and v.is_active and v.retired_on is null
     and app.ai_intel_vehicle_access(v.tenant_id,v.id)
     and (p_branch is null or v.branch_id=p_branch)
     and (p_office is null or v.office_id=p_office)
     and (p_vehicle is null or v.id = p_vehicle)
     and (p_route is null or exists (select 1 from public.trips t where t.tenant_id = p_tenant and t.vehicle_id = v.id and t.route_id = p_route and app.ai_intel_trip_access(t.tenant_id,t.route_id,t.vehicle_id,t.branch_id,t.office_id)
     and (p_branch is null or coalesce(t.branch_id,(select r.branch_id from public.routes r where r.tenant_id=t.tenant_id and r.id=t.route_id))=p_branch or exists(select 1 from public.ai_intel_route_branches x where x.tenant_id=t.tenant_id and x.route_id=t.route_id and x.branch_id=p_branch))
     and (p_office is null or t.office_id=p_office or (t.office_id is null and (exists(select 1 from public.routes r where r.tenant_id=t.tenant_id and r.id=t.route_id and r.office_id=p_office) or exists(select 1 from public.ai_intel_route_offices x where x.tenant_id=t.tenant_id and x.route_id=t.route_id and x.office_id=p_office))))))
   order by 6 desc nulls last, v.plate;
$$;
create or replace function app.ai_intel_hieu_qua_tuyen(p_tenant uuid, p_from date, p_to date, p_route uuid default null, p_vehicle uuid default null, p_branch uuid default null, p_office uuid default null)
returns table (route_code text, route_name text, so_chuyen bigint,
               doanh_thu numeric, binh_quan_chuyen numeric)
language sql stable security definer set search_path = ''
as $$
  select r.code, r.name,
         count(distinct t.id),
         sum(si.price),
         case when count(distinct t.id) = 0 or count(si.id) = 0 then null
              else round(sum(si.price) / count(distinct t.id), 2) end
    from public.trips t
    join public.routes r on r.tenant_id = t.tenant_id and r.id = t.route_id
    left join public.seat_inventory si
           on si.tenant_id = t.tenant_id and si.trip_id = t.id and si.status = 'da_tt'
   where t.tenant_id = p_tenant
     and t.service_date between p_from and p_to
     and t.status = 'mo'
     and app.ai_intel_trip_access(t.tenant_id,t.route_id,t.vehicle_id,t.branch_id,t.office_id)
     and (p_branch is null or coalesce(t.branch_id,(select r.branch_id from public.routes r where r.tenant_id=t.tenant_id and r.id=t.route_id))=p_branch or exists(select 1 from public.ai_intel_route_branches x where x.tenant_id=t.tenant_id and x.route_id=t.route_id and x.branch_id=p_branch))
     and (p_office is null or t.office_id=p_office or (t.office_id is null and (exists(select 1 from public.routes r where r.tenant_id=t.tenant_id and r.id=t.route_id and r.office_id=p_office) or exists(select 1 from public.ai_intel_route_offices x where x.tenant_id=t.tenant_id and x.route_id=t.route_id and x.office_id=p_office))))
     and (p_route is null or t.route_id = p_route) and (p_vehicle is null or t.vehicle_id = p_vehicle)
   group by r.code, r.name, r.id
   order by 4 desc;
$$;
create or replace function public.ai_intel_run(
  p_metric_set text,
  p_from       date default (current_date - 30),
  p_to         date default current_date,
  p_scope      jsonb default '{}'::jsonb)
-- security definer: trình duyệt KHÔNG có quyền trực tiếp trên seat_inventory /
-- repair_items / trips; mọi truy cập phải qua hàm này. Thân hàm tự lọc tenant_id.
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_tid      uuid := app.current_tenant_id();
  v_run_id   uuid;
  v_q        record;   -- vòng lặp duyệt tuyến (route_code, route_name, so_chuyen, binh_quan_chuyen)
  v_cov      numeric;
  v_dt       numeric; v_dt_rows bigint; v_dt_cov numeric;
  v_cp       numeric; v_cp_rows bigint; v_cp_cov numeric;
  v_hs       record;
  v_n        int := 0;
  v_quality  text;
  v_cov_min  numeric;
  v_route uuid;
  v_vehicle uuid;
  v_branch uuid;
  v_office uuid;
  v_scope jsonb;
  v_branches uuid[];
  v_offices uuid[];
  v_demand record;
  v_nhu_rows bigint := 0;
  v_nhu_total bigint := 0;
  v_demand_cov numeric;
  v_forecast_cov numeric;
begin
  perform app.ai_intel_require('ai.intel.view');

  if p_metric_set is null or p_metric_set not in ('tong_quan','doanh_thu','chi_phi','hieu_suat_xe',
                          'hieu_qua_tuyen','nhu_cau_van_chuyen','du_bao_bao_duong',
                          'chi_so_quan_tri') then
    raise exception 'Bộ chỉ số không hợp lệ: %', p_metric_set using errcode = '22023';
  end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Khoảng thời gian không hợp lệ' using errcode = '22023';
  end if;
  if p_to - p_from > 1095 then
    raise exception 'Khoảng thời gian tối đa 3 năm' using errcode = '22023';
  end if;

  if p_scope is not null and jsonb_typeof(p_scope) <> 'object' then
    raise exception 'Phạm vi phải là đối tượng JSON' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(coalesce(p_scope, '{}'::jsonb)) k where k not in ('route_id','vehicle_id','branch_id','office_id')) then
    raise exception 'Phạm vi chỉ hỗ trợ route_id, vehicle_id, branch_id và office_id' using errcode = '22023';
  end if;
  if coalesce(p_scope->>'branch_id','') <> '' then
    begin v_branch := (p_scope->>'branch_id')::uuid; exception when invalid_text_representation then raise exception 'Mã chi nhánh không hợp lệ' using errcode='22023'; end;
    if not app.ai_intel_branch_access(v_tid,v_branch,'ai.intel.view') then raise exception 'Không có quyền xem chi nhánh này' using errcode='42501'; end if;
  end if;
  if coalesce(p_scope->>'office_id','') <> '' then
    begin v_office := (p_scope->>'office_id')::uuid; exception when invalid_text_representation then raise exception 'Mã phòng vé không hợp lệ' using errcode='22023'; end;
    if not app.ai_intel_office_access(v_tid,v_office,'ai.intel.view') then raise exception 'Không có quyền xem phòng vé này' using errcode='42501'; end if;
    if v_branch is not null and not exists(select 1 from public.ticket_offices o where o.tenant_id=v_tid and o.id=v_office and o.branch_id=v_branch) then raise exception 'Phòng vé không thuộc chi nhánh đã chọn' using errcode='42501'; end if;
  end if;
  if coalesce(p_scope->>'route_id','') <> '' then
    begin v_route := (p_scope->>'route_id')::uuid; exception when invalid_text_representation then raise exception 'Mã tuyến không hợp lệ' using errcode = '22023'; end;
    if not exists (select 1 from public.routes r where r.tenant_id = v_tid and r.id = v_route) then raise exception 'Không tìm thấy tuyến trong nhà xe' using errcode = 'P0002'; end if;
    if not app.ai_intel_route_access(v_tid,v_route) then raise exception 'Không có quyền xem tuyến này' using errcode='42501'; end if;
    if v_branch is not null and not exists(select 1 from public.routes r where r.tenant_id=v_tid and r.id=v_route and (r.branch_id=v_branch or exists(select 1 from public.ai_intel_route_branches x where x.tenant_id=v_tid and x.route_id=v_route and x.branch_id=v_branch))) then raise exception 'Tuyến không thuộc chi nhánh đã chọn' using errcode='42501'; end if;
    if v_office is not null and not exists(select 1 from public.routes r where r.tenant_id=v_tid and r.id=v_route and (r.office_id=v_office or exists(select 1 from public.ai_intel_route_offices x where x.tenant_id=v_tid and x.route_id=v_route and x.office_id=v_office))) then raise exception 'Tuyến không thuộc phòng vé đã chọn' using errcode='42501'; end if;
  end if;
  if coalesce(p_scope->>'vehicle_id','') <> '' then
    begin v_vehicle := (p_scope->>'vehicle_id')::uuid; exception when invalid_text_representation then raise exception 'Mã xe không hợp lệ' using errcode = '22023'; end;
    if not exists (select 1 from public.vehicles v where v.tenant_id = v_tid and v.id = v_vehicle) then raise exception 'Không tìm thấy xe trong nhà xe' using errcode = 'P0002'; end if;
    if not app.ai_intel_vehicle_access(v_tid,v_vehicle) then raise exception 'Không có quyền xem xe này' using errcode='42501'; end if;
    if v_branch is not null and not exists(select 1 from public.vehicles v where v.tenant_id=v_tid and v.id=v_vehicle and v.branch_id=v_branch) then raise exception 'Xe không thuộc chi nhánh đã chọn' using errcode='42501'; end if;
    if v_office is not null and not exists(select 1 from public.vehicles v where v.tenant_id=v_tid and v.id=v_vehicle and v.office_id=v_office) then raise exception 'Xe không thuộc phòng vé đã chọn' using errcode='42501'; end if;
  end if;
  v_branches := case when v_office is not null then '{}'::uuid[] when v_branch is not null then array[v_branch] when app.ai_intel_tenant_access(v_tid,'ai.intel.view') then null else app.ai_intel_branches(v_tid,'ai.intel.view') end;
  v_offices := case when v_office is not null then array[v_office] when v_branch is not null or app.ai_intel_tenant_access(v_tid,'ai.intel.view') then '{}'::uuid[] else app.ai_intel_offices(v_tid,'ai.intel.view') end;
  if not app.ai_intel_tenant_access(v_tid,'ai.intel.view') and coalesce(cardinality(v_branches),0)=0 and coalesce(cardinality(v_offices),0)=0 then raise exception 'Không có chi nhánh/phòng vé được cấp quyền phân tích' using errcode='42501'; end if;
  v_scope := jsonb_build_object('tenant_id',v_tid,'tenant_wide',v_branches is null and v_office is null and v_branch is null) || case when v_branches is null then '{}'::jsonb else jsonb_build_object('branch_ids',v_branches,'office_ids',v_offices) end || case when v_branch is null then '{}'::jsonb else jsonb_build_object('branch_id',v_branch) end || case when v_office is null then '{}'::jsonb else jsonb_build_object('office_id',v_office) end || case when v_route is null then '{}'::jsonb else jsonb_build_object('route_id',v_route) end || case when v_vehicle is null then '{}'::jsonb else jsonb_build_object('vehicle_id',v_vehicle) end;

  -- Lượt trước để so sánh cùng kỳ: tạo run trước, cập nhật quality sau là không được
  -- (bảng bất biến) ⇒ tính xong mới ghi.
  -- Hàm có nhiều OUT ⇒ phải 'select * into' (không phải 'select f(...) into a,b,c',
  -- vì dạng đó coi cả hàng là một giá trị và báo: invalid input syntax for numeric "(0,0,)").
  select * into v_dt, v_dt_rows, v_dt_cov from app.ai_intel_doanh_thu(v_tid, p_from, p_to, v_route, v_vehicle, v_branch, v_office);
  select * into v_cp, v_cp_rows, v_cp_cov from app.ai_intel_chi_phi(v_tid, p_from, p_to, v_route, v_vehicle, v_branch, v_office);
  select * into v_hs from app.ai_intel_hieu_suat_xe(v_tid, p_from, p_to, v_route, v_vehicle, v_branch, v_office);

  if p_metric_set in ('du_bao_bao_duong','tong_quan') then
    select case when count(*)=0 then null else round(100.0 * count(*) filter (where d.km_binh_quan_ngay>0) / count(*),2) end into v_forecast_cov
      from app.ai_intel_du_bao_bao_duong(v_tid,90,v_route,v_vehicle,v_branch,v_office) d;
  end if;
  if p_metric_set in ('nhu_cau_van_chuyen','tong_quan') then
    select case when count(*)=0 then null else round(100.0 * count(*) filter (where exists(
      select 1 from public.seat_inventory si where si.tenant_id=t.tenant_id and si.trip_id=t.id and si.status in ('dat','da_tt')
    )) / count(*),2) end into v_demand_cov
    from public.trips t
    where t.tenant_id=v_tid and t.service_date between p_from and p_to and t.status='mo'
      and app.ai_intel_trip_access(t.tenant_id,t.route_id,t.vehicle_id,t.branch_id,t.office_id)
      and (v_branch is null or coalesce(t.branch_id,(select r.branch_id from public.routes r where r.tenant_id=t.tenant_id and r.id=t.route_id))=v_branch or exists(select 1 from public.ai_intel_route_branches x where x.tenant_id=t.tenant_id and x.route_id=t.route_id and x.branch_id=v_branch))
      and (v_office is null or t.office_id=v_office or (t.office_id is null and (exists(select 1 from public.routes r where r.tenant_id=t.tenant_id and r.id=t.route_id and r.office_id=v_office) or exists(select 1 from public.ai_intel_route_offices x where x.tenant_id=t.tenant_id and x.route_id=t.route_id and x.office_id=v_office))))
      and (v_route is null or t.route_id=v_route) and (v_vehicle is null or t.vehicle_id=v_vehicle);
  end if;

  -- Độ phủ tổng hợp: lấy mức thấp nhất trong các nguồn có liên quan
  v_cov_min := case p_metric_set
    when 'doanh_thu' then v_dt_cov when 'chi_phi' then v_cp_cov
    when 'hieu_suat_xe' then v_hs.coverage
    when 'hieu_qua_tuyen' then v_dt_cov when 'nhu_cau_van_chuyen' then v_demand_cov
    when 'du_bao_bao_duong' then v_forecast_cov when 'chi_so_quan_tri' then least(coalesce(v_dt_cov,0),coalesce(v_cp_cov,0))
    else least(coalesce(v_dt_cov, 0), coalesce(v_cp_cov, 0), coalesce(v_hs.coverage, 0), coalesce(v_demand_cov, 0), coalesce(v_forecast_cov, 0)) end;
  v_quality := case
                 when v_cov_min is null then 'khong_du_du_lieu'
                 when v_cov_min >= 90 then 'day_du'
                 when v_cov_min >= 50 then 'mot_phan'
                 else 'khong_du_du_lieu'
               end;

  insert into public.ai_intel_runs (tenant_id, requested_by, metric_set, from_date, to_date,
                                    scope, quality, coverage)
  values (v_tid, auth.uid(), p_metric_set, p_from, p_to,
          -- luôn ghi kèm tenant_id để đọc lại (ai_intel_get) biết con số thuộc phạm vi nào
          v_scope,
          v_quality, v_cov_min)
  returning id into v_run_id;

  -- ------------------------------------------------------------ chỉ số theo bộ
  if p_metric_set in ('tong_quan', 'doanh_thu', 'chi_so_quan_tri') then
    insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
    values (v_tid, v_run_id, 'doanh_thu', 'Doanh thu vé đã thu', 'dong',
            case when coalesce(v_dt_cov,0)=0 then null else v_dt end,
            case when coalesce(v_dt_cov,0)=0 then 'khong_du_du_lieu' else 'thuc_te' end,
            jsonb_build_object('nguon', 'seat_inventory.status=da_tt', 'so_dong', v_dt_rows,
                               'tu_ngay', p_from, 'den_ngay', p_to, 'do_phu_phan_tram', v_dt_cov), 1);
  end if;

  if p_metric_set in ('tong_quan', 'chi_phi') then
    insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
    values (v_tid, v_run_id, 'chi_phi_sua_chua', 'Chi phí sửa chữa', 'dong',
            case when coalesce(v_cp_cov,0)=0 then null else v_cp end,
            case when coalesce(v_cp_cov,0)=0 then 'khong_du_du_lieu' else 'thuc_te' end,
            jsonb_build_object('nguon', 'repair_items × repair_orders', 'so_dong', v_cp_rows,
                               'tu_ngay', p_from, 'den_ngay', p_to, 'do_phu_phan_tram', v_cp_cov), 2);
  end if;

  if p_metric_set in ('tong_quan', 'doanh_thu', 'chi_phi', 'chi_so_quan_tri') then
    insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
    values (v_tid, v_run_id, 'lai_gop', 'Lãi gộp (doanh thu − chi phí sửa chữa)', 'dong',
            case when coalesce(v_dt_cov,0)=0 or coalesce(v_cp_cov,0)=0 then null else v_dt - v_cp end,
            case when coalesce(v_dt_cov,0)=0 or coalesce(v_cp_cov,0)=0 then 'khong_du_du_lieu' else 'uoc_tinh' end,
            jsonb_build_object('cong_thuc', 'doanh_thu - chi_phi_sua_chua',
                               'luu_y', 'Chi phí nhiên liệu/lương chưa có trong sổ nên đây là ƯỚC TÍNH; không giả định doanh thu hoặc chi phí sửa chữa bằng 0 khi thiếu dữ liệu', 'co_phieu_sua_chua', coalesce(v_cp_cov,0)>0, 'co_doanh_thu', coalesce(v_dt_cov,0)>0), 3);
  end if;

  if p_metric_set in ('tong_quan', 'hieu_suat_xe') then
    insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
    values (v_tid, v_run_id, 'xe_co_chay', 'Xe có chạy trong kỳ', 'so',
            case when coalesce(v_hs.coverage,0)=0 then null else v_hs.xe_chay end,
            case when coalesce(v_hs.coverage,0)=0 then 'khong_du_du_lieu' else 'thuc_te' end,
            jsonb_build_object('nguon', 'trips.vehicle_id', 'tong_xe_hoat_dong', v_hs.tong_xe,
                               'do_phu_phan_tram', v_hs.coverage), 4);
    insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
    values (v_tid, v_run_id, 'km_chay', 'Tổng km ghi nhận', 'km', case when exists (select 1 from public.vehicle_km k where k.tenant_id = v_tid and k.run_date between p_from and p_to and app.ai_intel_vehicle_access(k.tenant_id,k.vehicle_id) and (v_branch is null or exists(select 1 from public.vehicles v where v.tenant_id=k.tenant_id and v.id=k.vehicle_id and v.branch_id=v_branch)) and (v_office is null or exists(select 1 from public.vehicles v where v.tenant_id=k.tenant_id and v.id=k.vehicle_id and v.office_id=v_office)) and (v_vehicle is null or k.vehicle_id = v_vehicle) and (v_route is null or exists (select 1 from public.trips t where t.tenant_id = v_tid and t.vehicle_id = k.vehicle_id and t.route_id = v_route))) then v_hs.km_chay else null end, case when exists (select 1 from public.vehicle_km k where k.tenant_id = v_tid and k.run_date between p_from and p_to and app.ai_intel_vehicle_access(k.tenant_id,k.vehicle_id) and (v_branch is null or exists(select 1 from public.vehicles v where v.tenant_id=k.tenant_id and v.id=k.vehicle_id and v.branch_id=v_branch)) and (v_office is null or exists(select 1 from public.vehicles v where v.tenant_id=k.tenant_id and v.id=k.vehicle_id and v.office_id=v_office)) and (v_vehicle is null or k.vehicle_id = v_vehicle) and (v_route is null or exists (select 1 from public.trips t where t.tenant_id = v_tid and t.vehicle_id = k.vehicle_id and t.route_id = v_route))) then 'thuc_te' else 'khong_du_du_lieu' end,
            jsonb_build_object('nguon', 'vehicle_km', 'tu_ngay', p_from, 'den_ngay', p_to), 5);
  end if;

  -- ------------------------------------------------------------ yếu tố ảnh hưởng
  -- Yếu tố 1: tỷ lệ chuyến có bán vé — đo được, không suy đoán
  if p_metric_set in ('tong_quan','doanh_thu','chi_so_quan_tri') then
  insert into public.ai_intel_factors (tenant_id, run_id, metric, factor, detail, impact, impact_unit, evidence, sort)
  select v_tid, v_run_id, 'doanh_thu', 'do_phu_ban_ve',
         case when v_dt_cov is null then 'Không xác định độ phủ bán vé: không có chuyến trong kỳ' else format('%s%% chuyến trong kỳ có vé đã thu tiền',v_dt_cov) end,
         v_dt_cov, 'phan_tram',
         jsonb_build_object('so_dong', v_dt_rows), 1;
  end if;

  -- Yếu tố 2: chi phí sửa chữa trên đầu xe đang hoạt động
  if p_metric_set in ('tong_quan','chi_phi') then
  insert into public.ai_intel_factors (tenant_id, run_id, metric, factor, detail, impact, impact_unit, evidence, sort)
  select v_tid, v_run_id, 'chi_phi_sua_chua', 'chi_phi_tren_dau_xe',
         format('%s đồng/xe đang hoạt động',
                case when coalesce(v_hs.tong_xe, 0) = 0 or coalesce(v_cp_cov,0)=0 then 'không tính được'
                     else round(v_cp / v_hs.tong_xe, 0)::text end),
         case when coalesce(v_hs.tong_xe, 0) = 0 or coalesce(v_cp_cov,0)=0 then null
              else round(v_cp / v_hs.tong_xe, 2) end, 'dong',
         jsonb_build_object('tong_xe', v_hs.tong_xe, 'chi_phi', case when coalesce(v_cp_cov,0)=0 then null else v_cp end), 2;
  end if;

  -- ------------------------------------------------------------ dự báo bảo dưỡng
  if p_metric_set in ('du_bao_bao_duong', 'tong_quan') then
    insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, confidence, basis, sort)
    select v_tid, v_run_id,
           'xe_sap_toi_moc_bao_duong',
           'Xe sắp tới mốc bảo dưỡng trong 30 ngày',
           'so',
           case when count(*) filter (where d.km_binh_quan_ngay>0) = 0 then null else count(*) filter (where d.ngay_toi_moc is not null and d.ngay_toi_moc <= 30)::numeric end,
           case when count(*) filter (where d.km_binh_quan_ngay>0) = 0 then 'khong_du_du_lieu' else 'du_bao' end,
           -- Độ tin cậy tính trên các xe THỰC SỰ có dữ liệu km; không có xe nào thì null
           round(avg(d.confidence) filter (where d.km_binh_quan_ngay>0), 2),
           jsonb_build_object('nguon', 'vehicle_km + repair_orders', 'moc_km', app.setting_int(v_tid,'bao_duong.chu_ky_km',10000),
                              'ghi_chu', 'Xe chưa từng bảo dưỡng: tính từ toàn bộ km đã ghi nhận; không thay thế Odo thực tế',
                              'cua_so_ngay', 30,
                              'so_xe_du_du_lieu',
                                count(*) filter (where d.km_binh_quan_ngay>0)),
           6
      from app.ai_intel_du_bao_bao_duong(v_tid, 90, v_route, v_vehicle, v_branch, v_office) d;
  end if;

  if p_metric_set in ('nhu_cau_van_chuyen', 'tong_quan') then
    for v_demand in select * from app.ai_intel_nhu_cau(v_tid, p_from, p_to, v_route, v_vehicle, v_branch, v_office) loop
      v_nhu_rows := v_nhu_rows + v_demand.so_chuyen;
      v_nhu_total := v_nhu_total + v_demand.so_khach;
      insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
      values (v_tid, v_run_id, 'nhu_cau_thu_' || v_demand.thu, 'Khách đặt/đã thu tiền theo thứ ' || v_demand.thu, 'so', case when v_demand.so_khach=0 then null else v_demand.so_khach end, case when v_demand.so_khach=0 then 'khong_du_du_lieu' else 'thuc_te' end, jsonb_build_object('nguon','seat_inventory + trips','so_chuyen',v_demand.so_chuyen,'thu',v_demand.thu), 20 + v_demand.thu);
    end loop;
    insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
    values (v_tid, v_run_id, 'nhu_cau_tong', 'Tổng khách đặt/đã thu tiền', 'so', case when v_nhu_rows = 0 or v_nhu_total=0 then null else v_nhu_total end, case when v_nhu_rows = 0 or v_nhu_total=0 then 'khong_du_du_lieu' else 'thuc_te' end, jsonb_build_object('nguon','seat_inventory + trips','so_chuyen',v_nhu_rows,'do_phu_phan_tram',v_demand_cov), 20);
  end if;

  -- ------------------------------------------------------------ hiệu quả tuyến (top 5)
  if p_metric_set in ('hieu_qua_tuyen', 'tong_quan') then
    for v_q in
      select hq.route_code, hq.route_name, hq.so_chuyen, hq.binh_quan_chuyen
        from app.ai_intel_hieu_qua_tuyen(v_tid, p_from, p_to, v_route, v_vehicle, v_branch, v_office) hq
       where hq.so_chuyen > 0
       order by hq.binh_quan_chuyen desc nulls last
       limit 5
    loop
      v_n := v_n + 1;
      insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
      values (v_tid, v_run_id, 'tuyen_' || v_q.route_code,
              format('Bình quân/chuyến tuyến %s (%s)', v_q.route_code, v_q.route_name),
              'dong', v_q.binh_quan_chuyen, case when v_q.binh_quan_chuyen is null then 'khong_du_du_lieu' else 'thuc_te' end,
              jsonb_build_object('nguon', 'trips + seat_inventory', 'so_chuyen', v_q.so_chuyen,
                                 'tuyen', v_q.route_code),
              10 + v_n);
    end loop;
  end if;

  return jsonb_build_object(
    'run_id', v_run_id,
    'metric_set', p_metric_set,
    'from_date', p_from,
    'to_date', p_to,
    'quality', v_quality,
    'coverage', v_cov_min,
    'as_of', now(),
    -- Phạm vi dữ liệu: nhà xe + bộ lọc người dùng truyền vào, để người đọc biết
    -- con số này tính từ phạm vi nào (yêu cầu 03.1: nêu rõ phạm vi dữ liệu).
    'scope', v_scope,
    'metrics', (select count(*) from public.ai_intel_metrics m
                 where m.tenant_id = v_tid and m.run_id = v_run_id),
    'conclusion', case
                    when v_quality = 'khong_du_du_lieu'
                      then 'KHÔNG KẾT LUẬN: độ phủ dữ liệu dưới 50% trong kỳ, số liệu không đủ tin cậy.'
                    when v_quality = 'mot_phan'
                      then 'Số liệu chỉ phản ánh một phần kỳ (độ phủ 50–90%), cần đối chiếu trước khi ra quyết định.'
                    else 'Số liệu có độ phủ tốt (trên 90%); các chỉ số đánh dấu uoc_tinh/du_bao cần đọc kèm căn cứ.'
                  end);
end;
$$;
create or replace function public.ai_intel_get(p_run_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_run record;
  v_result jsonb;
begin
  perform app.ai_intel_require('ai.intel.view');
  select * into v_run from public.ai_intel_runs
   where tenant_id = v_tid and id = p_run_id and app.ai_intel_run_access(tenant_id,scope);
  if not found then
    raise exception 'Không tìm thấy lượt phân tích %', p_run_id using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'run_id', v_run.id, 'metric_set', v_run.metric_set,
    'from_date', v_run.from_date, 'to_date', v_run.to_date,
    'quality', v_run.quality, 'coverage', v_run.coverage,
    'scope', v_run.scope, 'as_of', v_run.computed_at,
    'conclusion', case when v_run.quality='khong_du_du_lieu' then 'KHÔNG KẾT LUẬN: độ phủ dữ liệu dưới 50% trong kỳ, số liệu không đủ tin cậy.' when v_run.quality='mot_phan' then 'Số liệu chỉ phản ánh một phần kỳ (độ phủ 50–90%), cần đối chiếu trước khi ra quyết định.' else 'Số liệu có độ phủ tốt (trên 90%); các chỉ số đánh dấu uoc_tinh/du_bao cần đọc kèm căn cứ.' end,
    'metrics', coalesce((select jsonb_agg(jsonb_build_object(
                  'metric', m.metric, 'label', m.label, 'unit', m.unit,
                  'value', m.value, 'compare_prev', m.compare_prev,
                  'quality', m.quality, 'confidence', m.confidence,
                  'basis', m.basis) order by m.sort, m.metric)
                from public.ai_intel_metrics m
               where m.tenant_id = v_tid and m.run_id = v_run.id), '[]'::jsonb),
    'factors', coalesce((select jsonb_agg(jsonb_build_object(
                  'metric', f.metric, 'factor', f.factor, 'detail', f.detail,
                  'impact', f.impact, 'impact_unit', f.impact_unit,
                  'evidence', f.evidence) order by f.sort)
                from public.ai_intel_factors f
               where f.tenant_id = v_tid and f.run_id = v_run.id), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;
create or replace function public.ai_intel_history(p_limit int default 20)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
begin
  perform app.ai_intel_require('ai.intel.view');
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Giới hạn phải trong 1..100' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'run_id', r.id, 'metric_set', r.metric_set,
             'from_date', r.from_date, 'to_date', r.to_date,
             'quality', r.quality, 'coverage', r.coverage,
             'computed_at', r.computed_at) order by r.computed_at desc)
      from (select * from public.ai_intel_runs
             where tenant_id = v_tid and app.ai_intel_run_access(tenant_id,scope)
             order by computed_at desc limit p_limit) r), '[]'::jsonb);
end;
$$;
create or replace function public.ai_intel_scope_options() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_t uuid:=app.current_tenant_id(); v_tenant_wide boolean;
begin
  perform app.ai_intel_require('ai.intel.view');
  v_tenant_wide:=app.ai_intel_tenant_access(v_t,'ai.intel.view');
  return jsonb_build_object(
    'tenant_wide',v_tenant_wide,
    'branches',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name) from public.branches b where b.tenant_id=v_t and b.is_active and (v_tenant_wide or app.ai_intel_branch_access(v_t,b.id,'ai.intel.view'))),'[]'::jsonb),
    'offices',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'branch_id',o.branch_id) order by o.name) from public.ticket_offices o where o.tenant_id=v_t and o.is_active and (v_tenant_wide or app.ai_intel_office_access(v_t,o.id,'ai.intel.view'))),'[]'::jsonb),
    'routes',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'code',r.code,'name',r.name,
      'branch_id',case when v_tenant_wide or app.ai_intel_branch_access(v_t,r.branch_id,'ai.intel.view') then r.branch_id end,
      'office_id',case when v_tenant_wide or app.ai_intel_office_access(v_t,r.office_id,'ai.intel.view') then r.office_id end,
      'branch_ids',coalesce((select jsonb_agg(x.branch_id) from public.ai_intel_route_branches x where x.tenant_id=r.tenant_id and x.route_id=r.id and (v_tenant_wide or app.ai_intel_branch_access(v_t,x.branch_id,'ai.intel.view'))),'[]'::jsonb),
      'office_ids',coalesce((select jsonb_agg(x.office_id) from public.ai_intel_route_offices x where x.tenant_id=r.tenant_id and x.route_id=r.id and (v_tenant_wide or app.ai_intel_office_access(v_t,x.office_id,'ai.intel.view'))),'[]'::jsonb)) order by r.name) from public.routes r where r.tenant_id=v_t and app.ai_intel_route_access(v_t,r.id)),'[]'::jsonb),
    'vehicles',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'plate',v.plate,
      'branch_id',case when v_tenant_wide or app.ai_intel_branch_access(v_t,v.branch_id,'ai.intel.view') then v.branch_id end,
      'office_id',case when v_tenant_wide or app.ai_intel_office_access(v_t,v.office_id,'ai.intel.view') then v.office_id end) order by v.plate) from public.vehicles v where v.tenant_id=v_t and app.ai_intel_vehicle_access(v_t,v.id)),'[]'::jsonb));
end $$;
revoke all on function public.ai_intel_scope_options() from public,anon,authenticated;
grant execute on function public.ai_intel_scope_options() to authenticated;
revoke all on function public.ai_intel_run(text,date,date,jsonb),public.ai_intel_get(uuid),public.ai_intel_history(int) from public,anon;
grant execute on function public.ai_intel_run(text,date,date,jsonb),public.ai_intel_get(uuid),public.ai_intel_history(int) to authenticated;
revoke all on function app.ai_intel_du_bao_bao_duong(uuid,int,uuid,uuid,uuid,uuid),app.ai_intel_hieu_qua_tuyen(uuid,date,date,uuid,uuid,uuid,uuid) from public,anon,authenticated;
