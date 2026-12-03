-- Tùy chọn "Chèn logo chìm vào văn bản" theo từng hợp đồng (mặc định bật).
-- Thêm cột cho hợp đồng lao động, hợp đồng thuê xe, hợp đồng chuyến; hàm đặt cột sau khi lưu hợp đồng
-- (giữ nguyên các hàm lưu hiện có). Quyền: đúng quyền lập / sửa của từng loại.

alter table public.labor_contracts add column if not exists logo_chim boolean not null default true;
alter table public.vehicle_leases add column if not exists logo_chim boolean not null default true;
alter table public.charters add column if not exists logo_chim boolean not null default true;

create or replace function public.set_logo_chim(p_kind text, p_id uuid, p_on boolean)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tid uuid := app.current_tenant_id();
  v_n int;
begin
  if v_tid is null or p_id is null or p_on is null then
    raise exception 'Thiếu thông tin' using errcode = '22023';
  end if;
  if p_kind = 'hdld' then
    if not (app.has_permission('labor.add') or app.has_permission('labor.edit')) then
      raise exception 'Không có quyền sửa hợp đồng lao động' using errcode = '42501';
    end if;
    update public.labor_contracts set logo_chim = p_on where tenant_id = v_tid and id = p_id;
  elsif p_kind = 'thue_xe' then
    if not app.has_permission('vehicle.edit') then
      raise exception 'Không có quyền sửa hợp đồng thuê xe' using errcode = '42501';
    end if;
    update public.vehicle_leases set logo_chim = p_on where tenant_id = v_tid and id = p_id;
  elsif p_kind = 'chuyen' then
    if not (app.has_permission('charter.add') or app.has_permission('charter.edit')) then
      raise exception 'Không có quyền sửa hợp đồng chuyến' using errcode = '42501';
    end if;
    update public.charters set logo_chim = p_on where tenant_id = v_tid and id = p_id;
  else
    raise exception 'Loại văn bản không hợp lệ' using errcode = '22023';
  end if;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'Không tìm thấy hợp đồng' using errcode = 'P0002';
  end if;
end;
$function$;

revoke execute on function public.set_logo_chim(text, uuid, boolean) from public, anon;
grant execute on function public.set_logo_chim(text, uuid, boolean) to authenticated, service_role;
