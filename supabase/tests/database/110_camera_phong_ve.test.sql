-- Kiểm thử tab Camera theo phòng vé / chi nhánh:
-- - Phân quyền xem (office.view) theo đúng phạm vi phòng vé / chi nhánh được cấp.
-- - Chỉ tài khoản có office.edit (Admin/Quản lý theo hệ quyền hiện hữu) mới thêm/sửa/xóa cấu hình.
-- - Cách ly nhà xe (tenant A không thấy/sửa/xóa được của tenant B, trả "không tìm thấy" P0002).
-- - Mật khẩu chỉ nằm trong Vault; không lưu plain-text ở bảng/nhật ký, không trả về client;
--   trình duyệt không đọc/ghi trực tiếp bảng camera hay vault.secrets / vault.decrypted_secrets.
-- - Không nhận URL chứa userinfo (user:pass@...) hay URL rtsp:// làm URL phát trên trình duyệt.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000ca1', 'cam-root-a@cam.test.local'),
  ('00000000-0000-0000-0000-000000000ca2', 'cam-owner-a@cam.test.local'),
  ('00000000-0000-0000-0000-000000000ca3', 'cam-seller-pv1@cam.test.local'),
  ('00000000-0000-0000-0000-000000000ca4', 'cam-mgr-pv1@cam.test.local'),
  ('00000000-0000-0000-0000-000000000ca5', 'cam-staff-of1@cam.test.local'),
  ('00000000-0000-0000-0000-000000000ca6', 'cam-driver-a@cam.test.local'),
  ('00000000-0000-0000-0000-000000000ca7', 'cam-denied-a@cam.test.local'),
  ('00000000-0000-0000-0000-000000000cb1', 'cam-owner-b@cam.test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000ca1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo quyền khởi tạo hệ thống');
select lives_ok($$ select public.create_tenant('cam-nha-xe-a', 'Nhà xe kiểm thử camera A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('cam-nha-xe-b', 'Nhà xe kiểm thử camera B') $$, 'Tạo nhà xe B');
reset role;
set local request.jwt.claims = '';

select public.svc_register_app_user('00000000-0000-0000-0000-000000000ca2', (select id from public.tenants where code = 'cam-nha-xe-a'), '0909000002', 'Chủ xe A', 'owner');
select public.svc_register_app_user('00000000-0000-0000-0000-000000000ca3', (select id from public.tenants where code = 'cam-nha-xe-a'), '0909000003', 'Nhân viên bán vé PV1', 'seller');
select public.svc_register_app_user('00000000-0000-0000-0000-000000000ca4', (select id from public.tenants where code = 'cam-nha-xe-a'), '0909000004', 'Quản lý phòng vé PV1', 'branch_manager');
select public.svc_register_app_user('00000000-0000-0000-0000-000000000ca5', (select id from public.tenants where code = 'cam-nha-xe-a'), '0909000005', 'Nhân viên phòng vé con OF1', 'staff');
select public.svc_register_app_user('00000000-0000-0000-0000-000000000ca6', (select id from public.tenants where code = 'cam-nha-xe-a'), '0909000006', 'Lái xe A', 'driver');
select public.svc_register_app_user('00000000-0000-0000-0000-000000000ca7', (select id from public.tenants where code = 'cam-nha-xe-a'), '0909000007', 'Tài khoản bị chặn quyền xem riêng', 'seller');
select public.svc_register_app_user('00000000-0000-0000-0000-000000000cb1', (select id from public.tenants where code = 'cam-nha-xe-b'), '0909000091', 'Chủ xe B', 'owner');

insert into public.branches (tenant_id, code, name)
select id, v.code, v.name from public.tenants t, (values
  ('camt-pv1', 'Phòng vé kiểm thử PV1'),
  ('camt-pv2', 'Phòng vé kiểm thử PV2'),
  ('camt-cn1', 'Chi nhánh gốc CN1')
) v(code, name) where t.code = 'cam-nha-xe-a';
insert into public.branches (tenant_id, code, name)
select id, 'camt-pvb', 'Phòng vé của nhà xe B' from public.tenants where code = 'cam-nha-xe-b';

insert into public.ticket_offices (tenant_id, branch_id, code, name)
select t.id, b.id, v.code, v.name
from public.tenants t
join public.branches b on b.tenant_id = t.id and b.code = 'camt-cn1'
cross join (values ('camt-of1', 'Phòng vé con OF1'), ('camt-of2', 'Phòng vé con OF2')) v(code, name)
where t.code = 'cam-nha-xe-a';

update public.user_roles ur
   set scope_type = 'branch',
       scope_id = (select b.id from public.branches b join public.tenants t on t.id = b.tenant_id
                   where b.code = 'camt-pv1' and t.code = 'cam-nha-xe-a')
 where ur.user_id in ('00000000-0000-0000-0000-000000000ca3', '00000000-0000-0000-0000-000000000ca4')
   and ur.scope_type = 'tenant';

update public.user_roles ur
   set scope_type = 'ticket_office',
       scope_id = (select o.id from public.ticket_offices o join public.tenants t on t.id = o.tenant_id
                   where o.code = 'camt-of1' and t.code = 'cam-nha-xe-a')
 where ur.user_id = '00000000-0000-0000-0000-000000000ca5'
   and ur.scope_type = 'tenant';

select set_config('ct.tA', (select id::text from public.tenants where code = 'cam-nha-xe-a'), false);
select set_config('ct.pv1', (select id::text from public.branches where code = 'camt-pv1'), false);
select set_config('ct.pv2', (select id::text from public.branches where code = 'camt-pv2'), false);
select set_config('ct.cn1', (select id::text from public.branches where code = 'camt-cn1'), false);
select set_config('ct.of1', (select id::text from public.ticket_offices where code = 'camt-of1'), false);
select set_config('ct.of2', (select id::text from public.ticket_offices where code = 'camt-of2'), false);
select set_config('ct.bv', (select id::text from public.branches where code = 'camt-pvb'), false);

select ok(exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relname = 'place_cameras' and c.relrowsecurity), 'Bảng place_cameras bật RLS');
select ok(not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'place_cameras'
                        and column_name in ('password', 'password_text', 'secret_plain')), 'Bảng camera không có cột mật khẩu plain-text');
