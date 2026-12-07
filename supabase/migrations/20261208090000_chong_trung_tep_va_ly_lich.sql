-- Chống lưu trùng, phần còn lại:
--  1) TỆP: mỗi tệp tải lên có mã SHA-256 (tính trên máy, trên đúng nội dung sẽ lưu). Tệp đã dùng cho giấy khác
--     trong cùng nhà xe thì không lưu thêm (vd: PDF bảo hiểm của xe này bị tải nhầm sang xe khác). Chỉ kiểm các tệp
--     có mã (tệp lưu trước đây không có mã nên không bị kiểm).
--  2) SỐ GIẤY khi SỬA giấy (update_document): không đổi thành số đã có của cùng loại, cùng xe/nhân viên.
--  3) LÝ LỊCH nhân viên (save_staff_record): cùng nhân viên + cùng loại dòng + cùng số giấy thì không lưu thêm; tệp như mục 1.
-- Thêm tham số p_file_hashes (mặc định null: không kiểm tệp, giữ tương thích cho chỗ gọi cũ).

alter table public.documents add column if not exists file_hashes text[] not null default '{}';
alter table public.staff_records add column if not exists file_hashes text[] not null default '{}';
create index if not exists documents_file_hash_idx on public.documents using gin (file_hashes);
create index if not exists staff_records_file_hash_idx on public.staff_records using gin (file_hashes);

create function app.hash_taken(p_tid uuid, p_hashes text[])
returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.documents d where d.tenant_id = p_tid and d.file_hashes && p_hashes)
      or exists (select 1 from public.staff_records r where r.tenant_id = p_tid and r.file_hashes && p_hashes)
$$;
revoke execute on function app.hash_taken(uuid, text[]) from public, anon, authenticated;

-- ---------------------------------------------------------------- Giấy xe
drop function public.add_vehicle_document(uuid, text, text, text, date, date, date, jsonb, text[], text, uuid);
create function public.add_vehicle_document(
  p_vehicle_id uuid, p_doc_type text, p_doc_no text, p_issuer text, p_issued_on date,
  p_valid_from date, p_expires_on date, p_data jsonb, p_files text[], p_note text, p_request_id uuid,
  p_file_hashes text[] default null)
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
  if p_file_hashes is not null and app.hash_taken(v_tid, p_file_hashes) then
    raise exception 'Tệp này đã được lưu cho một giấy khác, không lưu trùng' using errcode = '23505';
  end if;
  if app.paper_no(p_doc_no, null) is not null and exists (
       select 1 from public.documents x
       where x.tenant_id = v_tid and x.owner_kind = 'xe' and x.vehicle_id = p_vehicle_id and x.doc_type = p_doc_type
         and app.paper_no(x.doc_no, null) = app.paper_no(p_doc_no, null)) then
    raise exception 'Giấy số % đã có trong hồ sơ xe này, không lưu trùng', trim(p_doc_no) using errcode = '23505';
  end if;

  update public.documents set is_current = false
  where tenant_id = v_tid and vehicle_id = p_vehicle_id and doc_type = p_doc_type and is_current;

  insert into public.documents (tenant_id, owner_kind, vehicle_id, doc_type, doc_no, issuer, issued_on, valid_from,
                                expires_on, data, files, note, request_id, created_by, file_hashes)
  values (v_tid, 'xe', p_vehicle_id, p_doc_type, nullif(trim(p_doc_no), ''), nullif(trim(p_issuer), ''), p_issued_on,
          p_valid_from, p_expires_on, coalesce(p_data, '{}'), p_files, nullif(trim(p_note), ''), p_request_id, auth.uid(),
          coalesce(p_file_hashes, '{}'))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.add_vehicle_document(uuid, text, text, text, date, date, date, jsonb, text[], text, uuid, text[]) from public, anon;
grant execute on function public.add_vehicle_document(uuid, text, text, text, date, date, date, jsonb, text[], text, uuid, text[]) to authenticated;

