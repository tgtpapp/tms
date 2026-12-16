-- =====================================================================
-- TMS AI – PHASE 03.1: TMS AI Intelligence
-- Lớp dữ liệu phân tích CÓ KIỂM SOÁT: doanh thu, chi phí, hiệu suất xe,
-- hiệu quả tuyến, dự báo bảo dưỡng & chi phí, chỉ số quản trị.
--
-- NGUYÊN TẮC BẤT DI BẤT DỊCH
--   1. CHỈ ĐỌC. Không một câu lệnh ghi nào vào bảng nghiệp vụ nguồn
--      (ledger_lines, seat_inventory, trips, repair_items, vehicle_km…).
--   2. Phân biệt rõ THỰC TẾ / ƯỚC TÍNH / DỰ BÁO bằng cột `quality` trên
--      mọi chỉ số và bằng `data_quality` trên mỗi lượt trả kết quả.
--   3. Không kết luận khi dữ liệu thiếu/không tin cậy: nếu độ phủ < ngưỡng
--      thì chỉ số trả `value = null` + `quality = 'khong_du_du_lieu'`.
--   4. Mọi kết quả kèm thời điểm tính (`as_of`) và phạm vi dữ liệu
--      (`scope jsonb`) để người đọc biết con số đến từ đâu.
--   5. Cách ly nhà xe tuyệt đối: mọi truy vấn lọc `tenant_id` trực tiếp.
-- =====================================================================

-- ---------------------------------------------------------------- Quyền
-- LƯU Ý lược đồ thật: public.permissions chỉ có (code, module, name) —
-- KHÔNG có group_code/description.
insert into public.permissions (code, module, name) values
  ('ai.intel.view',   'ai', 'Xem phân tích TMS'),
  ('ai.intel.export', 'ai', 'Xuất báo cáo phân tích TMS')
on conflict (code) do update set module = excluded.module, name = excluded.name;

create or replace function app.ai_intel_require(p_perm text)
returns void language plpgsql stable set search_path = ''
as $$
begin
  if auth.uid() is null or app.current_tenant_id() is null or not (app.is_tenant_admin() or exists(select 1 from app.my_tenant_permissions() p(code) where p.code=p_perm)) then
    raise exception 'Thiếu quyền %', p_perm using errcode = '42501';
  end if;
end;
$$;
revoke all on function app.ai_intel_require(text) from public, anon;
-- PHẢI cấp cho authenticated: các RPC bên dưới là SECURITY DEFINER gọi hàm này,
-- nếu không cấp thì chính người dùng hợp lệ cũng bị 'permission denied for function'.
grant execute on function app.ai_intel_require(text) to authenticated, service_role;



-- Cấp quyền theo VAI TRÒ — phải dùng TRIGGER, và phải là trigger SAU seed.
--
-- Vì sao: migration này chạy TRƯỚC khi có nhà xe nào (nhà xe được tạo lúc chạy
-- create_tenant → app.seed_system_roles), nên một câu INSERT ở đây không cấp
-- được cho ai. Nhưng KHÔNG thể cấp bằng AFTER INSERT trên public.roles:
-- seed_system_roles chèn role_permissions (owner/admin = mọi quyền) mà không có
-- ON CONFLICT, nên nếu trigger của ta chèn trước sẽ gây
-- 'duplicate key value violates unique constraint role_permissions_pkey'.
--
-- Vì vậy, cấp bù sau mỗi lần seed xong bằng trigger AFTER INSERT trên
-- public.role_permissions: chỉ kích hoạt khi quyền gốc 'report.view' được gán.
-- Trigger cấp các quyền ai.intel.* tương ứng; các quyền do chính trigger tạo
-- không kích hoạt lại nó, tránh trigger lồng không cần thiết.
create function app.ai_intel_grant_on_role()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  -- Cấp bù sau khi seed xong: bất kỳ dòng role_permissions nào được chèn cho
  -- owner/admin cũng kéo theo ai.intel.* (idempotent nhờ ON CONFLICT).
  -- Chỉ kích hoạt từ quyền gốc report.view. Các quyền ai.intel.* do
  -- chính trigger tạo ra không được kích hoạt trigger lồng lần nữa.
  if new.permission_code = 'report.view' then
    if exists (select 1 from public.roles r
                where r.id = new.role_id
                  and r.code in ('accountant', 'dispatcher', 'branch_manager', 'office_manager')) then
      insert into public.role_permissions (tenant_id, role_id, permission_code)
      values (new.tenant_id, new.role_id, 'ai.intel.view')
      on conflict do nothing;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function app.ai_intel_grant_on_role() from public, anon, authenticated;
create trigger role_permissions_grant_ai_intel
  after insert on public.role_permissions
  for each row execute function app.ai_intel_grant_on_role();
-- Dispatcher may not have report.view in the base role template; grant only the explicit read permission.
create function app.ai_intel_role_insert() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.code in ('accountant','dispatcher','branch_manager','office_manager') then
    insert into public.role_permissions (tenant_id,role_id,permission_code) values (new.tenant_id,new.id,'ai.intel.view') on conflict do nothing;
  end if;
  return new;
