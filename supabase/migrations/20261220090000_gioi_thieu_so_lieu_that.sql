-- =====================================================================
-- Màn "Giới thiệu nhà xe": số liệu giới thiệu lấy hết từ database.
-- - Trước đây màn hình đọc trực tiếp 6 bảng (vehicles / routes / schedules / staff_members / stops / branches) bằng quyền
--   người đang đăng nhập, nên vai trò bị giới hạn "chỉ xe của mình" (lái xe, phụ xe) thấy số liệu sai (0 xe hoặc chỉ xe mình).
--   Nay đọc qua 1 hàm: ai trong nhà xe cũng thấy đúng số liệu giới thiệu của cả nhà xe.
-- - Thêm phần nhà xe tự viết: "Giới thiệu thêm" (cấu hình gioi_thieu.them, người có settings.edit sửa).
-- - Không đổi bảng nào, chỉ thêm hàm đọc.
-- =====================================================================

/** Số liệu giới thiệu nhà xe của người đang đăng nhập (không trả dữ liệu cá nhân) */
create or replace function public.company_overview()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_tz text;
begin
  if v_tid is null then
    raise exception 'Chưa đăng nhập' using errcode = '42501';
  end if;
  v_tz := app.tenant_tz(v_tid);
  return jsonb_build_object(
    'vehicles', jsonb_build_object(
      'total', (select count(*) from public.vehicles v where v.tenant_id = v_tid and v.is_active),
      'types', coalesce((
        select jsonb_agg(jsonb_build_object('name', x.name, 'count', x.n) order by x.n desc, x.name)
        from (
          select coalesce(t.name, 'Chưa xếp loại') as name, count(*) as n
          from public.vehicles v
          left join public.vehicle_types t on t.tenant_id = v.tenant_id and t.id = v.vehicle_type_id
          where v.tenant_id = v_tid and v.is_active
          group by 1) x), '[]'::jsonb)),
    'routes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', x.name, 'km', x.km,
               'di', x.di, 've', x.ve, 'first', x.first_depart, 'last', x.last_depart) order by x.name)
      from (
        select r.name, r.distance_km as km,
               count(s.id) filter (where s.direction = 'di') as di,
               count(s.id) filter (where s.direction = 've') as ve,
               to_char(min(s.depart_time), 'HH24:MI') as first_depart,
               to_char(max(s.depart_time), 'HH24:MI') as last_depart
        from public.routes r
        left join public.schedules s on s.tenant_id = r.tenant_id and s.route_id = r.id and s.is_active
          and s.valid_from <= (now() at time zone v_tz)::date
          and (s.valid_to is null or s.valid_to >= (now() at time zone v_tz)::date)
        where r.tenant_id = v_tid and r.is_active
        group by r.id, r.name, r.distance_km) x), '[]'::jsonb)),
    'staff', jsonb_build_object(
      'lanes', (select count(*) from public.staff_members m where m.tenant_id = v_tid and m.is_active and m.position = 'lai_xe'),
      'crew',  (select count(*) from public.staff_members m where m.tenant_id = v_tid and m.is_active and m.position = 'phu_xe'),
      'office',(select count(*) from public.staff_members m where m.tenant_id = v_tid and m.is_active and m.position = 'nhan_vien')),
    'stops', (select count(*) from public.stops p where p.tenant_id = v_tid and p.is_active),
    -- Phòng vé: lấy bảng phòng vé, nhà xe chưa khai bảng này thì lấy chi nhánh có tên "Phòng vé …"
    'offices', coalesce((
      select jsonb_agg(x.name order by x.name) from (
        select o.name, 0 as uu_tien from public.ticket_offices o where o.tenant_id = v_tid and o.is_active
        union all
        select b.name, 1 from public.branches b
        where b.tenant_id = v_tid and b.is_active and b.name ~* '^phòng vé\s'
          and not exists (select 1 from public.ticket_offices o2 where o2.tenant_id = v_tid and o2.is_active)) x), '[]'::jsonb),
    'extra', coalesce((select s.value #>> '{}' from public.tenant_settings s
                       where s.tenant_id = v_tid and s.key = 'gioi_thieu.them'), ''),
    'can_edit', app.has_permission('settings.edit')
  );
end;
$$;
revoke execute on function public.company_overview() from public, anon;
grant execute on function public.company_overview() to authenticated, service_role;