-- ---------------------------------------------------------------- Giấy nhân viên
drop function public.add_staff_document(uuid, text, text, text, date, date, date, jsonb, text[], text, uuid);
create function public.add_staff_document(
  p_staff_id uuid, p_doc_type text, p_doc_no text, p_issuer text, p_issued_on date,
  p_valid_from date, p_expires_on date, p_data jsonb, p_files text[], p_note text, p_request_id uuid,
  p_file_hashes text[] default null)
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
  if p_file_hashes is not null and app.hash_taken(v_tid, p_file_hashes) then
    raise exception 'Tệp này đã được lưu cho một giấy khác, không lưu trùng' using errcode = '23505';
  end if;
  if app.paper_no(p_doc_no, null) is not null and exists (
       select 1 from public.documents x
       where x.tenant_id = v_tid and x.owner_kind = 'nhan_su' and x.staff_id = p_staff_id and x.doc_type = p_doc_type
         and app.paper_no(x.doc_no, null) = app.paper_no(p_doc_no, null)) then
    raise exception 'Giấy số % đã có trong hồ sơ nhân viên này, không lưu trùng', trim(p_doc_no) using errcode = '23505';
  end if;

  update public.documents set is_current = false
  where tenant_id = v_tid and staff_id = p_staff_id and doc_type = p_doc_type and is_current;

  insert into public.documents (tenant_id, owner_kind, staff_id, doc_type, doc_no, issuer, issued_on, valid_from,
                                expires_on, data, files, note, request_id, created_by, file_hashes)
  values (v_tid, 'nhan_su', p_staff_id, p_doc_type, nullif(trim(p_doc_no), ''), nullif(trim(p_issuer), ''), p_issued_on,
          p_valid_from, p_expires_on, coalesce(p_data, '{}'), p_files, nullif(trim(p_note), ''), p_request_id, auth.uid(),
          coalesce(p_file_hashes, '{}'))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.add_staff_document(uuid, text, text, text, date, date, date, jsonb, text[], text, uuid, text[]) from public, anon;
grant execute on function public.add_staff_document(uuid, text, text, text, date, date, date, jsonb, text[], text, uuid, text[]) to authenticated;