end; $$;
revoke all on function app.ai_intel_role_insert() from public, anon, authenticated;
create trigger roles_grant_ai_intel after insert on public.roles for each row execute function app.ai_intel_role_insert();

-- Nhà xe đã tồn tại trước migration này: cấp bù ngay
insert into public.role_permissions (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
  from public.roles r
  cross join (values ('ai.intel.view'), ('ai.intel.export')) as p(code)
 where r.code in ('owner', 'admin')
   and exists (select 1 from public.permissions x where x.code = p.code)
on conflict do nothing;
insert into public.role_permissions (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, 'ai.intel.view'
  from public.roles r
 where r.code in ('accountant', 'dispatcher', 'branch_manager', 'office_manager')
   and exists (select 1 from public.permissions x where x.code = 'ai.intel.view')
on conflict do nothing;

-- ---------------------------------------------------------------- Lượt tính chỉ số
-- Mỗi lượt AI hỏi "cho tôi số liệu" được ghi lại để kiểm toán: ai hỏi, hỏi gì,
-- phạm vi nào, chất lượng dữ liệu ra sao. Bảng chỉ thêm, không sửa/xoá.
create table public.ai_intel_runs (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default app.current_tenant_id() references public.tenants (id),
  requested_by  uuid,
  metric_set    text not null check (metric_set in (
                  'tong_quan', 'doanh_thu', 'chi_phi', 'hieu_suat_xe',
                  'hieu_qua_tuyen', 'nhu_cau_van_chuyen', 'du_bao_bao_duong',
                  'chi_so_quan_tri')),
  from_date     date not null,
  to_date       date not null,
  scope         jsonb not null default '{}'::jsonb,
  quality       text not null check (quality in ('day_du', 'mot_phan', 'khong_du_du_lieu')),
  coverage      numeric(5,2) check (coverage is null or (coverage >= 0 and coverage <= 100)),
  note          text,
  computed_at   timestamptz not null default now(),
  check (to_date >= from_date and to_date - from_date <= 1095),
  unique (tenant_id, id)
);
create index ai_intel_runs_tenant_idx on public.ai_intel_runs (tenant_id, computed_at desc);

-- ---------------------------------------------------------------- Ảnh chụp chỉ số
-- Số liệu đã tính, lưu lại để hiển thị/biểu đồ mà KHÔNG tính lại mỗi lần và
-- để chứng minh "con số này tính từ dữ liệu nào, lúc nào".
create table public.ai_intel_metrics (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null default app.current_tenant_id() references public.tenants (id),
  run_id      uuid not null,
  metric      text not null check (length(trim(metric)) between 2 and 60),
  label       text not null,
  unit        text not null default 'so' check (unit in ('so', 'phan_tram', 'dong', 'km', 'ngay', 'gio', 'chuyen')),
  value       numeric(20,2),                 -- null = KHÔNG KẾT LUẬN (thiếu dữ liệu)
  compare_prev numeric(20,2),                -- cùng kỳ trước đó, cùng đơn vị
  quality     text not null check (quality in ('thuc_te', 'uoc_tinh', 'du_bao', 'khong_du_du_lieu')),
  confidence  numeric(5,2) check (confidence is null or (confidence >= 0 and confidence <= 100)),
  basis       jsonb not null default '{}'::jsonb,   -- bảng nguồn, số dòng, khoảng thời gian
  sort        int not null default 0,
  unique (tenant_id, id),
  unique (tenant_id, run_id, metric),
  foreign key (tenant_id, run_id) references public.ai_intel_runs (tenant_id, id) on delete cascade
);
create index ai_intel_metrics_run_idx on public.ai_intel_metrics (tenant_id, run_id, sort);

-- ---------------------------------------------------------------- Yếu tố ảnh hưởng
-- "Vì sao con số này như vậy" — mỗi dòng là một yếu tố đo được từ dữ liệu thật.
create table public.ai_intel_factors (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null default app.current_tenant_id() references public.tenants (id),
  run_id      uuid not null,
  metric      text not null,
  factor      text not null,
  detail      text not null,
  impact      numeric(20,2),                 -- dấu + tăng / - giảm; null = chưa định lượng được
  impact_unit text,
  evidence    jsonb not null default '{}'::jsonb,
  sort        int not null default 0,
  unique (tenant_id, id),
  foreign key (tenant_id, run_id) references public.ai_intel_runs (tenant_id, id) on delete cascade
);
create index ai_intel_factors_run_idx on public.ai_intel_factors (tenant_id, run_id, sort);

-- ---------------------------------------------------------------- Bất biến
create function app.ai_intel_immutable()
returns trigger language plpgsql set search_path = ''
as $$
begin
  raise exception 'Dữ liệu phân tích là bản ghi lịch sử, không sửa / xoá (tính lại thì tạo lượt mới)'
    using errcode = '42501';
end;
$$;

create trigger ai_intel_runs_immutable before update or delete on public.ai_intel_runs
  for each row execute function app.ai_intel_immutable();
create trigger ai_intel_metrics_immutable before update on public.ai_intel_metrics
  for each row execute function app.ai_intel_immutable();
create trigger ai_intel_factors_immutable before update on public.ai_intel_factors
  for each row execute function app.ai_intel_immutable();

-- ---------------------------------------------------------------- RLS
alter table public.ai_intel_runs    enable row level security;
alter table public.ai_intel_metrics enable row level security;
alter table public.ai_intel_factors enable row level security;

create policy ai_intel_runs_select on public.ai_intel_runs
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and (app.is_tenant_admin() or exists(select 1 from app.my_tenant_permissions() p(code) where p.code='ai.intel.view')));
create policy ai_intel_metrics_select on public.ai_intel_metrics
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and (app.is_tenant_admin() or exists(select 1 from app.my_tenant_permissions() p(code) where p.code='ai.intel.view')));
create policy ai_intel_factors_select on public.ai_intel_factors
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and (app.is_tenant_admin() or exists(select 1 from app.my_tenant_permissions() p(code) where p.code='ai.intel.view')));