select ok(not has_table_privilege('authenticated', 'public.place_cameras', 'SELECT')
          and not has_table_privilege('authenticated', 'public.place_cameras', 'INSERT')
          and not has_table_privilege('authenticated', 'public.place_cameras', 'UPDATE')
          and not has_table_privilege('authenticated', 'public.place_cameras', 'DELETE'),
          'Trình duyệt (authenticated) không đọc/ghi trực tiếp bảng camera');
select ok(not has_table_privilege('anon', 'public.place_cameras', 'SELECT'), 'Khách (anon) không đọc được bảng camera');
select ok(has_function_privilege('authenticated', 'public.cam_config_list(uuid,uuid)', 'EXECUTE')
          and not has_function_privilege('anon', 'public.cam_config_list(uuid,uuid)', 'EXECUTE'),
          'RPC danh sách cấu hình chỉ được gọi bởi authenticated');
select ok(not has_function_privilege('authenticated', 'app.camera_http_url_valid(text)', 'EXECUTE')
          and not has_function_privilege('anon', 'app.camera_http_url_valid(text)', 'EXECUTE')
          and has_function_privilege('service_role', 'app.camera_http_url_valid(text)', 'EXECUTE'),
          'Hàm kiểm URL nội bộ không mở cho authenticated/anon và có quyền cho service_role');
select ok(has_table_privilege('service_role', 'public.place_cameras', 'SELECT')
          and has_table_privilege('service_role', 'public.place_cameras', 'INSERT')
          and has_table_privilege('service_role', 'public.place_cameras', 'UPDATE')
          and has_table_privilege('service_role', 'public.place_cameras', 'DELETE'),
          'service_role được cấp quyền tường minh đầy đủ');
select ok(not has_table_privilege('authenticated', 'vault.secrets', 'SELECT')
          and not has_table_privilege('authenticated', 'vault.decrypted_secrets', 'SELECT'),
          'Trình duyệt không đọc trực tiếp vault.secrets / vault.decrypted_secrets');

