-- =====================================================================
-- Tab Camera kiểu DMSS trong màn Chi nhánh & phòng vé.
-- - Gắn cấu hình camera theo đúng đơn vị đang hiển thị trong màn:
--   * Mục trong public.branches (bao gồm các phòng vé đang lưu tại bảng branches như PVBH/PVHN/PVVT):
--     (branch_id = branches.id, office_id IS NULL).
--   * Mục phòng vé con trong public.ticket_offices: (branch_id = ticket_offices.branch_id, office_id = ticket_offices.id).
-- - Trình duyệt KHÔNG ghi/đọc thẳng bảng. Mọi truy cập qua RPC có kiểm tra:
--   đúng nhà xe phiên đăng nhập (tenant_id = app.current_tenant_id()),
--   quyền xem (office.view) / quyền sửa cấu hình (office.edit) trong đúng phạm vi phòng vé / chi nhánh.
-- - Mật khẩu camera chỉ lưu trong Supabase Vault (vault.secrets). Bảng chỉ giữ UUID tham chiếu
--   và KHÔNG có cột mật khẩu plain-text. RPC không bao giờ trả mật khẩu hay Vault secret ra trình duyệt.
-- - URL luồng dành cho trình duyệt chỉ nhận http(s):// và bắt buộc không chứa userinfo (user:pass@...).
-- =====================================================================

-- PostgreSQL không có URL parser dựng sẵn; kiểm tra authority/host/port chặt để RPC và CHECK
-- không nhận userinfo, ký tự hostname mơ hồ, DNS label lỗi, IPv4 không chuẩn, port sai hoặc IPv6 literal lỗi.
-- Hostname DNS chỉ nhận ASCII letters/digits/hyphen và dấu chấm. Từ chối A-label punycode ở cả DB/UI
-- vì PostgreSQL không có IDNA/WHATWG decoder tương thích; dùng hostname DNS ASCII thông thường cho gateway.
create or replace function app.camera_http_url_valid(p_url text)
returns boolean
language plpgsql immutable strict set search_path = ''
as $$
declare
  v_authority  text;
  v_host       text;
  v_dns_host   text;
  v_last_label text;
  v_suffix     text;
  v_port_text  text;
  v_port_value text;
  v_close      integer;
  v_has_port   boolean := false;
begin
  if char_length(p_url) > 2000
     or p_url !~* '^https?://[^/?#@]+([/?#].*)?$'
     -- Match JavaScript's URL-form whitespace consistently across database locales.
     or p_url ~ U&'[\0009-\000D\0085\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]'
     or p_url ~ '://[^/?#]*@'
     or position(chr(92) in p_url) > 0 then
    return false;
  end if;

  v_authority := (regexp_match(p_url, '^https?://([^/?#]+)', 'i'))[1];
  if v_authority is null then return false; end if;

  if left(v_authority, 1) = '[' then
    v_close := position(']' in v_authority);
    if v_close < 3 then return false; end if;
    v_host := substr(v_authority, 2, v_close - 2);
    v_suffix := substr(v_authority, v_close + 1);
    if position('[' in v_host) > 0 or position('[' in v_suffix) > 0 or position(']' in v_suffix) > 0
       or position('%' in v_host) > 0 then
      return false;
    end if;
    if v_suffix <> '' then
      if left(v_suffix, 1) <> ':' then return false; end if;
      v_has_port := true;
      v_port_text := substr(v_suffix, 2);
      if v_port_text = '' then return false; end if;
    end if;
    begin
      if family(v_host::inet) <> 6 then return false; end if;
    exception when others then
      return false;
    end;
  else
    if position('[' in v_authority) > 0 or position(']' in v_authority) > 0 then return false; end if;
    if length(v_authority) - length(replace(v_authority, ':', '')) > 1 then return false; end if;
    if position(':' in v_authority) > 0 then
      v_host := split_part(v_authority, ':', 1);
      v_port_text := split_part(v_authority, ':', 2);
      v_has_port := true;
      if v_port_text = '' then return false; end if;
    else
      v_host := v_authority;
    end if;
    if v_host = '' or position('%' in v_host) > 0 then return false; end if;

    if v_host ~ '^[0-9.]+$' then
      -- WHATWG parsers interpret numeric-looking hosts as IPv4 (including legacy shorthand).
      -- Accept only canonical four-octet decimal notation, with no leading zeroes or out-of-range octets.
      if v_host !~ '^(0|[1-9][0-9]{0,2})([.](0|[1-9][0-9]{0,2})){3}$' then return false; end if;
      if split_part(v_host, '.', 1)::integer > 255
         or split_part(v_host, '.', 2)::integer > 255
         or split_part(v_host, '.', 3)::integer > 255
         or split_part(v_host, '.', 4)::integer > 255 then
        return false;
      end if;
    else
      v_dns_host := lower(v_host);
      if right(v_dns_host, 1) = '.' then v_dns_host := left(v_dns_host, char_length(v_dns_host) - 1); end if;
      if char_length(v_dns_host) > 253
         or v_dns_host !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$' then
        return false;
      end if;
      -- Without a database IDNA decoder, fail closed for A-labels instead of accepting invalid
      -- xn-- values that browsers may reject; require an ordinary non-IDN ASCII hostname.
      if v_dns_host ~ '(^|[.])xn--' then return false; end if;
      v_last_label := split_part(v_dns_host, '.', array_length(string_to_array(v_dns_host, '.'), 1));
      -- A numeric/hex final label is parsed as an IPv4 address by browser URL parsers, not DNS.
      if v_last_label ~ '^[0-9]+$' or v_last_label ~* '^0x[0-9a-f]*$' then return false; end if;
    end if;
  end if;

  if v_has_port then
    if v_port_text !~ '^[0-9]+$' then return false; end if;
    v_port_value := ltrim(v_port_text, '0');
    if v_port_value = '' then v_port_value := '0'; end if;
    if char_length(v_port_value) > 5 then return false; end if;
    if v_port_value::integer > 65535 then return false; end if;
  end if;
  return true;