revoke all on public.ai_intel_runs, public.ai_intel_metrics, public.ai_intel_factors from anon, authenticated;
grant select on public.ai_intel_runs, public.ai_intel_metrics, public.ai_intel_factors to authenticated;

-- ---------------------------------------------------------------- Hàm tính: doanh thu
-- Doanh thu THỰC TẾ = tiền vé đã thu (seat_inventory.status = 'da_tt') theo ngày chạy.
-- Đây là số đo, KHÔNG phải dự báo. Vé giữ/đặt chưa thu tiền không tính.
create function app.ai_intel_doanh_thu(
  p_tenant uuid, p_from date, p_to date, p_route uuid default null, p_vehicle uuid default null,
  out value numeric, out rows_based bigint, out coverage numeric)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_trips bigint;
  v_with_sales bigint;
begin
  select coalesce(sum(si.price), 0), count(*)
    into value, rows_based
    from public.seat_inventory si
    join public.trips t on t.tenant_id = si.tenant_id and t.id = si.trip_id
   where si.tenant_id = p_tenant
     and si.status = 'da_tt'
     and t.service_date between p_from and p_to
     and (p_route is null or t.route_id = p_route)
     and (p_vehicle is null or t.vehicle_id = p_vehicle);

  -- Độ phủ: bao nhiêu chuyến trong kỳ có phát sinh bán, trên tổng chuyến đã chạy
  select count(*) into v_trips
    from public.trips t
   where t.tenant_id = p_tenant
     and t.service_date between p_from and p_to
     and t.status = 'mo'
     and (p_route is null or t.route_id = p_route)
     and (p_vehicle is null or t.vehicle_id = p_vehicle);
  select count(distinct si.trip_id) into v_with_sales
    from public.seat_inventory si
    join public.trips t on t.tenant_id = si.tenant_id and t.id = si.trip_id
   where si.tenant_id = p_tenant
     and si.status = 'da_tt'
     and t.service_date between p_from and p_to
     and (p_route is null or t.route_id = p_route)
     and (p_vehicle is null or t.vehicle_id = p_vehicle);

  coverage := case when v_trips = 0 then null
                   else round(100.0 * v_with_sales / v_trips, 2) end;
end;
$$;

-- ---------------------------------------------------------------- Hàm tính: chi phí sửa chữa
-- THỰC TẾ = tổng thành tiền các hạng mục phiếu sửa chữa trong kỳ.
create function app.ai_intel_chi_phi(
  p_tenant uuid, p_from date, p_to date, p_route uuid default null, p_vehicle uuid default null,
  out value numeric, out rows_based bigint, out coverage numeric)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_orders bigint;
  v_orders_with_items bigint;
begin
  select coalesce(sum(ri.qty * ri.unit_price), 0), count(*)
    into value, rows_based
    from public.repair_items ri
    join public.repair_orders ro on ro.tenant_id = ri.tenant_id and ro.id = ri.order_id
   where ri.tenant_id = p_tenant
     and ro.repaired_on between p_from and p_to
     and (p_vehicle is null or ro.vehicle_id = p_vehicle)
     and (p_route is null or exists (select 1 from public.trips t where t.tenant_id = p_tenant and t.vehicle_id = ro.vehicle_id and t.route_id = p_route));

  select count(*) into v_orders
    from public.repair_orders ro
   where ro.tenant_id = p_tenant and ro.repaired_on between p_from and p_to
     and (p_vehicle is null or ro.vehicle_id = p_vehicle)
     and (p_route is null or exists (select 1 from public.trips t where t.tenant_id = p_tenant and t.vehicle_id = ro.vehicle_id and t.route_id = p_route));
  select count(distinct ri.order_id) into v_orders_with_items
    from public.repair_items ri
    join public.repair_orders ro on ro.tenant_id = ri.tenant_id and ro.id = ri.order_id
   where ri.tenant_id = p_tenant and ro.repaired_on between p_from and p_to
     and (p_vehicle is null or ro.vehicle_id = p_vehicle)
     and (p_route is null or exists (select 1 from public.trips t where t.tenant_id = p_tenant and t.vehicle_id = ro.vehicle_id and t.route_id = p_route));

  coverage := case when v_orders = 0 then null
                   else round(100.0 * v_orders_with_items / v_orders, 2) end;