select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai URL 1', 90, 'hls', 'https://u:pass@example.invalid/a.m3u8') $$,
  '23514', null, 'Bảng chặn stream_url nhúng user:pass@');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'URL NBSP', 114, 'hls', 'https://media.example.invalid/a' || chr(160) || 'b') $$,
  '23514', null, 'Bảng chặn khoảng trắng Unicode NBSP trong URL');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'URL NEL', 115, 'hls', 'https://media.example.invalid/a' || chr(133) || 'b') $$,
  '23514', null, 'Bảng chặn khoảng trắng Unicode NEL trong URL');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'URL FEFF', 116, 'hls', 'https://media.example.invalid/a' || chr(65279) || 'b') $$,
  '23514', null, 'Bảng chặn dấu BOM/FEFF trong URL');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai URL 2', 91, 'rtsp_proxy', 'rtsp://192.0.2.10:554/stream1') $$,
  '23514', null, 'Bảng chặn URL rtsp:// trực tiếp làm luồng phát trình duyệt');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'URL quá dài', 113, 'hls', 'https://media.example.invalid/' || repeat('a', 2000)) $$,
  '23514', null, 'Bảng chặn stream_url vượt giới hạn 2000 ký tự');
select lives_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'URL Unicode 2000 ký tự', 117, 'hls',
          'https://media.example.invalid/' || repeat('😀', 2000 - char_length('https://media.example.invalid/'))) $$,
  'Bảng chấp nhận đúng giới hạn 2000 code point Unicode');
delete from public.place_cameras where tenant_id = current_setting('ct.tA')::uuid and branch_id = current_setting('ct.pv1')::uuid and channel_no = 117;
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, source_ref)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai URL 3', 92, 'rtsp_proxy', 'rtsp://user:CamPass123@192.0.2.10:554/ch1') $$,
  '23514', null, 'Bảng chặn source_ref RTSP chứa mật khẩu');
select lives_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'URL path query fragment', 94, 'hls', 'https://media.example.invalid/base/ch1.m3u8?token=test#player') $$,
  'Bảng chấp nhận URL HTTP(S) có path, query và fragment');
delete from public.place_cameras where tenant_id = current_setting('ct.tA')::uuid and branch_id = current_setting('ct.pv1')::uuid and channel_no = 94;
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai URL 4', 93, 'hls', 'https:///missing-host') $$,
  '23514', null, 'Bảng chặn URL HTTP(S) không có hostname');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai URL 5', 95, 'hls', 'https://media.example.invalid' || chr(92) || 'live') $$,
  '23514', null, 'Bảng chặn backslash trong URL HTTP(S)');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai URL 6', 96, 'hls', 'https://media.example.invalid:abc/live') $$,
  '23514', null, 'Bảng chặn URL có port không phải số');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai URL 7', 97, 'hls', 'https://media.example.invalid:65536/live') $$,
  '23514', null, 'Bảng chặn port vượt giới hạn TCP/UDP');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai URL 8', 98, 'hls', 'https://[not-ipv6]/live') $$,
  '23514', null, 'Bảng chặn IPv6 literal không hợp lệ');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai URL 9', 100, 'hls', 'https://bad^host.example.invalid/live') $$,
  '23514', null, 'Bảng chặn hostname có ký tự URL không hợp lệ');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai DNS 1', 101, 'hls', 'https://foo_bar.example.invalid/live') $$,
  '23514', null, 'Bảng chặn underscore trong hostname');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai DNS 2', 102, 'hls', 'https://foo..bar.example.invalid/live') $$,
  '23514', null, 'Bảng chặn nhãn DNS rỗng');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai DNS 3', 103, 'hls', 'https://-foo.example.invalid/live') $$,
  '23514', null, 'Bảng chặn nhãn DNS bắt đầu bằng gạch nối');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai DNS 4', 104, 'hls', 'https://foo-.example.invalid/live') $$,
  '23514', null, 'Bảng chặn nhãn DNS kết thúc bằng gạch nối');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai DNS 5', 105, 'hls', 'https://example.123/live') $$,
  '23514', null, 'Bảng chặn nhãn cuối số mơ hồ với IPv4 của URL parser');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai DNS 6', 106, 'hls', 'https://exa%6Dple.example.invalid/live') $$,
  '23514', null, 'Bảng chặn percent-encoding trong hostname');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai DNS 7', 107, 'hls', 'https://192.168.001.50/live') $$,
  '23514', null, 'Bảng chặn IPv4 shorthand / leading zero');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai punycode 1', 118, 'hls', 'https://xn--g.example.invalid/live') $$,
  '23514', null, 'Bảng chặn A-label punycode lỗi mà WHATWG từ chối');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai punycode 2', 119, 'hls', 'https://xn--bcher-kva.example.invalid/live') $$,
  '23514', null, 'Bảng cũng chặn punycode hợp lệ để giữ validator SQL/UI đồng nhất khi chưa có IDNA parser');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai IPv4 shorthand', 110, 'hls', 'https://127.1/live') $$,
  '23514', null, 'Bảng chặn IPv4 rút gọn do WHATWG tự chuẩn hóa');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai IPv4 hex', 111, 'hls', 'https://0x7f/live') $$,
  '23514', null, 'Bảng chặn IPv4 hex kiểu legacy');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai IPv4 hex prefix', 112, 'hls', 'https://media.0x/live') $$,
  '23514', null, 'Bảng chặn nhãn IPv4 hex rỗng mà WHATWG vẫn hiểu là số 0');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'Sai port rỗng', 108, 'hls', 'https://media.example.invalid:/live') $$,
  '23514', null, 'Bảng chặn port khai báo nhưng để rỗng');
