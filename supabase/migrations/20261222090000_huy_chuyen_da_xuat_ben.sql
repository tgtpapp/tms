-- =====================================================================
-- Chuyến tự ghi xuất bến thì vẫn hủy được khi chưa bán vé nào.
-- Lỗi: tới giờ chạy, máy chủ tự ghi xuất bến (departed_auto = true) cho chuyến đủ xe + lái.
-- Từ lúc đó nút "Hủy chuyến" biến mất và hàm cancel_trip từ chối, nên chuyến mở nhầm
-- (ví dụ chuyến 11:00 ngày 09/12 của tuyến Vũng Tàu – Biên Hòa) nằm nguyên trong bảng,
-- quản trị nhà xe cũng không xóa được. Chuyến đông khách đã chạy thì vẫn phải giữ để đối soát.
--
-- Nay: hủy được chuyến đã xuất bến khi ĐỒNG THỜI
--   - chưa bán / giữ ghế nào (không còn vé dat / da_tt / cho_xep), và
--   - chưa có lệnh vận chuyển (chưa in lệnh xuất bến), và
--   - người hủy có quyền xóa chuyến (trip.delete) — trước đây chỉ cần trip.manage.
-- Đã có vé hoặc đã có lệnh thì vẫn báo lỗi rõ ràng, phải xử lý đúng nghiệp vụ.
-- Idempotent: chạy lại an toàn.
-- =====================================================================

create or replace function public.cancel_trip(p_trip_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_trip public.trips;
  v_ve int;
  v_lenh int;
begin
  if v_tid is null or not app.has_permission('trip.delete') then
    raise exception 'Tài khoản chưa có quyền Xóa chuyến (Điều hành → Xóa)' using errcode = '42501';
  end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'Nhập lý do hủy chuyến' using errcode = '22023';
  end if;

  select * into v_trip from public.trips where id = p_trip_id and tenant_id = v_tid;
  if not found then
    raise exception 'Không tìm thấy chuyến' using errcode = 'P0002';
  end if;
  if v_trip.status <> 'mo' then
    raise exception 'Chuyến đã hủy trước đó' using errcode = 'P0002';
  end if;

  -- Chuyến đã xuất bến: chỉ xóa được khi chưa phát sinh vé và chưa in lệnh, để không mất dữ liệu đối soát
  if v_trip.departed_at is not null then
    select count(*) into v_ve from public.seat_inventory
     where tenant_id = v_tid and trip_id = p_trip_id and status in ('dat', 'da_tt', 'cho_xep');
    if v_ve > 0 then
      raise exception 'Chuyến đã xuất bến và có % vé, không hủy được. Hoàn / hủy vé trước rồi thử lại.', v_ve
        using errcode = '42501';
    end if;
    select count(*) into v_lenh from public.transport_orders
     where tenant_id = v_tid and trip_id = p_trip_id;
    if v_lenh > 0 then
      raise exception 'Chuyến đã xuất bến và đã có lệnh vận chuyển, không hủy được. Hủy lệnh trước rồi thử lại.'
        using errcode = '42501';
    end if;
  end if;

  update public.trips set status = 'huy', cancel_reason = trim(p_reason)
   where id = p_trip_id and tenant_id = v_tid and status = 'mo';
  update public.trip_crew set active = false where tenant_id = v_tid and trip_id = p_trip_id;
end;
$$;
revoke execute on function public.cancel_trip(uuid, text) from public, anon, authenticated;
grant execute on function public.cancel_trip(uuid, text) to authenticated, service_role;