end;
$$;

revoke all on function app.camera_http_url_valid(text) from public, anon, authenticated;
grant execute on function app.camera_http_url_valid(text) to service_role;

create table public.place_cameras (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete cascade,
  branch_id          uuid not null,
  office_id          uuid,
  name               text not null check (char_length(btrim(name)) between 1 and 120),
  channel_no         integer not null check (channel_no between 1 and 9999),
  protocol           text not null check (protocol in ('hls', 'webrtc', 'mjpeg', 'rtsp_proxy')),
  proxy_mode         text not null default 'hls' check (proxy_mode in ('hls', 'webrtc', 'mjpeg')),
  stream_url         text not null default '' check (
                       stream_url = '' or app.camera_http_url_valid(stream_url)
                     ),
  source_ref         text not null default '' check (
                       char_length(source_ref) <= 500 and source_ref !~ '://[^/?#]*@'
                     ),
  serial_no          text not null default '' check (char_length(serial_no) <= 120),
  username           text not null default '' check (char_length(username) <= 120),
  note               text not null default '' check (char_length(note) <= 1000),
  password_secret_id uuid references vault.secrets (id) on delete restrict,
  is_active          boolean not null default true,
  sort_order         integer not null default 0 check (sort_order between 0 and 1000000),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint place_cameras_branch_fk foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete cascade,
  constraint place_cameras_office_fk foreign key (tenant_id, office_id)
    references public.ticket_offices (tenant_id, id) on delete cascade
);

comment on table public.place_cameras is 'Cấu hình camera theo phòng vé / đơn vị; mật khẩu lưu Vault (password_secret_id), không lưu plain-text.';
comment on column public.place_cameras.stream_url is 'URL luồng trình duyệt mở (HLS m3u8, WHEP hoặc MJPEG http/https); không chứa tài khoản/mật khẩu.';
comment on column public.place_cameras.source_ref is 'Địa chỉ RTSP nguồn (không userinfo) chỉ để tham khảo cấu hình MediaMTX/Go2RTC; trình duyệt không phát trực tiếp.';
comment on column public.place_cameras.password_secret_id is 'Chỉ tham chiếu vault.secrets.id; mật khẩu plain-text không trả về trình duyệt.';

create unique index place_cameras_branch_channel_uidx
  on public.place_cameras (tenant_id, branch_id, channel_no)
  where office_id is null;