select lives_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'DNS trailing dot', 109, 'hls', 'https://media.example.invalid./live') $$,
  'Bảng chấp nhận hostname DNS có dấu chấm gốc cuối');
select lives_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol, stream_url)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'IPv6 hợp lệ', 99, 'hls', 'https://[2001:db8::1]:8443/live') $$,
  'Bảng chấp nhận IPv6 literal và port hợp lệ');
delete from public.place_cameras where tenant_id = current_setting('ct.tA')::uuid and branch_id = current_setting('ct.pv1')::uuid and channel_no in (99, 109);

-- A. Chủ nhà xe A thêm/sửa hợp lệ và mật khẩu vào Vault
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000ca2","role":"authenticated"}';

select set_config('ct.c1', public.cam_save(current_setting('ct.pv1')::uuid, null, null,
  jsonb_build_object('channel_no', 1, 'name', 'Camera cổng chính', 'protocol', 'hls',
                     'stream_url', 'https://media-a.example.invalid/pv1/ch1.m3u8?token=test#main',
                     'source_ref', 'rtsp://192.0.2.20:554/Streaming/Channels/101',
                     'serial_no', 'SNTEST0001', 'username', 'proxy_cam_user',
                     'password', 'CamPass_Test_A1!900', 'note', 'Kênh 1 trên DMSS', 'sort_order', 1))::text, false);
select ok(current_setting('ct.c1') is not null and current_setting('ct.c1') <> '', 'Chủ nhà xe thêm camera kênh 1 cho phòng vé ở branches thành công');
select ok(not exists (select 1 from public.audit_logs where entity = 'place_cameras'
                      and entity_id = current_setting('ct.c1') and detail::text like '%token=test%')
          and exists (select 1 from public.audit_logs where entity = 'place_cameras'
                      and entity_id = current_setting('ct.c1') and detail::text like '%media-a.example.invalid/[redacted]%'),
          'Audit camera chỉ lưu origin, không lưu token/path của URL luồng');
-- Đối chiếu trực tiếp place_cameras cần quyền service_role (trình duyệt/ authenticated
-- không có quyền bảng theo thiết kế — xem chính sách ở phần phân quyền phía trên).
set local role service_role;
select ok(not exists (select 1 from public.audit_logs where entity = 'place_cameras'
                      and entity_id = current_setting('ct.c1')
                      and (detail::text like '%proxy_cam_user%' or detail::text like '%192.0.2.20%'))
          and not exists (select 1 from public.audit_logs a
                          join public.place_cameras c on c.id = current_setting('ct.c1')::uuid
                          where a.entity = 'place_cameras' and a.entity_id = current_setting('ct.c1')
                            and a.detail::text like '%' || c.password_secret_id::text || '%')
          and exists (select 1 from public.audit_logs where entity = 'place_cameras'
                      and entity_id = current_setting('ct.c1') and detail::text like '%[configured]%'),
          'Audit không lưu username, IP nguồn nội bộ hay Vault ID; source_ref chỉ còn cờ configured');
set local role authenticated;
select is((select count(*)::int from public.cam_list(current_setting('ct.pv1')::uuid, null)), 1, 'cam_list trả đúng 1 camera của phòng vé đang xem');
select is((select t.name from public.cam_list(current_setting('ct.pv1')::uuid, null) t limit 1), 'Camera cổng chính', 'cam_list trả đúng tên camera');
select is(public.cam_get_config(current_setting('ct.c1')::uuid) ->> 'stream_url',
  'https://media-a.example.invalid/pv1/ch1.m3u8?token=test#main',
  'Người vừa có office.edit và office.view lấy được URL để cấu hình');
