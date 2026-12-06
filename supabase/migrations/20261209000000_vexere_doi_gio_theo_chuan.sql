-- =====================================================================
-- Vé xe rẻ (Vexere) là chuẩn khi nhập lịch từ tab Vexere:
--  1) Chuyến đổi giờ trên Vexere được dời sang giờ mới (giữ nguyên thời lượng, giữ vé), kể cả chuyến đã xuất bến.
--     Chỉ cờ nhập lịch (app.importing_schedule) mới được đổi giờ chuyến đã xuất bến; giờ / tuyến / trạng thái ngoài lô nhập vẫn khóa.
--  2) Xe / lái Vexere gán cho chuyến nào mà chuyến khác cùng tuyến (không nằm trong lô nhập) đang giữ chồng giờ
--     thì gỡ ra khỏi chuyến kia (p_scope = các tuyến đã đọc trên Vexere). Không đụng tuyến ngoài Vexere.
-- Hàm cũ import_schedule(jsonb, text) được thay bằng bản có tham số tùy chọn (mặc định null = hành vi cũ).
-- Không đổi bảng. Chuyến đã xuất bến vẫn không hủy, không đổi tổ lái ngoài lô nhập.
-- =====================================================================

-- 1) Khóa xuất bến: trong lô nhập lịch cho đổi giờ (tuyến / trạng thái vẫn khóa)
create or replace function app.trip_lock_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- nhập lịch: cho đổi xe (và loại xe theo xe) và giờ chạy; tuyến / trạng thái vẫn khóa
  if app.importing_schedule() and new.route_id is not distinct from old.route_id
     and new.status is not distinct from old.status then
    return new;
  end if;
  if old.departed_at is not null and old.edit_unlocked_at is null and new.departed_at is not null
     and (new.vehicle_id is distinct from old.vehicle_id or new.vehicle_type_id is distinct from old.vehicle_type_id
          or new.depart_at is distinct from old.depart_at or new.arrive_at is distinct from old.arrive_at
          or new.status is distinct from old.status or new.route_id is distinct from old.route_id) then
    raise exception 'Chuyến đã xuất bến: không sửa xe / giờ / trạng thái. Cần quản trị mở khóa' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- 2) Nhập lịch có đổi giờ và gỡ xe / lái chồng giờ trong tuyến đã đọc
drop function public.import_schedule(jsonb, text);

/** p_rows: [{trip_id, vehicle_id, driver1, depart_at?, arrive_at?}] → [{trip_id, ok, warnings | error}]
    p_scope: id tuyến đã đọc trên Vexere (null = không gỡ xe / lái của chuyến khác) */