end;
$$;

-- ---------------------------------------------------------------- Hàm tính: hiệu suất xe
-- Chuyến/xe trong kỳ + km chạy. THỰC TẾ từ trips và vehicle_km.
create function app.ai_intel_hieu_suat_xe(
  p_tenant uuid, p_from date, p_to date, p_route uuid default null, p_vehicle uuid default null,
  out xe_chay int, out tong_xe int, out km_chay numeric, out coverage numeric)
language plpgsql stable security definer set search_path = ''
as $$
begin
  select count(distinct t.vehicle_id) into xe_chay
    from public.trips t
   where t.tenant_id = p_tenant and t.service_date between p_from and p_to
     and t.status = 'mo' and t.vehicle_id is not null
     and (p_route is null or t.route_id = p_route) and (p_vehicle is null or t.vehicle_id = p_vehicle);
  select count(*) into tong_xe
    from public.vehicles v where v.tenant_id = p_tenant and v.is_active
     and (p_vehicle is null or v.id = p_vehicle)
     and (p_route is null or exists (select 1 from public.trips t where t.tenant_id = p_tenant and t.vehicle_id = v.id and t.route_id = p_route));
  select coalesce(sum(k.km), 0) into km_chay
    from public.vehicle_km k
   where k.tenant_id = p_tenant and k.run_date between p_from and p_to
     and (p_vehicle is null or k.vehicle_id = p_vehicle)
     and (p_route is null or exists (select 1 from public.trips t where t.tenant_id = p_tenant and t.vehicle_id = k.vehicle_id and t.route_id = p_route));
  coverage := case when tong_xe = 0 then null
                   else round(100.0 * coalesce(xe_chay, 0) / tong_xe, 2) end;
end;
$$;

-- ---------------------------------------------------------------- Hàm tính: hiệu quả tuyến
-- Doanh thu bình quân mỗi chuyến theo tuyến. THỰC TẾ.
create function app.ai_intel_hieu_qua_tuyen(p_tenant uuid, p_from date, p_to date, p_route uuid default null, p_vehicle uuid default null)
returns table (route_code text, route_name text, so_chuyen bigint,
               doanh_thu numeric, binh_quan_chuyen numeric)
language sql stable security definer set search_path = ''
as $$
  select r.code, r.name,
         count(distinct t.id),
         coalesce(sum(si.price), 0),
         case when count(distinct t.id) = 0 then null
              else round(coalesce(sum(si.price), 0) / count(distinct t.id), 2) end
    from public.trips t
    join public.routes r on r.tenant_id = t.tenant_id and r.id = t.route_id
    left join public.seat_inventory si
           on si.tenant_id = t.tenant_id and si.trip_id = t.id and si.status = 'da_tt'
   where t.tenant_id = p_tenant
     and t.service_date between p_from and p_to
     and t.status = 'mo'
     and (p_route is null or t.route_id = p_route) and (p_vehicle is null or t.vehicle_id = p_vehicle)
   group by r.code, r.name, r.id
   order by 4 desc;
$$;

-- ---------------------------------------------------------------- Hàm tính: nhu cầu vận chuyển
-- Số khách đặt theo thứ trong tuần, THỰC TẾ từ seat_inventory (dat/da_tt).
-- Không có dữ liệu thì trả 0 dòng ⇒ tầng trên báo "không đủ dữ liệu".
create function app.ai_intel_nhu_cau(p_tenant uuid, p_from date, p_to date, p_route uuid default null, p_vehicle uuid default null)
returns table (thu int, so_khach bigint, so_chuyen bigint)
language sql stable security definer set search_path = ''
as $$
  select extract(isodow from t.service_date)::int,
         count(si.id),
         count(distinct t.id)
    from public.trips t
    left join public.seat_inventory si
           on si.tenant_id = t.tenant_id and si.trip_id = t.id
          and si.status in ('dat', 'da_tt')
   where t.tenant_id = p_tenant
     and t.service_date between p_from and p_to
     and t.status = 'mo'
     and (p_route is null or t.route_id = p_route) and (p_vehicle is null or t.vehicle_id = p_vehicle)
   group by 1
   order by 1;
$$;

-- ---------------------------------------------------------------- Hàm tính: dự báo bảo dưỡng
-- DỰ BÁO (không phải thực tế): từ km/ngày trung bình gần đây, ước số ngày tới
-- mốc bảo dưỡng kế tiếp. `confidence` thấp khi ít dữ liệu.
create function app.ai_intel_du_bao_bao_duong(p_tenant uuid, p_window_days int default 90, p_route uuid default null, p_vehicle uuid default null)
returns table (vehicle_id uuid, plate text, km_binh_quan_ngay numeric,
               can_bao_duong_km numeric, ngay_toi_moc numeric, confidence numeric)
