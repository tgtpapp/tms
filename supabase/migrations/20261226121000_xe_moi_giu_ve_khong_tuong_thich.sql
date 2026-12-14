-- Đổi xe luôn cập nhật sơ đồ ghế theo xe được gán.
-- Vé hiện hữu được giữ nguyên; giao diện Bán vé sẽ cảnh báo ghế không có trên sơ đồ mới.
create or replace function app.check_trip_type_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type uuid;
begin
  if new.vehicle_id is distinct from old.vehicle_id then
    if new.vehicle_id is null then
      new.vehicle_type_id := null;
    else
      select vehicle_type_id
        into v_type
        from public.vehicles
       where id = new.vehicle_id
         and tenant_id = new.tenant_id;

      if not found then
        raise exception 'Không tìm thấy xe thuộc nhà xe hiện tại'
          using errcode = 'P0002';
      end if;

      -- Không kiểm tra / không sửa seat_inventory ở đây.
      -- Không được chặn điều hành chỉ vì vé cũ dùng số ghế khác sơ đồ xe mới.
      new.vehicle_type_id := v_type;
    end if;
  end if;

  return new;
end;
$$;

-- Giữ nguyên phạm vi thực thi an toàn của trigger function.
revoke execute on function app.check_trip_type_change() from public, anon, authenticated;