select ok(not exists (select 1 from public.cam_list(current_setting('ct.pv1')::uuid, null) t where t.stream_url like 'rtsp://%'),
          'URL phát của camera HLS là http(s)');
select ok(position('CamPass_Test_A1!900' in coalesce((select string_agg(to_jsonb(t)::text, '') from public.cam_list(current_setting('ct.pv1')::uuid, null) t), '')) = 0,
          'cam_list không chứa chuỗi mật khẩu');
select ok(position('proxy_cam_user' in coalesce((select string_agg(to_jsonb(t)::text, '') from public.cam_list(current_setting('ct.pv1')::uuid, null) t), '')) = 0,
          'cam_list không trả username cấu hình gateway');
select is(public.cam_get_config(current_setting('ct.c1')::uuid) ->> 'has_password', 'true', 'cam_get_config chỉ báo has_password=true');
select ok(not (public.cam_get_config(current_setting('ct.c1')::uuid) ? 'password')
          and not (public.cam_get_config(current_setting('ct.c1')::uuid) ? 'password_secret_id')
          and position('CamPass_Test_A1!900' in public.cam_get_config(current_setting('ct.c1')::uuid)::text) = 0,
          'cam_get_config không trả mật khẩu plain-text hay password_secret_id');

select throws_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, null, '{"channel_no": 1, "protocol": "hls"}'::jsonb) $$,
  '23505', null, 'Không được trùng số kênh trong cùng phòng vé');
select throws_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, null, '{"channel_no": 5, "protocol": "ftp", "stream_url": "https://example.invalid/x"}'::jsonb) $$,
  '22023', null, 'Từ chối giao thức ngoài 4 giao thức hỗ trợ');
select throws_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, null, '{"channel_no": 0, "protocol": "hls"}'::jsonb) $$,
  '22023', null, 'Từ chối số kênh 0');
select throws_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, null, '{"channel_no": 5, "protocol": "hls", "stream_url": "https://admin:pw123@example.invalid/x.m3u8"}'::jsonb) $$,
  '22023', null, 'RPC từ chối URL luồng chứa mật khẩu');
select throws_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, null, '{"channel_no": 6, "protocol": "hls", "stream_url": "https:///missing-host"}'::jsonb) $$,
  '22023', null, 'RPC từ chối URL HTTP(S) không có hostname');
select throws_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, null,
  '{"channel_no": 8, "protocol": "hls", "stream_url": "https://media.example.invalid:65536/live"}'::jsonb) $$,
  '22023', null, 'RPC từ chối URL có port vượt giới hạn');
select throws_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, null,
  jsonb_build_object('channel_no', 7, 'protocol', 'hls', 'stream_url', 'https://media.example.invalid' || chr(92) || 'live')) $$,
  '22023', null, 'RPC từ chối backslash trong URL HTTP(S)');
select throws_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, null, '{"channel_no": 5, "protocol": "rtsp_proxy", "source_ref": "rtsp://admin:pw123@192.0.2.50/ch1"}'::jsonb) $$,
  '22023', null, 'RPC từ chối source_ref RTSP chứa mật khẩu');
reset role;

select ok(exists (
  select 1 from vault.decrypted_secrets s
  join public.place_cameras c on c.password_secret_id = s.id
  where c.id = current_setting('ct.c1')::uuid and s.decrypted_secret = 'CamPass_Test_A1!900'
), 'Mật khẩu thật sự được lưu trong Vault');
select ok(position('CamPass_Test_A1!900' in coalesce((select string_agg(to_jsonb(c)::text, '') from public.place_cameras c), '')) = 0,
          'Không hàng nào của bảng place_cameras chứa mật khẩu plain-text');
select ok(not exists (select 1 from public.audit_logs where entity = 'place_cameras' and detail::text like '%CamPass_Test_A1!900%'),
          'Nhật ký thao tác không ghi lại mật khẩu');

-- B. Phân quyền nhân viên theo phạm vi branch / ticket_office
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000ca3","role":"authenticated"}';
select is((select count(*)::int from public.cam_list(current_setting('ct.pv1')::uuid, null)), 1, 'Seller được xem camera thuộc phạm vi PV1');
select throws_ok($$ select * from public.cam_list(current_setting('ct.pv2')::uuid, null) $$,
  '42501', null, 'Seller không xem được camera của phòng vé khác (PV2 ngoài phạm vi)');