create unique index place_cameras_office_channel_uidx
  on public.place_cameras (tenant_id, branch_id, office_id, channel_no)
  where office_id is not null;
create index place_cameras_place_idx on public.place_cameras (tenant_id, branch_id, office_id, sort_order);

alter table public.place_cameras enable row level security;

create policy place_cameras_select on public.place_cameras
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('office.view', branch_id, office_id));

revoke all on public.place_cameras from public, anon, authenticated;
grant select, insert, update, delete on public.place_cameras to service_role;

-- Trigger kiểm tra office_id (nếu có) thuộc đúng branch_id và cùng tenant.
create function app.place_cameras_validate_place()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.office_id is not null and not exists (
    select 1 from public.ticket_offices o
    where o.tenant_id = new.tenant_id and o.id = new.office_id and o.branch_id = new.branch_id
  ) then
    raise exception 'Phòng vé không thuộc chi nhánh / nhà xe đã chọn' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function app.place_cameras_validate_place() from public, anon, authenticated;

create trigger place_cameras_validate_place
  before insert or update on public.place_cameras
  for each row execute function app.place_cameras_validate_place();

create trigger place_cameras_touch
  before update on public.place_cameras
  for each row execute function app.touch_updated_at();

-- Dọn mật khẩu trong Vault khi xóa cấu hình camera (kể cả khi cascade từ chi nhánh/phòng vé).
create function app.place_cameras_drop_secret()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.password_secret_id is not null then
    delete from vault.secrets where id = old.password_secret_id;
  end if;
  return old;
end;
$$;

revoke all on function app.place_cameras_drop_secret() from public, anon, authenticated;

create trigger place_cameras_drop_secret
  after delete on public.place_cameras
  for each row execute function app.place_cameras_drop_secret();

-- Trường an toàn cho audit_logs: không chứa mật khẩu/username/Vault id; URL chỉ lưu origin, RTSP nguồn chỉ lưu cờ đã cấu hình.
create function app.place_cameras_audit_json(p_row public.place_cameras)
returns jsonb language sql immutable set search_path = ''
as $$
  select (to_jsonb(p_row) - array['password_secret_id', 'username', 'password', 'stream_url', 'source_ref'])
         || jsonb_build_object(
              -- URL có thể chứa token ở path/query; log tối đa origin, không lưu URL phát nguyên vẹn.
              'stream_url', case when p_row.stream_url = '' then ''
                else regexp_replace(p_row.stream_url, '^(https?://[^/?#]+).*$', E'\\1/[redacted]', 'i') end,
              'source_ref', case when p_row.source_ref = '' then '' else '[configured]' end,
              'has_password', p_row.password_secret_id is not null
            );
$$;

revoke all on function app.place_cameras_audit_json(public.place_cameras) from public, anon, authenticated;