create function public.import_schedule(p_rows jsonb, p_src text, p_scope uuid[] default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_ids uuid[];
  v_out jsonb := '[]';
  x record;
  v_old record;
  v_t record;
  v_res jsonb;
begin
  if v_tid is null or not app.can_issue_order() then raise exception 'Không có quyền xếp xe' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'Dữ liệu không hợp lệ' using errcode = '22023'; end if;
  select array_agg((e ->> 'trip_id')::uuid) into v_ids from jsonb_array_elements(p_rows) e;
  if exists (select 1 from unnest(v_ids) i where not exists (select 1 from public.trips t where t.tenant_id = v_tid and t.id = i and t.status = 'mo')) then
    raise exception 'Không tìm thấy chuyến' using errcode = 'P0002';
  end if;
  perform set_config('app.nhap_lich', 'on', true);
  -- giữ lịch cũ để trả lại nếu dòng nào không xếp được
  create temp table if not exists nhap_lich_cu (trip_id uuid, vehicle_id uuid, d1 uuid, d2 uuid, px uuid) on commit drop;
  delete from nhap_lich_cu where true;   -- PostgREST bật safeupdate: DELETE phải có WHERE
  insert into nhap_lich_cu
  select t.id, t.vehicle_id,
         (select staff_id from public.trip_crew c where c.tenant_id = v_tid and c.trip_id = t.id and c.role = 'lai_xe_1'),
         (select staff_id from public.trip_crew c where c.tenant_id = v_tid and c.trip_id = t.id and c.role = 'lai_xe_2'),
         (select staff_id from public.trip_crew c where c.tenant_id = v_tid and c.trip_id = t.id and c.role = 'phu_xe')
  from public.trips t where t.tenant_id = v_tid and t.id = any(v_ids);
  -- làm trống xe + lái xe 1 của cả lô trước (đổi tài giữa các chuyến không bị chồng giờ)
  update public.trips set vehicle_id = null where tenant_id = v_tid and id = any(v_ids) and vehicle_id is not null;
  delete from public.trip_crew where tenant_id = v_tid and trip_id = any(v_ids) and role = 'lai_xe_1';
  for x in select (e ->> 'trip_id')::uuid trip_id, nullif(e ->> 'vehicle_id', '')::uuid vehicle_id, nullif(e ->> 'driver1', '')::uuid driver1,
                   nullif(e ->> 'depart_at', '')::timestamptz depart_at, nullif(e ->> 'arrive_at', '')::timestamptz arrive_at
           from jsonb_array_elements(p_rows) e loop
    select * into v_old from nhap_lich_cu where trip_id = x.trip_id;
    begin
      -- đổi giờ theo Vexere (khối này lỗi thì cả dòng được hoàn lại, kể cả giờ)
      if x.depart_at is not null and x.arrive_at is not null then
        update public.trips set depart_at = x.depart_at, arrive_at = x.arrive_at where tenant_id = v_tid and id = x.trip_id;
        update public.trip_crew set during = tstzrange(x.depart_at, x.arrive_at) where tenant_id = v_tid and trip_id = x.trip_id;
      end if;
      -- gỡ xe / lái đang chồng giờ ở chuyến khác cùng tuyến đã đọc (chuyến không nằm trong lô này)
      if p_scope is not null then
        select * into v_t from public.trips where tenant_id = v_tid and id = x.trip_id;
        if x.vehicle_id is not null then
          update public.trips set vehicle_id = null
          where tenant_id = v_tid and status = 'mo' and vehicle_id = x.vehicle_id and id <> all(v_ids)
            and route_id = any(p_scope)
            and tstzrange(depart_at, arrive_at) && tstzrange(v_t.depart_at, v_t.arrive_at);
        end if;
        if x.driver1 is not null then
          delete from public.trip_crew c using public.trips t
          where c.tenant_id = v_tid and c.role = 'lai_xe_1' and c.staff_id = x.driver1
            and t.tenant_id = c.tenant_id and t.id = c.trip_id
            and t.status = 'mo' and t.id <> all(v_ids) and t.route_id = any(p_scope)
            and tstzrange(t.depart_at, t.arrive_at) && tstzrange(v_t.depart_at, v_t.arrive_at);
        end if;
      end if;
      v_res := public.assign_trip(x.trip_id, x.vehicle_id, x.driver1, case when x.driver1 is null then null else v_old.d2 end, v_old.px, null);
      if not (v_res ->> 'saved')::boolean then
        v_res := public.assign_trip(x.trip_id, x.vehicle_id, x.driver1, case when x.driver1 is null then null else v_old.d2 end, v_old.px,
                                    left(format('Nhập từ %s: %s', coalesce(nullif(trim(p_src), ''), 'lịch dán'),
                                                (select string_agg(w, '; ') from jsonb_array_elements_text(v_res -> 'warnings') w)), 500));
      end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object('trip_id', x.trip_id, 'ok', true, 'warnings', v_res -> 'warnings'));
    exception when others then
      v_out := v_out || jsonb_build_array(jsonb_build_object('trip_id', x.trip_id, 'ok', false,
               'error', case when sqlerrm ~ 'no_overlap|chồng giờ' then 'xe hoặc lái xe trùng giờ với chuyến khác' else sqlerrm end));
      -- trả lại lịch cũ của chuyến này (nếu được)
      begin
        update public.trips set vehicle_id = v_old.vehicle_id where tenant_id = v_tid and id = x.trip_id;
        insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during)
        select v_tid, t.id, 'lai_xe_1', v_old.d1, tstzrange(t.depart_at, t.arrive_at) from public.trips t
        where v_old.d1 is not null and t.tenant_id = v_tid and t.id = x.trip_id;
      exception when others then null;
      end;
    end;
  end loop;
  perform set_config('app.nhap_lich', 'off', true);
  return v_out;
end;
$$;
revoke execute on function public.import_schedule(jsonb, text, uuid[]) from public, anon, authenticated;
grant execute on function public.import_schedule(jsonb, text, uuid[]) to authenticated;