select throws_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, null, '{"channel_no": 2, "protocol": "hls"}'::jsonb) $$,
  '42501', null, 'Seller (chỉ office.view) không thêm được camera');
select throws_ok($$ select public.cam_delete(current_setting('ct.c1')::uuid) $$,
  '42501', null, 'Seller không xóa được camera');
select throws_ok($$ select public.cam_get_config(current_setting('ct.c1')::uuid) $$,
  '42501', null, 'Seller không xem được form cấu hình nhạy cảm');
select throws_ok($$ select * from public.place_cameras $$, '42501', null, 'Seller không SELECT trực tiếp bảng place_cameras');
select throws_ok($$ insert into public.place_cameras (tenant_id, branch_id, name, channel_no, protocol)
  values (current_setting('ct.tA')::uuid, current_setting('ct.pv1')::uuid, 'X', 77, 'hls') $$,
  '42501', null, 'Trình duyệt không INSERT trực tiếp bảng place_cameras');
select throws_ok($$ update public.place_cameras set is_active = false $$, '42501', null, 'Trình duyệt không UPDATE trực tiếp bảng place_cameras');
select throws_ok($$ delete from public.place_cameras $$, '42501', null, 'Trình duyệt không DELETE trực tiếp bảng place_cameras');
select throws_ok($$ select * from vault.decrypted_secrets $$, '42501', null, 'Seller không đọc trực tiếp vault.decrypted_secrets');
select throws_ok($$ select * from vault.secrets $$, '42501', null, 'Seller không đọc trực tiếp vault.secrets');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000ca4","role":"authenticated"}';
select lives_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, current_setting('ct.c1')::uuid, '{"note": "Đã đổi ghi chú bởi quản lý"}'::jsonb) $$,
  'Quản lý PV1 sửa được camera trong phạm vi PV1');
select is(public.cam_get_config(current_setting('ct.c1')::uuid) ->> 'note', 'Đã đổi ghi chú bởi quản lý', 'cam_get_config trả đúng ghi chú mới');
select lives_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, current_setting('ct.c1')::uuid, '{"name": "Cổng chính PV1"}'::jsonb) $$,
  'Sửa từng phần trường name thành công');
select is(public.cam_get_config(current_setting('ct.c1')::uuid) ->> 'note', 'Đã đổi ghi chú bởi quản lý', 'Sửa từng phần giữ nguyên ghi chú khác');
select throws_ok($$ select public.cam_save(current_setting('ct.pv2')::uuid, null, null, '{"channel_no": 9, "protocol": "mjpeg", "stream_url": "https://media.example.invalid/mjpg"}'::jsonb) $$,
  '42501', null, 'Quản lý phạm vi PV1 không được thêm camera sang PV2');
select lives_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, current_setting('ct.c1')::uuid, '{"is_active": false}'::jsonb) $$,
  'Quản lý PV1 bật/tắt is_active bằng cập nhật một phần thành công');
reset role;
select ok((select is_active = false and name = 'Cổng chính PV1'
                       and stream_url = 'https://media-a.example.invalid/pv1/ch1.m3u8?token=test#main'
           from public.place_cameras where id = current_setting('ct.c1')::uuid),
          'Cập nhật một phần is_active=false giữ nguyên tên và URL luồng');
update public.place_cameras set is_active = true where id = current_setting('ct.c1')::uuid;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000ca2","role":"authenticated"}';
select set_config('ct.ofcam1', public.cam_save(current_setting('ct.cn1')::uuid, current_setting('ct.of1')::uuid, null,
  jsonb_build_object('channel_no', 1, 'name', 'Cổng phòng vé OF1', 'protocol', 'rtsp_proxy', 'proxy_mode', 'mjpeg',
                     'source_ref', 'rtsp://192.0.2.20:554/Streaming/Channels/101', 'stream_url', 'https://proxy.example.invalid/of1.mjpeg',
                     'serial_no', 'SN-OF1-DMSS', 'password', 'CamPass_OF1_Test77'))::text, false);
select set_config('ct.ofcam2', public.cam_save(current_setting('ct.cn1')::uuid, current_setting('ct.of2')::uuid, null,
  jsonb_build_object('channel_no', 1, 'name', 'Kênh phòng vé OF2', 'protocol', 'hls',
                     'stream_url', 'https://proxy.example.invalid/of2.m3u8'))::text, false);
reset role;

select is((select count(*)::int from public.place_cameras where branch_id = current_setting('ct.cn1')::uuid), 2,
          'Cho phép cùng số kênh ở 2 phòng vé con khác nhau');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000ca5","role":"authenticated"}';