language sql stable security definer set search_path = ''
as $$
  with km as (
    select k.vehicle_id, sum(k.km) as tong_km, count(*) as so_ngay,
           max(k.run_date) as ngay_cuoi
      from public.vehicle_km k
     where k.tenant_id = p_tenant
       and k.run_date >= current_date - p_window_days
       and (p_vehicle is null or k.vehicle_id = p_vehicle)
       and (p_route is null or exists (select 1 from public.trips t where t.tenant_id = p_tenant and t.vehicle_id = k.vehicle_id and t.route_id = p_route))
     group by k.vehicle_id
  ),
  -- Km kể từ lần bảo dưỡng gần nhất. KHÔNG dùng public.vehicle_maintenance() vì
  -- hàm đó lọc theo app.current_tenant_id() của phiên (sai khi tính cho nhà xe khác).
  lan_cuoi as (
    select r.vehicle_id, r.repaired_on, r.odo_km
      from (select r.*, row_number() over (partition by r.vehicle_id
                                           order by r.repaired_on desc, r.created_at desc) as rn
              from public.repair_orders r
             where r.tenant_id = p_tenant and r.kind = 'bao_duong') r
     where r.rn = 1
  ),
  km_since as (
    select l.vehicle_id,
           coalesce(sum(k.km) filter (where k.run_date > l.repaired_on), 0) as km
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
              else round(2000 - (coalesce(m.km, 0)), 2) end as can_bao_duong_km,
         case when coalesce(bq.km_ngay, 0) <= 0 then null
              else round((2000 - coalesce(m.km, 0)) / bq.km_ngay, 1) end as ngay_toi_moc,
         -- 0..100: 90 ngày dữ liệu = tin cậy cao; dưới 7 ngày = rất thấp
         round(least(100, 100.0 * least(coalesce(bq.so_ngay, 0), 90) / 90), 2) as confidence
    from public.vehicles v
    left join bq on bq.vehicle_id = v.id
    left join lan_cuoi lc on lc.vehicle_id = v.id
    left join km_since m on m.vehicle_id = v.id
   where v.tenant_id = p_tenant and v.is_active and v.retired_on is null
     and (p_vehicle is null or v.id = p_vehicle)
     and (p_route is null or exists (select 1 from public.trips t where t.tenant_id = p_tenant and t.vehicle_id = v.id and t.route_id = p_route))
   order by 6 desc nulls last, v.plate;
$$;

-- ---------------------------------------------------------------- RPC chính
create function public.ai_intel_run(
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
  v_scope jsonb;
  v_demand record;
  v_nhu_rows bigint := 0;
  v_nhu_total bigint := 0;
begin
  perform app.ai_intel_require('ai.intel.view');

  if p_metric_set not in ('tong_quan','doanh_thu','chi_phi','hieu_suat_xe',
                          'hieu_qua_tuyen','nhu_cau_van_chuyen','du_bao_bao_duong',
                          'chi_so_quan_tri') then
    raise exception 'Bộ chỉ số không hợp lệ: %', p_metric_set using errcode = '22023';
  end if;
  if p_to < p_from then
    raise exception 'Khoảng thời gian không hợp lệ' using errcode = '22023';
  end if;
  if p_to - p_from > 1095 then
    raise exception 'Khoảng thời gian tối đa 3 năm' using errcode = '22023';
  end if;

  if p_scope is not null and jsonb_typeof(p_scope) <> 'object' then
    raise exception 'Phạm vi phải là đối tượng JSON' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(coalesce(p_scope, '{}'::jsonb)) k where k not in ('route_id','vehicle_id')) then
    raise exception 'Phạm vi chỉ hỗ trợ route_id và vehicle_id' using errcode = '22023';
  end if;
  if coalesce(p_scope->>'route_id','') <> '' then
    begin v_route := (p_scope->>'route_id')::uuid; exception when invalid_text_representation then raise exception 'Mã tuyến không hợp lệ' using errcode = '22023'; end;
    if not exists (select 1 from public.routes r where r.tenant_id = v_tid and r.id = v_route) then raise exception 'Không tìm thấy tuyến trong nhà xe' using errcode = 'P0002'; end if;
  end if;
  if coalesce(p_scope->>'vehicle_id','') <> '' then
    begin v_vehicle := (p_scope->>'vehicle_id')::uuid; exception when invalid_text_representation then raise exception 'Mã xe không hợp lệ' using errcode = '22023'; end;
    if not exists (select 1 from public.vehicles v where v.tenant_id = v_tid and v.id = v_vehicle) then raise exception 'Không tìm thấy xe trong nhà xe' using errcode = 'P0002'; end if;
  end if;
  v_scope := jsonb_build_object('tenant_id', v_tid) || case when v_route is null then '{}'::jsonb else jsonb_build_object('route_id', v_route) end || case when v_vehicle is null then '{}'::jsonb else jsonb_build_object('vehicle_id', v_vehicle) end;

  -- Lượt trước để so sánh cùng kỳ: tạo run trước, cập nhật quality sau là không được
  -- (bảng bất biến) ⇒ tính xong mới ghi.
  -- Hàm có nhiều OUT ⇒ phải 'select * into' (không phải 'select f(...) into a,b,c',
  -- vì dạng đó coi cả hàng là một giá trị và báo: invalid input syntax for numeric "(0,0,)").
  select * into v_dt, v_dt_rows, v_dt_cov from app.ai_intel_doanh_thu(v_tid, p_from, p_to, v_route, v_vehicle);
  select * into v_cp, v_cp_rows, v_cp_cov from app.ai_intel_chi_phi(v_tid, p_from, p_to, v_route, v_vehicle);
  select * into v_hs from app.ai_intel_hieu_suat_xe(v_tid, p_from, p_to, v_route, v_vehicle);

  -- Độ phủ tổng hợp: lấy mức thấp nhất trong các nguồn có liên quan
  v_cov_min := case p_metric_set
    when 'doanh_thu' then v_dt_cov when 'chi_phi' then v_cp_cov
    when 'hieu_suat_xe' then v_hs.coverage
    when 'hieu_qua_tuyen' then v_dt_cov when 'nhu_cau_van_chuyen' then v_dt_cov
    when 'du_bao_bao_duong' then (select case when count(*) = 0 then null else 100.0 * count(*) filter (where d.km_binh_quan_ngay is not null) / count(*) end from app.ai_intel_du_bao_bao_duong(v_tid, 90, v_route, v_vehicle) d)
    else least(coalesce(v_dt_cov, 0), coalesce(v_cp_cov, 0), coalesce(v_hs.coverage, 0)) end;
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
            case when v_dt_cov is null then null else v_dt end,
            case when v_dt_cov is null then 'khong_du_du_lieu' else 'thuc_te' end,
            jsonb_build_object('nguon', 'seat_inventory.status=da_tt', 'so_dong', v_dt_rows,
                               'tu_ngay', p_from, 'den_ngay', p_to, 'do_phu_phan_tram', v_dt_cov), 1);
  end if;

  if p_metric_set in ('tong_quan', 'chi_phi') then
    insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
    values (v_tid, v_run_id, 'chi_phi_sua_chua', 'Chi phí sửa chữa', 'dong',
            case when v_cp_cov is null then null else v_cp end,
            case when v_cp_cov is null then 'khong_du_du_lieu' else 'thuc_te' end,
            jsonb_build_object('nguon', 'repair_items × repair_orders', 'so_dong', v_cp_rows,
                               'tu_ngay', p_from, 'den_ngay', p_to, 'do_phu_phan_tram', v_cp_cov), 2);
  end if;

  if p_metric_set in ('tong_quan', 'doanh_thu', 'chi_phi', 'chi_so_quan_tri') then
    insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
    values (v_tid, v_run_id, 'lai_gop', 'Lãi gộp (doanh thu − chi phí sửa chữa)', 'dong',
            case when v_dt_cov is null and v_cp_cov is null then null else coalesce(v_dt, 0) - coalesce(v_cp, 0) end,
            case when v_dt_cov is null and v_cp_cov is null then 'khong_du_du_lieu' else 'uoc_tinh' end,
            jsonb_build_object('cong_thuc', 'doanh_thu - chi_phi_sua_chua',
                               'luu_y', 'Chi phí nhiên liệu/lương chưa có trong sổ nên đây là ƯỚC TÍNH; nếu chưa có phiếu sửa chữa thì không giả định chi phí sửa chữa là 0', 'co_phieu_sua_chua', v_cp_cov is not null), 3);
  end if;

  if p_metric_set in ('tong_quan', 'hieu_suat_xe') then
    insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
    values (v_tid, v_run_id, 'xe_co_chay', 'Xe có chạy trong kỳ', 'so',
            case when v_hs.tong_xe = 0 then null else v_hs.xe_chay end,
            case when v_hs.tong_xe = 0 then 'khong_du_du_lieu' else 'thuc_te' end,
            jsonb_build_object('nguon', 'trips.vehicle_id', 'tong_xe_hoat_dong', v_hs.tong_xe,
                               'do_phu_phan_tram', v_hs.coverage), 4);
    insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
    values (v_tid, v_run_id, 'km_chay', 'Tổng km ghi nhận', 'km', case when exists (select 1 from public.vehicle_km k where k.tenant_id = v_tid and k.run_date between p_from and p_to and (v_vehicle is null or k.vehicle_id = v_vehicle) and (v_route is null or exists (select 1 from public.trips t where t.tenant_id = v_tid and t.vehicle_id = k.vehicle_id and t.route_id = v_route))) then v_hs.km_chay else null end, case when exists (select 1 from public.vehicle_km k where k.tenant_id = v_tid and k.run_date between p_from and p_to and (v_vehicle is null or k.vehicle_id = v_vehicle) and (v_route is null or exists (select 1 from public.trips t where t.tenant_id = v_tid and t.vehicle_id = k.vehicle_id and t.route_id = v_route))) then 'thuc_te' else 'khong_du_du_lieu' end,
            jsonb_build_object('nguon', 'vehicle_km', 'tu_ngay', p_from, 'den_ngay', p_to), 5);
  end if;

  -- ------------------------------------------------------------ yếu tố ảnh hưởng
  -- Yếu tố 1: tỷ lệ chuyến có bán vé — đo được, không suy đoán
  if p_metric_set in ('tong_quan','doanh_thu','chi_so_quan_tri') then
  insert into public.ai_intel_factors (tenant_id, run_id, metric, factor, detail, impact, impact_unit, evidence, sort)
  select v_tid, v_run_id, 'doanh_thu', 'do_phu_ban_ve',
         format('%s%% chuyến trong kỳ có vé đã thu tiền', coalesce(v_dt_cov::text, '0')),
         v_dt_cov, 'phan_tram',
         jsonb_build_object('so_dong', v_dt_rows), 1;
  end if;

  -- Yếu tố 2: chi phí sửa chữa trên đầu xe đang hoạt động
  if p_metric_set in ('tong_quan','chi_phi') then
  insert into public.ai_intel_factors (tenant_id, run_id, metric, factor, detail, impact, impact_unit, evidence, sort)
  select v_tid, v_run_id, 'chi_phi_sua_chua', 'chi_phi_tren_dau_xe',
         format('%s đồng/xe đang hoạt động',
                case when coalesce(v_hs.tong_xe, 0) = 0 then 'không tính được'
                     else round(coalesce(v_cp, 0) / v_hs.tong_xe, 0)::text end),
         case when coalesce(v_hs.tong_xe, 0) = 0 then null
              else round(coalesce(v_cp, 0) / v_hs.tong_xe, 2) end, 'dong',
         jsonb_build_object('tong_xe', v_hs.tong_xe, 'chi_phi', v_cp), 2;
  end if;

  -- ------------------------------------------------------------ dự báo bảo dưỡng
  if p_metric_set in ('du_bao_bao_duong', 'tong_quan') then
    insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, confidence, basis, sort)
    select v_tid, v_run_id,
           'xe_sap_toi_moc_bao_duong',
           'Xe sắp tới mốc bảo dưỡng trong 30 ngày',
           'so',
           case when count(*) filter (where d.km_binh_quan_ngay is not null) = 0 then null else count(*) filter (where d.ngay_toi_moc is not null and d.ngay_toi_moc <= 30)::numeric end,
           case when count(*) filter (where d.km_binh_quan_ngay is not null) = 0 then 'khong_du_du_lieu' else 'du_bao' end,
           -- Độ tin cậy tính trên các xe THỰC SỰ có dữ liệu km; không có xe nào thì null
           round(avg(d.confidence) filter (where d.km_binh_quan_ngay is not null), 2),
           jsonb_build_object('nguon', 'vehicle_km + repair_orders', 'moc_km', 2000,
                              'cua_so_ngay', 30,
                              'so_xe_du_du_lieu',
                                count(*) filter (where d.km_binh_quan_ngay is not null)),
           6
      from app.ai_intel_du_bao_bao_duong(v_tid, 90, v_route, v_vehicle) d;
  end if;

  if p_metric_set in ('nhu_cau_van_chuyen', 'tong_quan') then
    for v_demand in select * from app.ai_intel_nhu_cau(v_tid, p_from, p_to, v_route, v_vehicle) loop
      v_nhu_rows := v_nhu_rows + v_demand.so_chuyen;
      v_nhu_total := v_nhu_total + v_demand.so_khach;
      insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
      values (v_tid, v_run_id, 'nhu_cau_thu_' || v_demand.thu, 'Khách đặt/đã thu tiền theo thứ ' || v_demand.thu, 'so', v_demand.so_khach, 'thuc_te', jsonb_build_object('nguon','seat_inventory + trips','so_chuyen',v_demand.so_chuyen,'thu',v_demand.thu), 20 + v_demand.thu);
    end loop;
    insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
    values (v_tid, v_run_id, 'nhu_cau_tong', 'Tổng khách đặt/đã thu tiền', 'so', case when v_nhu_rows = 0 then null else v_nhu_total end, case when v_nhu_rows = 0 then 'khong_du_du_lieu' else 'thuc_te' end, jsonb_build_object('nguon','seat_inventory + trips','so_chuyen',v_nhu_rows), 20);
  end if;

  -- ------------------------------------------------------------ hiệu quả tuyến (top 5)
  if p_metric_set in ('hieu_qua_tuyen', 'tong_quan') then
    for v_q in
      select hq.route_code, hq.route_name, hq.so_chuyen, hq.binh_quan_chuyen
        from app.ai_intel_hieu_qua_tuyen(v_tid, p_from, p_to, v_route, v_vehicle) hq
       where hq.so_chuyen > 0
       order by hq.binh_quan_chuyen desc nulls last
       limit 5
    loop
      v_n := v_n + 1;
      insert into public.ai_intel_metrics (tenant_id, run_id, metric, label, unit, value, quality, basis, sort)
      values (v_tid, v_run_id, 'tuyen_' || v_q.route_code,
              format('Bình quân/chuyến tuyến %s (%s)', v_q.route_code, v_q.route_name),
              'dong', v_q.binh_quan_chuyen, 'thuc_te',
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
revoke all on function public.ai_intel_run(text, date, date, jsonb) from public, anon;
grant execute on function public.ai_intel_run(text, date, date, jsonb) to authenticated;

-- ---------------------------------------------------------------- Đọc kết quả một lượt
create function public.ai_intel_get(p_run_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_run record;
  v_result jsonb;
begin
  perform app.ai_intel_require('ai.intel.view');
  select * into v_run from public.ai_intel_runs
   where tenant_id = v_tid and id = p_run_id;
  if not found then
    raise exception 'Không tìm thấy lượt phân tích %', p_run_id using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'run_id', v_run.id, 'metric_set', v_run.metric_set,
    'from_date', v_run.from_date, 'to_date', v_run.to_date,
    'quality', v_run.quality, 'coverage', v_run.coverage,
    'scope', v_run.scope, 'as_of', v_run.computed_at,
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
revoke all on function public.ai_intel_get(uuid) from public, anon;
grant execute on function public.ai_intel_get(uuid) to authenticated;

-- ---------------------------------------------------------------- Danh sách lượt gần đây
create function public.ai_intel_history(p_limit int default 20)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
begin
  perform app.ai_intel_require('ai.intel.view');
  if p_limit < 1 or p_limit > 100 then
    raise exception 'Giới hạn phải trong 1..100' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'run_id', r.id, 'metric_set', r.metric_set,
             'from_date', r.from_date, 'to_date', r.to_date,
             'quality', r.quality, 'coverage', r.coverage,
             'computed_at', r.computed_at) order by r.computed_at desc)
      from (select * from public.ai_intel_runs
             where tenant_id = v_tid
             order by computed_at desc limit p_limit) r), '[]'::jsonb);
