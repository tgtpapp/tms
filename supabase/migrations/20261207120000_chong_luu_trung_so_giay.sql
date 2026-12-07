-- Chống lưu trùng giấy tờ theo SỐ GIẤY (cách 1): cùng loại + cùng xe (hoặc cùng nhân viên) + cùng số giấy
-- (so sau khi bỏ dấu cách, dấu gạch, chữ thường/hoa) thì không lưu thêm bản mới, kể cả bản cũ đã chuyển thành giấy cũ.
-- Áp cho mọi loại giấy tờ xe và nhân sự, qua 2 hàm lưu giấy tờ hiện có. Không đổi bảng, không đổi API.
-- Giấy không có số (trống) thì không kiểm trùng, như trước.

create or replace function public.add_vehicle_document(
  p_vehicle_id uuid, p_doc_type text, p_doc_no text, p_issuer text, p_issued_on date,
  p_valid_from date, p_expires_on date, p_data jsonb, p_files text[], p_note text, p_request_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_id uuid;
begin
  if v_tid is null or not app.can_manage_documents('xe') then
    raise exception 'Không có quyền quản lý giấy tờ xe' using errcode = '42501';
  end if;
  if p_request_id is not null then
    select id into v_id from public.documents where tenant_id = v_tid and request_id = p_request_id;
    if found then return v_id; end if;   -- bấm lưu 2 lần: trả lại bản đã lưu
  end if;
  if not exists (select 1 from public.vehicles where id = p_vehicle_id and tenant_id = v_tid) then
    raise exception 'Không tìm thấy xe' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.document_types where code = p_doc_type and owner_kind = 'xe') then
    raise exception 'Loại giấy tờ không hợp lệ' using errcode = '22023';
  end if;
  if coalesce(array_length(p_files, 1), 0) = 0 then
    raise exception 'Hãy tải lên ảnh hoặc tệp PDF của giấy tờ' using errcode = '22023';
  end if;
  if p_data is not null and jsonb_typeof(p_data) <> 'object' then
    raise exception 'Thông tin giấy tờ không hợp lệ' using errcode = '22023';
  end if;
  perform app.check_document_files(v_tid, 'xe', p_vehicle_id, p_files);
  if app.paper_no(p_doc_no, null) is not null and exists (
       select 1 from public.documents x
       where x.tenant_id = v_tid and x.owner_kind = 'xe' and x.vehicle_id = p_vehicle_id and x.doc_type = p_doc_type
         and app.paper_no(x.doc_no, null) = app.paper_no(p_doc_no, null)) then
    raise exception 'Giấy số % đã có trong hồ sơ xe này, không lưu trùng', trim(p_doc_no) using errcode = '23505';
  end if;

  update public.documents set is_current = false
  where tenant_id = v_tid and vehicle_id = p_vehicle_id and doc_type = p_doc_type and is_current;

  insert into public.documents (tenant_id, owner_kind, vehicle_id, doc_type, doc_no, issuer, issued_on, valid_from,
                                expires_on, data, files, note, request_id, created_by)
  values (v_tid, 'xe', p_vehicle_id, p_doc_type, nullif(trim(p_doc_no), ''), nullif(trim(p_issuer), ''), p_issued_on,
          p_valid_from, p_expires_on, coalesce(p_data, '{}'), p_files, nullif(trim(p_note), ''), p_request_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.add_staff_document(
  p_staff_id uuid, p_doc_type text, p_doc_no text, p_issuer text, p_issued_on date,
  p_valid_from date, p_expires_on date, p_data jsonb, p_files text[], p_note text, p_request_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_id uuid;
begin
  if v_tid is null or not app.can_manage_documents('nhan_su') then
    raise exception 'Không có quyền quản lý giấy tờ nhân viên' using errcode = '42501';
  end if;
  if p_request_id is not null then
    select id into v_id from public.documents where tenant_id = v_tid and request_id = p_request_id;
    if found then return v_id; end if;
  end if;
  if not exists (select 1 from public.staff_members where id = p_staff_id and tenant_id = v_tid) then
    raise exception 'Không tìm thấy nhân viên' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.document_types where code = p_doc_type and owner_kind = 'nhan_su') then
    raise exception 'Loại giấy tờ không hợp lệ' using errcode = '22023';
  end if;
  if coalesce(array_length(p_files, 1), 0) = 0 then
    raise exception 'Hãy tải lên ảnh hoặc tệp PDF của giấy tờ' using errcode = '22023';
  end if;
  if p_data is not null and jsonb_typeof(p_data) <> 'object' then
    raise exception 'Thông tin giấy tờ không hợp lệ' using errcode = '22023';
  end if;
  if p_doc_type = 'cccd' and nullif(trim(p_doc_no), '') is not null and trim(p_doc_no) !~ '^[0-9]{12}$' then
    raise exception 'Số CCCD phải gồm 12 chữ số' using errcode = '22023';
  end if;
  perform app.check_document_files(v_tid, 'nhan_su', p_staff_id, p_files);
  if app.paper_no(p_doc_no, null) is not null and exists (
       select 1 from public.documents x
       where x.tenant_id = v_tid and x.owner_kind = 'nhan_su' and x.staff_id = p_staff_id and x.doc_type = p_doc_type
         and app.paper_no(x.doc_no, null) = app.paper_no(p_doc_no, null)) then
    raise exception 'Giấy số % đã có trong hồ sơ nhân viên này, không lưu trùng', trim(p_doc_no) using errcode = '23505';
  end if;

  update public.documents set is_current = false
  where tenant_id = v_tid and staff_id = p_staff_id and doc_type = p_doc_type and is_current;

  insert into public.documents (tenant_id, owner_kind, staff_id, doc_type, doc_no, issuer, issued_on, valid_from,
                                expires_on, data, files, note, request_id, created_by)
  values (v_tid, 'nhan_su', p_staff_id, p_doc_type, nullif(trim(p_doc_no), ''), nullif(trim(p_issuer), ''), p_issued_on,
          p_valid_from, p_expires_on, coalesce(p_data, '{}'), p_files, nullif(trim(p_note), ''), p_request_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