select is((select count(*)::int from public.cam_list(current_setting('ct.cn1')::uuid, current_setting('ct.of1')::uuid)), 1,
          'Tài khoản scope ticket_office OF1 chỉ thấy đúng camera của OF1');
select is((select t.name from public.cam_list(current_setting('ct.cn1')::uuid, current_setting('ct.of1')::uuid) t limit 1), 'Cổng phòng vé OF1',
          'Không lẫn camera của OF2 vào OF1');
select throws_ok($$ select * from public.cam_list(current_setting('ct.cn1')::uuid, current_setting('ct.of2')::uuid) $$,
  '42501', null, 'Tài khoản OF1 không xem được camera phòng vé OF2');
select throws_ok($$ select * from public.cam_list(current_setting('ct.cn1')::uuid, null) $$,
  '42501', null, 'Tài khoản phạm vi phòng vé con không tự mở được camera mức chi nhánh mẹ');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000ca2","role":"authenticated"}';
select ok(position('192.0.2.20' in coalesce((select string_agg(to_jsonb(t)::text, '') from public.cam_list(current_setting('ct.cn1')::uuid, current_setting('ct.of1')::uuid) t), '')) = 0,
          'cam_list không lộ địa chỉ RTSP nội bộ của gateway (source_ref)');
reset role;

insert into public.user_permission_denies (tenant_id, user_id, permission_code)
values (current_setting('ct.tA')::uuid, '00000000-0000-0000-0000-000000000ca7', 'office.view');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000ca7","role":"authenticated"}';
select throws_ok($$ select * from public.cam_list(current_setting('ct.pv1')::uuid, null) $$,
  '42501', null, 'user_permission_denies chặn office.view thì cam_list cũng bị chặn');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000ca6","role":"authenticated"}';
select throws_ok($$ select * from public.cam_list(current_setting('ct.pv1')::uuid, null) $$,
  '42501', null, 'Lái xe không có office.view thì không xem được camera phòng vé');
reset role;

-- C. Cách ly nhà xe (tenant B với địa điểm/camera của tenant A -> P0002)
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000cb1","role":"authenticated"}';
select throws_ok($$ select * from public.cam_list(current_setting('ct.pv1')::uuid, null) $$,
  'P0002', null, 'Tenant B gọi cam_list lên địa điểm tenant A -> trả không tìm thấy');
select throws_ok($$ select public.cam_get_config(current_setting('ct.c1')::uuid) $$,
  'P0002', null, 'Tenant B lấy cấu hình camera tenant A -> không tìm thấy');
select throws_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, current_setting('ct.c1')::uuid, '{"name": "Hack"}'::jsonb) $$,
  'P0002', null, 'Tenant B sửa camera tenant A -> không tìm thấy');
select throws_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, null, '{"channel_no": 77, "protocol": "hls"}'::jsonb) $$,
  'P0002', null, 'Tenant B thêm camera gắn branch_id của tenant A -> không tìm thấy');
select throws_ok($$ select public.cam_delete(current_setting('ct.c1')::uuid) $$,
  'P0002', null, 'Tenant B xóa camera tenant A -> không tìm thấy');
select ok(public.cam_save(current_setting('ct.bv')::uuid, null, null, '{"channel_no": 1, "protocol": "hls", "stream_url": "https://cam-b.example.invalid/b.m3u8"}'::jsonb) is not null,
          'Tenant B vẫn thêm camera cho phòng vé của chính nó bình thường');
reset role;

-- D. Quản lý mật khẩu trong Vault và dọn secret khi xóa/cascade
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000ca4","role":"authenticated"}';
select lives_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, current_setting('ct.c1')::uuid, '{"password":"CamPass_New_A2!888"}'::jsonb) $$,
  'Quản lý PV1 đặt mật khẩu mới thành công');
reset role;
select ok(exists (select 1 from vault.decrypted_secrets s join public.place_cameras c on c.password_secret_id = s.id
                  where c.id = current_setting('ct.c1')::uuid and s.decrypted_secret = 'CamPass_New_A2!888'),
          'Đổi mật khẩu cập nhật đúng secret Vault của camera');
select ok(not exists (select 1 from public.audit_logs where entity = 'place_cameras'
                      and (detail::text like '%CamPass_New_A2!888%' or detail::text like '%CamPass_Test_A1!900%')),
          'Audit nhật ký không lộ mật khẩu cũ lẫn mới');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000ca4","role":"authenticated"}';