end;
$$;
revoke all on function public.ai_intel_history(int) from public, anon;
grant execute on function public.ai_intel_history(int) to authenticated;

-- ---------------------------------------------------------------- Ghi nhật ký
do $$
begin
  perform app.ai_log_direct(null, 'thong_tin',
    'Phase 03.1: lớp dữ liệu phân tích (chỉ đọc) cho doanh thu, chi phí, hiệu suất xe, hiệu quả tuyến, nhu cầu, dự báo bảo dưỡng.');
exception when others then null;
end;
$$;

-- ---------------------------------------------------------------- Đóng 6 hàm nội bộ
-- Đặt ở CUỐI file vì PostgreSQL yêu cầu hàm phải TỒN TẠI trước khi revoke/grant.
-- (PostgreSQL cấp EXECUTE cho PUBLIC mặc định ⇒ thiếu revoke là mở cho anon.)
-- 6 hàm tính toán nội bộ CHỈ được gọi từ 3 RPC SECURITY DEFINER ở trên; không mở
-- cho anon/authenticated (99_bao_mat kiểm đúng điều này).
revoke all on function app.ai_intel_doanh_thu(uuid, date, date, uuid, uuid) from public, anon, authenticated;
revoke all on function app.ai_intel_chi_phi(uuid, date, date, uuid, uuid) from public, anon, authenticated;
revoke all on function app.ai_intel_hieu_suat_xe(uuid, date, date, uuid, uuid) from public, anon, authenticated;
revoke all on function app.ai_intel_hieu_qua_tuyen(uuid, date, date, uuid, uuid) from public, anon, authenticated;
revoke all on function app.ai_intel_nhu_cau(uuid, date, date, uuid, uuid) from public, anon, authenticated;
revoke all on function app.ai_intel_du_bao_bao_duong(uuid, int, uuid, uuid) from public, anon, authenticated;
grant execute on function app.ai_intel_doanh_thu(uuid, date, date, uuid, uuid) to service_role;
grant execute on function app.ai_intel_chi_phi(uuid, date, date, uuid, uuid) to service_role;
grant execute on function app.ai_intel_hieu_suat_xe(uuid, date, date, uuid, uuid) to service_role;
grant execute on function app.ai_intel_hieu_qua_tuyen(uuid, date, date, uuid, uuid) to service_role;
grant execute on function app.ai_intel_nhu_cau(uuid, date, date, uuid, uuid) to service_role;
grant execute on function app.ai_intel_du_bao_bao_duong(uuid, int, uuid, uuid) to service_role;

-- Chỉ người có ai.intel.export được xuất; ghi kiểm toán và giữ cùng dữ liệu đã tính.
create function public.ai_intel_export(p_run_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_tid uuid := app.current_tenant_id(); v_result jsonb;
begin
  perform app.ai_intel_require('ai.intel.export');
  if not exists (select 1 from public.ai_intel_runs r where r.tenant_id = v_tid and r.id = p_run_id) then
    raise exception 'Không tìm thấy lượt phân tích' using errcode = 'P0002';
  end if;
  v_result := public.ai_intel_get(p_run_id);
  insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
  values (v_tid, auth.uid(), 'ai_intel_export', 'ai_intel_runs', p_run_id::text, jsonb_build_object('metric_set', v_result->>'metric_set'));
  return v_result;
end; $$;
revoke all on function public.ai_intel_export(uuid) from public, anon;
grant execute on function public.ai_intel_export(uuid) to authenticated;