-- Kiểm tra địa điểm tồn tại trong nhà xe hiện tại. Không tìm thấy (kể cả id của nhà xe khác) -> P0002.
create function app.cam_resolve_place(p_branch_id uuid, p_office_id uuid)
returns void language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant_id();
begin
  if v_tenant is null then
    raise exception 'Chưa đăng nhập hoặc phiên không thuộc nhà xe nào' using errcode = '42501';
  end if;
  if not exists (select 1 from public.branches b where b.tenant_id = v_tenant and b.id = p_branch_id) then
    raise exception 'Không tìm thấy chi nhánh hoặc phòng vé' using errcode = 'P0002';
  end if;
  if p_office_id is not null and not exists (
    select 1 from public.ticket_offices o
    where o.tenant_id = v_tenant and o.id = p_office_id and o.branch_id = p_branch_id
  ) then
    raise exception 'Không tìm thấy chi nhánh hoặc phòng vé' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function app.cam_resolve_place(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 1. Liệt kê camera của ĐÚNG phòng vé / đơn vị đang xem (cần office.view đúng phạm vi).
--    Chỉ trả trường phục vụ xem + DMSS; không trả username, source_ref, password_secret_id.
-- ---------------------------------------------------------------------
create function public.cam_list(p_branch_id uuid, p_office_id uuid default null)
returns table (
  id         uuid,
  branch_id  uuid,
  office_id  uuid,
  name       text,
  channel_no integer,
  protocol   text,
  proxy_mode text,
  stream_url text,
  serial_no  text,
  is_active  boolean,
  sort_order integer,
  note       text
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant_id();
begin
  perform app.cam_resolve_place(p_branch_id, p_office_id);
  if not app.has_permission('office.view', p_branch_id, p_office_id) then
    raise exception 'Bạn không có quyền xem camera ở phòng vé này' using errcode = '42501';
  end if;
  return query
    select c.id, c.branch_id, c.office_id, c.name, c.channel_no, c.protocol, c.proxy_mode,
           c.stream_url, c.serial_no, c.is_active, c.sort_order, c.note
    from public.place_cameras c
    where c.tenant_id = v_tenant
      and c.branch_id = p_branch_id
      and c.office_id is not distinct from p_office_id
    order by c.sort_order, c.channel_no, c.created_at;
end;
$$;

-- Danh sách phục vụ cấu hình cho người có office.edit.
-- Nếu thiếu office.view chỉ trả cờ có URL, không trả URL có thể dùng để mở luồng ngoài TMS.
create function public.cam_config_list(p_branch_id uuid, p_office_id uuid default null)
returns table (
  id         uuid,
  branch_id  uuid,
  office_id  uuid,
  name       text,
  channel_no integer,
  protocol   text,
  proxy_mode text,
  stream_url text,
  has_stream_url boolean,
  serial_no  text,
  is_active  boolean,
  sort_order integer,
  note       text
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant_id();
begin
  perform app.cam_resolve_place(p_branch_id, p_office_id);
  if not app.has_permission('office.edit', p_branch_id, p_office_id) then
    raise exception 'Bạn không có quyền cấu hình camera ở phòng vé này' using errcode = '42501';
  end if;
  return query
    select c.id, c.branch_id, c.office_id, c.name, c.channel_no, c.protocol, c.proxy_mode,
           case when app.has_permission('office.view', p_branch_id, p_office_id) then c.stream_url else '' end,
           c.stream_url <> '', c.serial_no, c.is_active, c.sort_order, c.note
    from public.place_cameras c
    where c.tenant_id = v_tenant
      and c.branch_id = p_branch_id
      and c.office_id is not distinct from p_office_id
    order by c.sort_order, c.channel_no, c.created_at;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Lấy thông tin chỉnh sửa của 1 camera cho user có quyền office.edit.
--    Nếu thiếu office.view, không trả stream_url; không bao giờ trả mật khẩu hay password_secret_id, chỉ cờ has_password.
-- ---------------------------------------------------------------------
create function public.cam_get_config(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant_id();
  v_can_view boolean;
  r public.place_cameras;
begin
  if v_tenant is null then
    raise exception 'Chưa đăng nhập hoặc phiên không thuộc nhà xe nào' using errcode = '42501';
  end if;
  select * into r from public.place_cameras c where c.id = p_id and c.tenant_id = v_tenant;
  if r.id is null then
    raise exception 'Không tìm thấy camera' using errcode = 'P0002';
  end if;
  if not app.has_permission('office.edit', r.branch_id, r.office_id) then
    raise exception 'Bạn không có quyền cấu hình camera ở phòng vé này' using errcode = '42501';
  end if;
  v_can_view := app.has_permission('office.view', r.branch_id, r.office_id);
  return jsonb_build_object(
    'id', r.id, 'branch_id', r.branch_id, 'office_id', r.office_id,
    'name', r.name, 'channel_no', r.channel_no, 'protocol', r.protocol, 'proxy_mode', r.proxy_mode,
    'stream_url', case when v_can_view then r.stream_url else '' end,
    'has_stream_url', r.stream_url <> '', 'stream_url_hidden', r.stream_url <> '' and not v_can_view,
    'source_ref', r.source_ref, 'serial_no', r.serial_no,
    'username', r.username, 'note', r.note, 'is_active', r.is_active, 'sort_order', r.sort_order,
    'has_password', (r.password_secret_id is not null), 'updated_at', r.updated_at
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Thêm / sửa camera (office.edit đúng phạm vi). Mật khẩu mới (nếu nhập) -> Vault.
--    p_data (jsonb): name, channel_no, protocol, proxy_mode, stream_url, source_ref,
--                    serial_no, username, note, is_active, sort_order,
--                    password (chỉ gửi khi đặt/đổi), clear_password (true để xóa mật khẩu Vault).
-- ---------------------------------------------------------------------
create function public.cam_save(
  p_branch_id uuid,
  p_office_id uuid default null,
  p_id uuid default null,
  p_data jsonb default '{}'::jsonb
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant      uuid := app.current_tenant_id();
  v_branch      uuid;
  v_office      uuid;
  v_id          uuid := coalesce(p_id, gen_random_uuid());
  v_data        jsonb := coalesce(p_data, '{}'::jsonb);
  r             public.place_cameras;
  v_has_old     boolean := false;
  v_name        text;
  v_ch_text     text;
  v_channel     integer;
  v_protocol    text;
  v_proxy_mode  text;
  v_url         text;
  v_source      text;
  v_serial      text;
  v_user        text;
  v_note        text;
  v_sort_text   text;
  v_sort        integer;
  v_active      boolean;
  v_password    text;
  v_clear_pw    boolean;
  v_secret      uuid;
  v_old_secret  uuid;
  v_old_json    jsonb;
  v_new_json    jsonb;
begin
  if v_tenant is null then
    raise exception 'Chưa đăng nhập hoặc phiên không thuộc nhà xe nào' using errcode = '42501';
  end if;
  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'Dữ liệu cấu hình camera không hợp lệ' using errcode = '22023';
  end if;

  if p_id is not null then
    -- Khóa theo địa điểm gốc của bản ghi trong nhà xe hiện tại để tuần tự hóa thao tác ghi.
    select c.branch_id into v_branch from public.place_cameras c where c.id = p_id and c.tenant_id = v_tenant;
    if v_branch is null then
      raise exception 'Không tìm thấy camera' using errcode = 'P0002';
    end if;
    perform 1 from public.branches b where b.tenant_id = v_tenant and b.id = v_branch for update;
    select * into r from public.place_cameras c where c.id = p_id and c.tenant_id = v_tenant for update;
    if r.id is null then
      raise exception 'Không tìm thấy camera' using errcode = 'P0002';
    end if;
    v_has_old := true;
    v_branch := r.branch_id;
    v_office := r.office_id;
    v_id := r.id;
  else
    v_branch := p_branch_id;
    v_office := p_office_id;
    perform app.cam_resolve_place(v_branch, v_office);
    perform 1 from public.branches b where b.tenant_id = v_tenant and b.id = v_branch for update;
  end if;

  if not app.has_permission('office.edit', v_branch, v_office) then
    raise exception 'Chỉ tài khoản có quyền sửa phòng vé/chi nhánh mới cấu hình được camera' using errcode = '42501';
  end if;

  v_old_secret := case when v_has_old then r.password_secret_id else null end;
  v_old_json := case when v_has_old then app.place_cameras_audit_json(r) else null end;

  v_name := btrim(coalesce(v_data->>'name', r.name, ''));
  v_ch_text := btrim(coalesce(v_data->>'channel_no', r.channel_no::text, ''));
  if v_ch_text !~ '^[0-9]{1,4}$' then
    raise exception 'Số kênh phải là số nguyên từ 1 đến 9999' using errcode = '22023';
  end if;
  v_channel := v_ch_text::integer;
  if v_channel < 1 or v_channel > 9999 then
    raise exception 'Số kênh phải là số nguyên từ 1 đến 9999' using errcode = '22023';
  end if;
  if v_name = '' then v_name := 'Kênh ' || v_channel::text; end if;
  if char_length(v_name) > 120 then
    raise exception 'Tên camera tối đa 120 ký tự' using errcode = '22023';
  end if;

  v_protocol := coalesce(v_data->>'protocol', r.protocol, 'hls');
  if v_protocol not in ('hls', 'webrtc', 'mjpeg', 'rtsp_proxy') then
    raise exception 'Giao thức luồng không hợp lệ (chọn HLS, WebRTC, MJPEG hoặc RTSP-via-proxy)' using errcode = '22023';
  end if;
  v_proxy_mode := coalesce(v_data->>'proxy_mode', r.proxy_mode, 'hls');
  if v_proxy_mode not in ('hls', 'webrtc', 'mjpeg') then
    raise exception 'Kiểu luồng sau proxy không hợp lệ (chọn hls, webrtc hoặc mjpeg)' using errcode = '22023';
  end if;

  v_url := btrim(coalesce(v_data->>'stream_url', r.stream_url, ''));
  -- URL bị che với editor không có office.view: bỏ trống/submit null phải giữ giá trị server,
  -- kể cả client tự dựng payload; chỉ người có quyền xem mới được xóa URL bằng chuỗi rỗng.
  if v_has_old and not app.has_permission('office.view', v_branch, v_office)
     and btrim(coalesce(v_data->>'stream_url', '')) = '' then
    v_url := coalesce(r.stream_url, '');
  end if;
  if char_length(v_url) > 2000 then
    raise exception 'URL luồng quá dài (tối đa 2000 ký tự)' using errcode = '22023';
  end if;
  if v_url <> '' and not app.camera_http_url_valid(v_url) then
    raise exception 'URL luồng phải là http(s):// hợp lệ và không được chứa tài khoản/mật khẩu trong địa chỉ. Đặt mật khẩu ở ô riêng để lưu Vault.' using errcode = '22023';
  end if;
  v_source := btrim(coalesce(v_data->>'source_ref', r.source_ref, ''));
  if v_source ~ '://[^/?#]*@' then
    raise exception 'Địa chỉ RTSP nguồn không được chứa user:pass@. Hãy xóa mật khẩu khỏi URL và nhập vào ô Mật khẩu.' using errcode = '22023';
  end if;
  if char_length(v_source) > 500 then
    raise exception 'Địa chỉ RTSP nguồn quá dài (tối đa 500 ký tự)' using errcode = '22023';
  end if;

  v_serial := btrim(coalesce(v_data->>'serial_no', r.serial_no, ''));
  v_user := btrim(coalesce(v_data->>'username', r.username, ''));
  v_note := btrim(coalesce(v_data->>'note', r.note, ''));
  if char_length(v_serial) > 120 or char_length(v_user) > 120 or char_length(v_note) > 1000 then
    raise exception 'Thông tin camera vượt độ dài cho phép (Serial/tài khoản 120 ký tự, ghi chú 1000 ký tự)' using errcode = '22023';
  end if;

  v_sort_text := btrim(coalesce(v_data->>'sort_order', r.sort_order::text, ''));
  if v_sort_text = '' then v_sort := v_channel; end if;
  if v_sort_text <> '' then
    if v_sort_text !~ '^[0-9]{1,7}$' then
      raise exception 'Thứ tự hiển thị phải là số nguyên không âm' using errcode = '22023';
    end if;
    v_sort := v_sort_text::integer;
  end if;
  if v_sort is null or v_sort < 0 or v_sort > 1000000 then
    raise exception 'Thứ tự hiển thị phải từ 0 đến 1000000' using errcode = '22023';
  end if;

  if v_data ? 'is_active' and coalesce(v_data->>'is_active', '') in ('true', 'false') then
    v_active := (v_data->>'is_active')::boolean;
  else
    v_active := coalesce(r.is_active, true);
  end if;

  if exists (
    select 1 from public.place_cameras c
    where c.tenant_id = v_tenant and c.branch_id = v_branch
      and c.office_id is not distinct from v_office
      and c.channel_no = v_channel and c.id <> v_id
  ) then
    raise exception 'Số kênh % đã được dùng bởi một camera khác của địa điểm này', v_channel using errcode = '23505';
  end if;

  v_password := case when (v_data ? 'password') and jsonb_typeof(v_data->'password') = 'string'
                     then v_data->>'password' else null end;
  v_clear_pw := coalesce(v_data->>'clear_password', '') = 'true';
  v_secret := v_old_secret;

  -- Mật khẩu lưu Vault trước, sau đó cập nhật dòng bảng (cùng transaction; lỗi sẽ rollback cả hai).
  if not v_clear_pw and v_password is not null and btrim(v_password) <> '' then
    if char_length(v_password) > 512 then
      raise exception 'Mật khẩu camera quá dài (tối đa 512 ký tự)' using errcode = '22023';
    end if;
    if v_secret is null then
      v_secret := vault.create_secret(v_password, 'tms-cam-' || v_id::text, 'Mật khẩu camera ' || v_id::text);
    else
      perform vault.update_secret(v_secret, v_password, 'tms-cam-' || v_id::text, 'Mật khẩu camera ' || v_id::text);
    end if;
  end if;
  if v_clear_pw then v_secret := null; end if;

  if v_has_old then
    update public.place_cameras c
       set name = v_name, channel_no = v_channel, protocol = v_protocol, proxy_mode = v_proxy_mode,
           stream_url = v_url, source_ref = v_source, serial_no = v_serial, username = v_user,
           note = v_note, is_active = v_active, sort_order = v_sort,
           password_secret_id = v_secret, updated_at = now()
     where c.id = v_id and c.tenant_id = v_tenant;
  else
    insert into public.place_cameras
      (id, tenant_id, branch_id, office_id, name, channel_no, protocol, proxy_mode, stream_url,
       source_ref, serial_no, username, note, is_active, sort_order, password_secret_id)
    values
      (v_id, v_tenant, v_branch, v_office, v_name, v_channel, v_protocol, v_proxy_mode, v_url,
       v_source, v_serial, v_user, v_note, v_active, v_sort, v_secret);
  end if;

  if v_clear_pw and v_old_secret is not null then
    -- Đã gỡ tham chiếu ở cột password_secret_id nên xóa được secret cũ trong Vault.
    delete from vault.secrets where id = v_old_secret;
  end if;

  select * into r from public.place_cameras c where c.id = v_id and c.tenant_id = v_tenant;
  v_new_json := app.place_cameras_audit_json(r);
  insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
  values (v_tenant, auth.uid(), case when v_has_old then 'update' else 'insert' end, 'place_cameras', v_id::text,
          case when v_has_old then jsonb_build_object('old', v_old_json, 'new', v_new_json)
               else jsonb_build_object('new', v_new_json) end);

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Xóa camera (office.edit đúng phạm vi); trigger xóa luôn mật khẩu Vault tương ứng.
-- ---------------------------------------------------------------------
create function public.cam_delete(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant_id();
  r public.place_cameras;
begin
  if v_tenant is null then
    raise exception 'Chưa đăng nhập hoặc phiên không thuộc nhà xe nào' using errcode = '42501';
  end if;
  select c.branch_id into r.branch_id from public.place_cameras c where c.id = p_id and c.tenant_id = v_tenant;
  if r.branch_id is null then
    raise exception 'Không tìm thấy camera' using errcode = 'P0002';
  end if;
  perform 1 from public.branches b where b.tenant_id = v_tenant and b.id = r.branch_id for update;
  select * into r from public.place_cameras c where c.id = p_id and c.tenant_id = v_tenant for update;
  if r.id is null then
    raise exception 'Không tìm thấy camera' using errcode = 'P0002';
  end if;
  if not app.has_permission('office.edit', r.branch_id, r.office_id) then
    raise exception 'Chỉ tài khoản có quyền sửa phòng vé/chi nhánh mới xóa được cấu hình camera' using errcode = '42501';
  end if;

  insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
  values (v_tenant, auth.uid(), 'delete', 'place_cameras', r.id::text,
          jsonb_build_object('old', app.place_cameras_audit_json(r)));

  delete from public.place_cameras c where c.id = r.id and c.tenant_id = v_tenant;
end;
$$;

revoke all on function public.cam_list(uuid, uuid) from public, anon, authenticated;
revoke all on function public.cam_config_list(uuid, uuid) from public, anon, authenticated;
revoke all on function public.cam_get_config(uuid) from public, anon, authenticated;
revoke all on function public.cam_save(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.cam_delete(uuid) from public, anon, authenticated;

grant execute on function public.cam_list(uuid, uuid) to authenticated;
grant execute on function public.cam_config_list(uuid, uuid) to authenticated;
grant execute on function public.cam_get_config(uuid) to authenticated;
grant execute on function public.cam_save(uuid, uuid, uuid, jsonb) to authenticated;
grant execute on function public.cam_delete(uuid) to authenticated;
