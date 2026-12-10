-- Gộp các quyền theo loại tệp thành một policy cho mỗi thao tác.
-- Giữ nguyên các điều kiện từng policy cũ; file_store_tenant vẫn là restrictive policy
-- bắt buộc tenant_id khớp nhà xe hiện tại cho mọi thao tác.

drop policy if exists f_anh_dai_dien_select on public.file_store;
drop policy if exists f_anh_xe_select on public.file_store;
drop policy if exists f_bao_dau_select on public.file_store;
drop policy if exists f_chu_ky_hdtx_select on public.file_store;
drop policy if exists f_chu_ky_select on public.file_store;
drop policy if exists f_cong_ty_select on public.file_store;
drop policy if exists f_giay_to_select on public.file_store;

create policy file_store_select on public.file_store
for select to authenticated
using (
  tenant_id = app.current_tenant_id()
  and (
    (storage.foldername(name))[2] = 'anh_dai_dien'
    or (storage.foldername(name))[2] = 'anh_xe'
    or (
      (storage.foldername(name))[2] = 'bao_dau'
      and (
        app.is_my_staff((storage.foldername(name))[3])
        or (app.has_permission('fuel.view') and not app.fuel_self_only())
      )
    )
    or (
      (storage.foldername(name))[2] = 'chu_ky'
      and (
        (storage.filename(name) ~ '^hdtx_' and app.has_permission('vehicle.edit'))
        or app.can_read_signature(storage.filename(name))
      )
    )
    or (
      (storage.foldername(name))[2] = 'cong_ty'
      and app.can_read_company_file(substr(name, length((storage.foldername(name))[1]) + 10))
    )
    or (
      app.can_read_documents((storage.foldername(name))[2])
      and (
        (storage.foldername(name))[2] <> 'xe'
        or not app.vehicle_self_only()
        or (
          (storage.foldername(name))[3] ~ '^[0-9a-f-]{36}$'
          and app.is_my_vehicle(((storage.foldername(name))[3])::uuid)
        )
      )
    )
    or (
      (storage.foldername(name))[2] = 'nhan_su'
      and app.is_my_staff((storage.foldername(name))[3])
    )
    or (
      (storage.foldername(name))[2] = 'xe'
      and (storage.foldername(name))[3] ~ '^[0-9a-f-]{36}$'
      and app.is_my_vehicle(((storage.foldername(name))[3])::uuid)
    )
  )
);

drop policy if exists f_anh_dai_dien_insert on public.file_store;
drop policy if exists f_anh_xe_insert on public.file_store;
drop policy if exists f_bao_dau_insert on public.file_store;
drop policy if exists f_chu_ky_insert on public.file_store;
drop policy if exists f_cong_ty_write on public.file_store;
drop policy if exists f_giay_to_insert on public.file_store;

create policy file_store_insert on public.file_store
for insert to authenticated
with check (
  tenant_id = app.current_tenant_id()
  and (
    ((storage.foldername(name))[2] = 'anh_dai_dien' and app.can_write_avatar(storage.filename(name)))
    or ((storage.foldername(name))[2] = 'anh_xe' and app.can_write_vehicle_photo(storage.filename(name)))
    or ((storage.foldername(name))[2] = 'bao_dau' and app.is_my_staff((storage.foldername(name))[3]))
    or ((storage.foldername(name))[2] = 'chu_ky' and app.can_write_signature(storage.filename(name)))
    or ((storage.foldername(name))[2] = 'cong_ty' and app.has_permission('settings.edit'))
    or app.can_manage_documents((storage.foldername(name))[2])
  )
);

drop policy if exists f_anh_dai_dien_update on public.file_store;
drop policy if exists f_anh_xe_update on public.file_store;
drop policy if exists f_bao_dau_update on public.file_store;
drop policy if exists f_chu_ky_update on public.file_store;
drop policy if exists f_cong_ty_update on public.file_store;

create policy file_store_update on public.file_store
for update to authenticated
using (
  tenant_id = app.current_tenant_id()
  and (
    ((storage.foldername(name))[2] = 'anh_dai_dien' and app.can_write_avatar(storage.filename(name)))
    or ((storage.foldername(name))[2] = 'anh_xe' and app.can_write_vehicle_photo(storage.filename(name)))
    or ((storage.foldername(name))[2] = 'bao_dau' and app.is_my_staff((storage.foldername(name))[3]))
    or ((storage.foldername(name))[2] = 'chu_ky' and app.can_write_signature(storage.filename(name)))
    or ((storage.foldername(name))[2] = 'cong_ty' and app.has_permission('settings.edit'))
  )
)
with check (
  tenant_id = app.current_tenant_id()
  and (
    ((storage.foldername(name))[2] = 'anh_dai_dien' and app.can_write_avatar(storage.filename(name)))
    or ((storage.foldername(name))[2] = 'anh_xe' and app.can_write_vehicle_photo(storage.filename(name)))
    or ((storage.foldername(name))[2] = 'bao_dau' and app.is_my_staff((storage.foldername(name))[3]))
    or ((storage.foldername(name))[2] = 'chu_ky' and app.can_write_signature(storage.filename(name)))
    or ((storage.foldername(name))[2] = 'cong_ty' and app.has_permission('settings.edit'))
  )
);

drop policy if exists f_anh_dai_dien_delete on public.file_store;
drop policy if exists f_anh_xe_delete on public.file_store;
drop policy if exists f_chu_ky_delete on public.file_store;
drop policy if exists f_cong_ty_delete on public.file_store;

create policy file_store_delete on public.file_store
for delete to authenticated
using (
  tenant_id = app.current_tenant_id()
  and (
    ((storage.foldername(name))[2] = 'anh_dai_dien' and app.can_write_avatar(storage.filename(name)))
    or ((storage.foldername(name))[2] = 'anh_xe' and app.can_write_vehicle_photo(storage.filename(name)))
    or ((storage.foldername(name))[2] = 'chu_ky' and app.can_write_signature(storage.filename(name)))
    or ((storage.foldername(name))[2] = 'cong_ty' and app.has_permission('settings.edit'))
  )
);