-- ---------------------------------------------------------------- Sửa số giấy (không đổi tệp)
create or replace function public.update_document(p_id uuid, p_doc_no text, p_issuer text, p_issued_on date,
                                       p_valid_from date, p_expires_on date, p_data jsonb, p_note text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_doc public.documents;
begin
  select * into v_doc from public.documents where id = p_id and tenant_id = v_tid;
  if not found or not (app.can_read_documents(v_doc.owner_kind)
                       or (v_doc.owner_kind = 'nhan_su' and app.is_my_staff(v_doc.staff_id::text))) then
    raise exception 'Không tìm thấy giấy tờ' using errcode = 'P0002';
  end if;
  if not app.can_manage_documents(v_doc.owner_kind) then
    raise exception 'Không có quyền sửa giấy tờ' using errcode = '42501';
  end if;
  if p_data is not null and jsonb_typeof(p_data) <> 'object' then
    raise exception 'Thông tin giấy tờ không hợp lệ' using errcode = '22023';
  end if;
  if v_doc.doc_type = 'cccd' and nullif(trim(p_doc_no), '') is not null and trim(p_doc_no) !~ '^[0-9]{12}$' then
    raise exception 'Số CCCD phải gồm 12 chữ số' using errcode = '22023';
  end if;
  if app.paper_no(p_doc_no, null) is not null and exists (
       select 1 from public.documents x
       where x.tenant_id = v_tid and x.id <> p_id and x.owner_kind = v_doc.owner_kind and x.doc_type = v_doc.doc_type
         and x.vehicle_id is not distinct from v_doc.vehicle_id and x.staff_id is not distinct from v_doc.staff_id
         and app.paper_no(x.doc_no, null) = app.paper_no(p_doc_no, null)) then
    raise exception 'Giấy số % đã có trong hồ sơ này, không lưu trùng', trim(p_doc_no) using errcode = '23505';
  end if;
  update public.documents
  set doc_no = nullif(trim(p_doc_no), ''), issuer = nullif(trim(p_issuer), ''), issued_on = p_issued_on,
      valid_from = p_valid_from, expires_on = p_expires_on, data = coalesce(p_data, '{}'), note = nullif(trim(p_note), '')
  where id = p_id and tenant_id = v_tid;
end;
$$;

-- ---------------------------------------------------------------- Lý lịch nhân viên
drop function public.save_staff_record(uuid, uuid, text, date, text, text, text, jsonb, text[], uuid);
create function public.save_staff_record(p_id uuid, p_staff_id uuid, p_kind text, p_occurred_on date, p_doc_no text,
                                         p_title text, p_plate text, p_data jsonb, p_files text[], p_request_id uuid,
                                         p_file_hashes text[] default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_id uuid;
  v_vehicle uuid;
  v_staff uuid;
  v_kind text;
begin
  if v_tid is null or not app.has_permission('staff.edit') then
    raise exception 'Không có quyền quản lý lý lịch lái xe' using errcode = '42501';
  end if;
  if p_data is not null and jsonb_typeof(p_data) <> 'object' then
    raise exception 'Thông tin không hợp lệ' using errcode = '22023';
  end if;
  if p_occurred_on is null then
    raise exception 'Nhập ngày' using errcode = '22023';
  end if;
  if p_occurred_on > app.local_today() then
    raise exception 'Ngày không được sau hôm nay' using errcode = '22023';
  end if;
  if nullif(trim(p_plate), '') is not null then
    select id into v_vehicle from public.vehicles
    where tenant_id = v_tid and plate_key = upper(regexp_replace(p_plate, '[^0-9A-Za-z]', '', 'g'));
  end if;

  if p_id is not null then
    -- Sửa: không đổi người, loại, tệp; số giấy không được trùng dòng khác cùng loại
    select staff_id, kind into v_staff, v_kind from public.staff_records where id = p_id and tenant_id = v_tid;
    if app.paper_no(p_doc_no, null) is not null and exists (
         select 1 from public.staff_records x
         where x.tenant_id = v_tid and x.id <> p_id and x.staff_id = v_staff and x.kind = v_kind
           and app.paper_no(x.doc_no, null) = app.paper_no(p_doc_no, null)) then
      raise exception 'Số giấy % đã có trong lý lịch này, không lưu trùng', trim(p_doc_no) using errcode = '23505';
    end if;
    update public.staff_records
    set occurred_on = p_occurred_on, doc_no = nullif(trim(p_doc_no), ''), title = trim(p_title), vehicle_id = v_vehicle,
        data = coalesce(p_data, '{}') || jsonb_build_object('bien_so', nullif(trim(p_plate), ''))
    where id = p_id and tenant_id = v_tid
    returning id into v_id;
    if v_id is null then
      raise exception 'Không tìm thấy lý lịch' using errcode = 'P0002';
    end if;
    return v_id;
  end if;

  if p_request_id is not null then
    select id into v_id from public.staff_records where tenant_id = v_tid and request_id = p_request_id;
    if found then return v_id; end if;
  end if;
  if not exists (select 1 from public.staff_members where id = p_staff_id and tenant_id = v_tid) then
    raise exception 'Không tìm thấy nhân viên' using errcode = 'P0002';
  end if;
  perform app.check_document_files(v_tid, 'nhan_su', p_staff_id, p_files);
  if p_file_hashes is not null and app.hash_taken(v_tid, p_file_hashes) then
    raise exception 'Tệp này đã được lưu cho một giấy khác, không lưu trùng' using errcode = '23505';
  end if;
  if app.paper_no(p_doc_no, null) is not null and exists (
       select 1 from public.staff_records x
       where x.tenant_id = v_tid and x.staff_id = p_staff_id and x.kind = p_kind
         and app.paper_no(x.doc_no, null) = app.paper_no(p_doc_no, null)) then
    raise exception 'Số giấy % đã có trong lý lịch này, không lưu trùng', trim(p_doc_no) using errcode = '23505';
  end if;

  insert into public.staff_records (tenant_id, staff_id, kind, occurred_on, doc_no, title, vehicle_id, data, files, request_id, created_by, file_hashes)
  values (v_tid, p_staff_id, p_kind, p_occurred_on, nullif(trim(p_doc_no), ''), trim(p_title), v_vehicle,
          coalesce(p_data, '{}') || jsonb_build_object('bien_so', nullif(trim(p_plate), '')),
          coalesce(p_files, '{}'), p_request_id, auth.uid(), coalesce(p_file_hashes, '{}'))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.save_staff_record(uuid, uuid, text, date, text, text, text, jsonb, text[], uuid, text[]) from public, anon;
grant execute on function public.save_staff_record(uuid, uuid, text, date, text, text, text, jsonb, text[], uuid, text[]) to authenticated;