select lives_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, current_setting('ct.c1')::uuid, '{"clear_password": true}'::jsonb) $$,
  'Gọi clear_password thành công');
reset role;
select ok((select password_secret_id is null from public.place_cameras where id = current_setting('ct.c1')::uuid)
          and not exists (select 1 from vault.secrets where name = 'tms-cam-' || current_setting('ct.c1')),
          'clear_password gỡ mật khẩu và dọn secret trong Vault');

-- Editor có thể quản lý metadata nhưng không được dùng RPC live nếu office.view bị thu hồi.
insert into public.user_permission_denies (tenant_id, user_id, permission_code)
values (current_setting('ct.tA')::uuid, '00000000-0000-0000-0000-000000000ca4', 'office.view');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000ca4","role":"authenticated"}';
select throws_ok($$ select * from public.cam_list(current_setting('ct.pv1')::uuid, null) $$,
  '42501', null, 'Editor không có office.view không gọi được RPC liệt kê luồng live');
select is((select count(*)::int from public.cam_config_list(current_setting('ct.pv1')::uuid, null)), 1,
  'Editor không có office.view vẫn liệt kê metadata cấu hình qua RPC riêng');
select ok((select stream_url = '' and has_stream_url from public.cam_config_list(current_setting('ct.pv1')::uuid, null)),
  'Editor không có office.view chỉ biết URL đã cấu hình, không nhận URL phát');
select is(public.cam_get_config(current_setting('ct.c1')::uuid) ->> 'name', 'Cổng chính PV1',
  'Editor không có office.view vẫn lấy được cấu hình camera bằng RPC office.edit');
select ok(public.cam_get_config(current_setting('ct.c1')::uuid) ->> 'stream_url' = ''
          and public.cam_get_config(current_setting('ct.c1')::uuid) ->> 'has_stream_url' = 'true'
          and public.cam_get_config(current_setting('ct.c1')::uuid) ->> 'stream_url_hidden' = 'true'
          and position('media-a.example.invalid' in public.cam_get_config(current_setting('ct.c1')::uuid)::text) = 0,
  'cam_get_config ẩn URL và token với editor không có office.view');
select lives_ok($$ select public.cam_save(current_setting('ct.pv1')::uuid, null, current_setting('ct.c1')::uuid,
  '{"stream_url":""}'::jsonb) $$,
  'Editor không có office.view gửi URL rỗng vẫn lưu được nhưng không xóa URL hiện có');
reset role;
select ok((select stream_url = 'https://media-a.example.invalid/pv1/ch1.m3u8?token=test#main'
           from public.place_cameras where id = current_setting('ct.c1')::uuid),
  'Server giữ nguyên URL ẩn khi editor office.edit gửi trường stream_url rỗng');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000ca2","role":"authenticated"}';
select lives_ok($$ select public.cam_delete(current_setting('ct.ofcam1')::uuid) $$, 'Chủ nhà xe có office.edit xóa camera thành công');
select lives_ok($$ select public.cam_save(current_setting('ct.pv2')::uuid, null, null, '{"channel_no": 4, "protocol": "mjpeg", "stream_url": "https://media.example.invalid/pv2.mjpeg", "password": "CamPass_Cascade_55"}'::jsonb) $$,
  'Thêm camera có mật khẩu ở PV2 để kiểm cascade');
reset role;
select ok(not exists (select 1 from public.place_cameras where id = current_setting('ct.ofcam1')::uuid)
          and not exists (select 1 from vault.secrets where name = 'tms-cam-' || current_setting('ct.ofcam1')),
          'cam_delete xóa bản ghi và dọn sạch secret Vault');

delete from public.branches where id = current_setting('ct.pv2')::uuid;
select ok(not exists (select 1 from public.place_cameras where branch_id = current_setting('ct.pv2')::uuid)
          and not exists (select 1 from vault.decrypted_secrets where decrypted_secret = 'CamPass_Cascade_55'),
          'Cascade xóa chi nhánh/phòng vé cũng dọn secret Vault (không mồ côi)');

set local role anon;
set local request.jwt.claims = '';
select throws_ok($$ select * from public.cam_list(current_setting('ct.pv1')::uuid, null) $$,
  '42501', null, 'anon không gọi được RPC cam_list');
reset role;

select * from finish();
rollback;
