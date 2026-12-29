-- Kiểm tra bảo mật toàn bộ database (chạy mỗi lần CI): bảng / hàm / view / storage mới thêm sau này cũng bị quét,
-- vi phạm là CI đỏ, không đưa lên được bản chạy thật.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- 1. Mọi bảng trong public bật RLS
select is(array(select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity order by 1), '{}'::text[],
          'Mọi bảng public đều bật RLS');

-- 2. Khách chưa đăng nhập (anon) không đọc / ghi trực tiếp bảng nào
select is(array(select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
                  and (has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'INSERT')
                       or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE')) order by 1), '{}'::text[],
          'anon không có quyền trên bảng / view nào');

-- 3. Bảng có tenant_id: mọi chính sách RLS cho người dùng đều lọc theo nhà xe của phiên đăng nhập
select is(array(select distinct p.tablename::text from pg_policies p
                join information_schema.columns col on col.table_schema = p.schemaname and col.table_name = p.tablename and col.column_name = 'tenant_id'
                where p.schemaname = 'public' and p.cmd in ('SELECT', 'ALL', 'UPDATE', 'DELETE')
                  and coalesce(p.qual, '') !~ '(current_tenant_id|is_platform_admin|auth\.uid)' order by 1), '{}'::text[],
          'Chính sách đọc / sửa / xóa của bảng nhà xe đều lọc theo nhà xe (hoặc chính chủ)');
select is(array(select distinct p.tablename::text from pg_policies p
                join information_schema.columns col on col.table_schema = p.schemaname and col.table_name = p.tablename and col.column_name = 'tenant_id'
                where p.schemaname = 'public' and p.cmd in ('INSERT', 'ALL', 'UPDATE')
                  and coalesce(p.with_check, p.qual, '') !~ '(current_tenant_id|is_platform_admin|auth\.uid)' order by 1), '{}'::text[],
          'Chính sách thêm / sửa của bảng nhà xe đều ép đúng nhà xe');
-- Policy explicit-deny (USING false / WITH CHECK false) không cấp quyền truy cập;
-- chỉ báo lỗi khi policy anon/public có ít nhất một nhánh thực sự cho phép truy cập.
select is(array(select p.tablename || '.' || p.policyname from pg_policies p
                where p.schemaname = 'public' and ('anon' = any (p.roles) or 'public' = any (p.roles))
                  and not (
                    (p.cmd in ('SELECT', 'DELETE') and coalesce(p.qual, 'true') = 'false')
                    or (p.cmd = 'INSERT' and coalesce(p.with_check, 'true') = 'false')
                    or (p.cmd in ('UPDATE', 'ALL')
                        and coalesce(p.qual, 'true') = 'false'
                        and coalesce(p.with_check, p.qual, 'true') = 'false')
                  )
                order by 1), '{}'::text[],
          'Không có chính sách RLS mở cho anon / public (policy explicit-deny được phép)');

-- 4. Hàm SECURITY DEFINER phải dùng search_path rỗng; event trigger hệ thống chỉ dùng pg_catalog.
-- Không chỉ kiểm tra có cấu hình: search_path=public hoặc schema khác vẫn có thể bị giả mạo đối tượng.
select is(array(select n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname in ('public', 'app') and p.prosecdef
                  and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) x
                                  where x in ('search_path=""', 'search_path=pg_catalog')) order by 1), '{}'::text[],
          'Hàm SECURITY DEFINER chỉ dùng search_path rỗng hoặc pg_catalog');

-- 5. Khách chưa đăng nhập chỉ gọi được đúng các chữ ký RPC công khai đã duyệt.
-- Không whitelist theo tên hàm: overload mới cùng tên cũng phải bị phát hiện.
select is(array(select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
                from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname in ('public', 'app') and p.prokind = 'f'
                  and has_function_privilege('anon', p.oid, 'EXECUTE')
                  and (n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')')
                      not in ('public.platform_initialized()', 'public.qr_start(p_name text)', 'public.login_policy(p_code text)')
                  and p.prorettype <> 'trigger'::regtype order by 1), '{}'::text[],
          'anon chỉ gọi được đúng chữ ký hàm công khai đã duyệt');

-- 6. Hàm nội bộ svc_* chỉ cho service_role
select is(array(select n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname in ('public', 'app') and p.proname like 'svc\_%'
                  and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('anon', p.oid, 'EXECUTE')) order by 1), '{}'::text[],
          'Hàm svc_* không gọi được từ trình duyệt');

-- 7. Hàm trong schema app (nội bộ) không mở cho anon
select is(array(select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'app' and has_function_privilege('anon', p.oid, 'EXECUTE') and p.prorettype <> 'trigger'::regtype order by 1), '{}'::text[],
          'Hàm app.* không mở cho anon');

-- 7b. Event trigger RLS chỉ do PostgreSQL gọi, không cấp EXECUTE cho vai trò client.
select ok(
  not exists (
    select 1 from pg_event_trigger e join pg_proc p on p.oid = e.evtfoid
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'rls_auto_enable'
      and (has_function_privilege('anon', p.oid, 'EXECUTE')
           or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  ), 'Event trigger RLS không cho anon/authenticated gọi trực tiếp'
);

-- 8. Trình duyệt không ghi thẳng bảng ghế / tiền / lệnh / nhật ký (chỉ qua hàm có kiểm tra quyền)
select is(array(select t::text from unnest(array['seat_inventory', 'bookings', 'payments', 'ledger_entries', 'cash_ledger', 'transport_orders', 'transport_order_legs',
                  'audit_logs', 'notifications', 'notification_delivery_logs', 'push_config', 'order_scans', 'tenant_backups', 'tenant_drive']) t
                where to_regclass('public.' || t) is not null
                  and (has_table_privilege('authenticated', ('public.' || t)::regclass, 'INSERT') or has_table_privilege('authenticated', ('public.' || t)::regclass, 'UPDATE')
                       or has_table_privilege('authenticated', ('public.' || t)::regclass, 'DELETE')) order by 1), '{}'::text[],
          'Bảng ghế / tiền / lệnh / nhật ký / cấu hình bí mật: trình duyệt không ghi trực tiếp');
select is(array(select t::text from unnest(array['push_config', 'tenant_drive', 'notification_delivery_logs']) t
                where to_regclass('public.' || t) is not null and has_table_privilege('authenticated', ('public.' || t)::regclass, 'SELECT') order by 1), '{}'::text[],
          'Bảng chứa khóa / mã bí mật: trình duyệt không đọc');

-- 9. View chạy theo quyền người xem (không vượt RLS)
select is(array(select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = 'public' and c.relkind = 'v'
                  and not coalesce(c.reloptions @> array['security_invoker=true'] or c.reloptions @> array['security_invoker=on'], false) order by 1), '{}'::text[],
          'View public đều security_invoker');

-- 10. Kho tệp không công khai
select is(array(select id::text from storage.buckets where public order by 1), '{}'::text[], 'Không có bucket công khai');


-- 11. Thư viện banner: chỉ người có quyền xem/cấu hình mới đọc được metadata và ảnh.
select ok(exists (
  select 1 from pg_policies
  where schemaname = 'public' and tablename = 'banner_designs' and policyname = 'banner_designs_select'
    and coalesce(qual, '') ~ 'current_tenant_id' and coalesce(qual, '') ~ 'has_permission'
), 'Đọc thư viện thiết kế banner phải đúng nhà xe và có quyền');
select ok(exists (
  select 1 from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname = 'banner_designs_obj_select'
    and coalesce(qual, '') ~ 'current_tenant_id' and coalesce(qual, '') ~ 'has_permission'
), 'Đọc ảnh thiết kế banner phải đúng nhà xe và có quyền');
select ok(exists (
  select 1 from pg_policies
  where schemaname = 'public' and tablename = 'banner_designs' and policyname = 'banner_designs_insert'
    and coalesce(with_check, '') ~ 'has_permission'
) and exists (
  select 1 from pg_policies
  where schemaname = 'public' and tablename = 'banner_designs' and policyname = 'banner_designs_update'
    and coalesce(qual, '') ~ 'has_permission' and coalesce(with_check, '') ~ 'has_permission'
) and exists (
  select 1 from pg_policies
  where schemaname = 'public' and tablename = 'banner_designs' and policyname = 'banner_designs_delete'
    and coalesce(qual, '') ~ 'has_permission'
), 'Thêm / sửa / xóa thiết kế banner đều kiểm tra quyền');

-- 12. Cấu hình AI banner không được đọc trực tiếp qua quyền SELECT toàn bảng.
select ok(
  has_column_privilege('authenticated', 'public.banner_settings', 'per_day', 'SELECT')
  and has_column_privilege('authenticated', 'public.banner_settings', 'tenant_id', 'SELECT')
  and not has_column_privilege('authenticated', 'public.banner_settings', 'ai_enabled', 'SELECT')
  and not has_column_privilege('authenticated', 'public.banner_settings', 'ai_monthly_cap', 'SELECT'),
  'Người dùng thường chỉ đọc số ảnh/ngày, không đọc trực tiếp cấu hình AI');
select ok(
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'banner_ai_settings_get'
            and p.prosecdef and pg_get_functiondef(p.oid) like '%has_permission%')
  and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'banner_ai_settings_set'
                and p.prosecdef and pg_get_functiondef(p.oid) like '%has_permission%'),
  'RPC cấu hình AI banner chạy quyền kiểm tra settings.view/settings.edit');

-- 13. Gộp RLS file_store: một permissive policy cho mỗi thao tác, vẫn giữ đủ quyền theo loại tệp.
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'file_store' and permissive = 'PERMISSIVE' and cmd = 'SELECT'), 1,
          'file_store chỉ còn một permissive SELECT policy');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'file_store' and permissive = 'PERMISSIVE' and cmd = 'INSERT'), 1,
          'file_store chỉ còn một permissive INSERT policy');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'file_store' and permissive = 'PERMISSIVE' and cmd = 'UPDATE'), 1,
          'file_store chỉ còn một permissive UPDATE policy');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'file_store' and permissive = 'PERMISSIVE' and cmd = 'DELETE'), 1,
          'file_store chỉ còn một permissive DELETE policy');
select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'file_store'
                  and policyname = 'file_store_tenant' and permissive = 'RESTRICTIVE' and cmd = 'ALL'),
          'file_store vẫn giữ restrictive policy cô lập tenant');
select ok(
  exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'file_store' and policyname = 'file_store_select'
          and qual ~ 'can_read_signature' and qual ~ 'can_read_company_file' and qual ~ 'can_read_documents'
          and qual ~ 'fuel.view' and qual ~ 'vehicle.edit' and qual ~ 'is_my_staff')
  and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'file_store' and policyname = 'file_store_insert'
              and with_check ~ 'can_write_avatar' and with_check ~ 'can_write_vehicle_photo'
              and with_check ~ 'can_write_signature' and with_check ~ 'can_manage_documents'
              and with_check ~ 'is_my_staff' and with_check ~ 'settings.edit')
  and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'file_store' and policyname = 'file_store_update'
              and qual ~ 'can_write_avatar' and qual ~ 'can_write_vehicle_photo'
              and qual ~ 'can_write_signature' and qual ~ 'is_my_staff' and qual ~ 'settings.edit'
              and with_check ~ 'can_write_avatar' and with_check ~ 'can_write_vehicle_photo'
              and with_check ~ 'can_write_signature' and with_check ~ 'is_my_staff' and with_check ~ 'settings.edit')
  and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'file_store' and policyname = 'file_store_delete'
              and qual ~ 'can_write_avatar' and qual ~ 'can_write_vehicle_photo'
              and qual ~ 'can_write_signature' and qual ~ 'settings.edit'),
  'Các quyền theo loại tệp vẫn được giữ nguyên sau khi gộp');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'staff_pay_months'
           and permissive = 'PERMISSIVE' and cmd = 'SELECT'), 1,
          'staff_pay_months chỉ còn một permissive SELECT policy');
select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'staff_pay_months'
                  and policyname = 'staff_pay_months_select' and qual ~ 'salary.view' and qual ~ 'is_my_staff'),
          'Quyền xem lương của quản lý và chính nhân viên đều được giữ');

-- 14. Các SECURITY DEFINER dạng wrapper phải chuyển tiếp sang hàm nghiệp vụ có kiểm tra quyền/tenant.
select ok(
  position('public.save_transport_order' in pg_get_functiondef(to_regprocedure('public.issue_transport_order(uuid)'))) > 0
  and position('app.can_issue_order' in pg_get_functiondef(to_regprocedure('public.save_transport_order(uuid,jsonb,jsonb)'))) > 0
  and position('app.current_tenant_id' in pg_get_functiondef(to_regprocedure('public.save_transport_order(uuid,jsonb,jsonb)'))) > 0,
  'Cấp lệnh vận chuyển luôn qua hàm kiểm tra quyền và nhà xe');
select ok(
  position('public.change_ticket' in pg_get_functiondef(to_regprocedure('public.move_ticket(uuid,uuid,text)'))) > 0
  and position('sell.edit' in pg_get_functiondef(to_regprocedure('public.change_ticket(uuid,uuid,text,text)'))) > 0
  and position('app.current_tenant_id' in pg_get_functiondef(to_regprocedure('public.change_ticket(uuid,uuid,text,text)'))) > 0,
  'Di chuyển vé luôn qua hàm kiểm tra quyền bán vé và nhà xe');
select ok(
  position('app.archive_check' in pg_get_functiondef(to_regprocedure('public.archive_page(text,date,date,text,integer)'))) > 0
  and position('app.archive_check' in pg_get_functiondef(to_regprocedure('public.archive_preview(date,date)'))) > 0
  and position('app.is_tenant_owner' in pg_get_functiondef(to_regprocedure('app.archive_check(date,date)'))) > 0
  and position('app.current_tenant_id' in pg_get_functiondef(to_regprocedure('app.archive_check(date,date)'))) > 0,
  'Xem/chuyển dữ liệu lưu trữ chỉ dành cho chủ nhà xe đúng tenant');
select ok(
  position('app.current_tenant_id' in pg_get_functiondef(to_regprocedure('app.is_tenant_admin()'))) > 0
  and position('auth.uid()' in pg_get_functiondef(to_regprocedure('app.is_tenant_admin()'))) > 0,
  'Kiểm tra quản trị viên luôn giới hạn theo tài khoản và nhà xe hiện tại');

-- 15. Các RPC quản lý tài khoản phải dùng chung guard kiểm tra quyền và tenant.
select ok(
  position('app.require_user_manager' in pg_get_functiondef(to_regprocedure('public.assign_role(uuid,uuid,text,uuid)'))) > 0
  and position('app.require_user_manager' in pg_get_functiondef(to_regprocedure('public.set_user_permissions(uuid,text[],text[])'))) > 0
  and position('app.require_user_manager' in pg_get_functiondef(to_regprocedure('public.set_user_status(uuid,text)'))) > 0,
  'Gán vai trò, sửa quyền và khóa tài khoản đều qua guard quản lý người dùng');

select ok(
  position('user.edit' in pg_get_functiondef(to_regprocedure('app.require_user_manager(uuid)'))) > 0
  and position('app.current_tenant_id' in pg_get_functiondef(to_regprocedure('app.require_user_manager(uuid)'))) > 0
  and position('tenant_id = v_tid' in pg_get_functiondef(to_regprocedure('app.require_user_manager(uuid)'))) > 0,
  'Guard quản lý người dùng kiểm tra quyền và người nhận thuộc đúng nhà xe');

select ok(
  position('app.my_tenant_permissions' in pg_get_functiondef(to_regprocedure('public.assign_role(uuid,uuid,text,uuid)'))) > 0
  and position('app.my_tenant_permissions' in pg_get_functiondef(to_regprocedure('public.set_user_permissions(uuid,text[],text[])'))) > 0,
  'Không thể cấp quyền vượt quá quyền đang có');

select ok(
  position('app.other_active_owner_exists' in pg_get_functiondef(to_regprocedure('public.set_user_status(uuid,text)'))) > 0
  and position('p_user_id = auth.uid()' in pg_get_functiondef(to_regprocedure('public.set_user_status(uuid,text)'))) > 0,
  'Không tự khóa tài khoản và không khóa chủ nhà xe cuối cùng');

-- 16. Ràng buộc bucket: riêng tư, giới hạn dung lượng và MIME đúng thiết kế.
-- Bắt được việc vô tình mở public hoặc nới định dạng/dung lượng khi sửa migration.
select ok(exists (
  select 1 from storage.buckets
  where id = 'banner-designs' and not public and file_size_limit = 10485760
    and allowed_mime_types = array['image/png']::text[]
), 'banner-designs riêng tư, PNG, tối đa 10 MB');
select ok(exists (
  select 1 from storage.buckets
  where id = 'banner-kho' and not public and file_size_limit = 5242880
    and allowed_mime_types = array['image/webp', 'image/png', 'image/jpeg']::text[]
), 'banner-kho riêng tư, WEBP/PNG/JPEG, tối đa 5 MB');
select ok(exists (
  select 1 from storage.buckets
  where id = 'giay-to' and not public and file_size_limit = 10485760
    and allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain', 'text/markdown', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']::text[]
), 'giay-to riêng tư, ảnh/PDF/TXT/Markdown/DOCX, tối đa 10 MB');
select ok(exists (
  select 1 from storage.buckets
  where id = 'gioi-thieu' and not public and file_size_limit = 104857600
    and allowed_mime_types = array['video/mp4']::text[]
), 'gioi-thieu riêng tư, MP4, tối đa 100 MB');
select is((select count(*)::int from storage.buckets where id in ('banner-designs', 'banner-kho', 'giay-to', 'gioi-thieu', 'company-photos')), 5,
          'Đủ năm bucket nghiệp vụ được kiểm soát cấu hình');

-- 17. Mọi policy Storage phải giới hạn theo tenant và chỉ áp dụng cho người dùng đã đăng nhập.
select ok((select relrowsecurity from pg_class where oid = 'storage.objects'::regclass),
          'Storage objects bật RLS');
select is((select count(*)::int from pg_policies
           where schemaname = 'storage' and tablename = 'objects'
             and ('anon' = any(roles) or 'public' = any(roles))), 0,
          'Không có policy Storage mở cho anon/public');
select is((select count(*)::int from pg_policies
           where schemaname = 'storage' and tablename = 'objects'
             and not ('authenticated' = any(roles))), 0,
          'Mọi policy Storage chỉ dành cho authenticated');
select is((select count(*)::int from pg_policies
           where schemaname = 'storage' and tablename = 'objects'
             and cmd in ('SELECT', 'ALL', 'UPDATE', 'DELETE')
             and coalesce(qual, '') !~ 'current_tenant_id'), 0,
          'Mọi quyền đọc/sửa/xóa Storage đều khóa theo tenant');
select is((select count(*)::int from pg_policies
           where schemaname = 'storage' and tablename = 'objects'
             and cmd in ('INSERT', 'ALL', 'UPDATE')
             and coalesce(with_check, '') !~ 'current_tenant_id'), 0,
          'Mọi quyền thêm/sửa Storage đều ép đúng tenant');


-- 17b. Thư viện ảnh nhà xe: bucket riêng tư, tệp gốc không thể ghi đè/xóa từ client.
select ok(exists (
  select 1 from storage.buckets
  where id = 'company-photos' and not public and file_size_limit = 12582912
    and allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']::text[]
), 'company-photos riêng tư, JPEG/PNG/WEBP, tối đa 12 MiB');
select ok(exists (
  select 1 from pg_policies where schemaname = 'public' and tablename = 'company_photo_assets'
    and policyname = 'company_photo_assets_select'
    and coalesce(qual, '') ~ 'current_tenant_id' and coalesce(qual, '') ~ 'settings.view'
) and exists (
  select 1 from pg_policies where schemaname = 'public' and tablename = 'company_photo_assets'
    and policyname = 'company_photo_assets_insert'
    and coalesce(with_check, '') ~ 'current_tenant_id' and coalesce(with_check, '') ~ 'settings.edit'
), 'Metadata ảnh chỉ đọc đúng nhà xe và yêu cầu quyền phù hợp');
select ok(exists (
  select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
    and policyname = 'company_photos_obj_select'
    and coalesce(qual, '') ~ 'current_tenant_id' and coalesce(qual, '') ~ 'settings.view'
) and exists (
  select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
    and policyname = 'company_photos_obj_insert'
    and coalesce(with_check, '') ~ 'current_tenant_id' and coalesce(with_check, '') ~ 'settings.edit'
), 'Ảnh chỉ đọc/tải lên trong đúng tenant và có quyền');
select ok(
  not has_table_privilege('authenticated', 'public.company_photo_assets', 'DELETE')
  and not has_table_privilege('authenticated', 'public.company_photo_assets', 'UPDATE')
  and not exists (
    select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and policyname like 'company_photos_obj_%' and cmd in ('UPDATE', 'DELETE', 'ALL')
  ), 'Client chỉ được đọc/tải mới; không sửa/xóa metadata hoặc ghi đè/xóa tệp ảnh gốc');
select ok(exists (
  select 1 from pg_trigger
  where tgrelid = 'public.company_photo_assets'::regclass
    and tgname = 'company_photo_original_immutable' and not tgisinternal
), 'Metadata và đường dẫn ảnh gốc được khóa bất biến');

-- 18. Nhật ký không được lưu mã QR bí mật hoặc số định danh người đại diện.
select ok(
  position('to_jsonb(new) - ''scan_token''' in pg_get_functiondef('app.write_audit()'::regprocedure)) > 0
  and position('to_jsonb(old) - ''scan_token''' in pg_get_functiondef('app.write_audit()'::regprocedure)) > 0,
  'Audit luôn loại bỏ scan_token khỏi cả dữ liệu mới và cũ');
select ok(exists (
  select 1 from information_schema.triggers
  where trigger_schema = 'public' and event_object_table = 'tenant_private'
    and trigger_name = 'tenant_private_audit' and action_statement like '%write_audit_redacted%'
), 'tenant_private dùng trigger nhật ký đã che dữ liệu');
select is((select count(*)::int from public.audit_logs
           where entity = 'transport_orders'
             and (coalesce(detail -> 'old', '{}'::jsonb) ? 'scan_token'
                  or coalesce(detail -> 'new', '{}'::jsonb) ? 'scan_token')), 0,
          'Không còn bản sao scan_token trong nhật ký cũ');
select is((select count(*)::int from public.audit_logs
           where entity = 'tenant_private'
             and (coalesce(detail -> 'old', '{}'::jsonb) ?| array['director_id_no', 'director_id_date', 'director_id_place']
                  or coalesce(detail -> 'new', '{}'::jsonb) ?| array['director_id_no', 'director_id_date', 'director_id_place'])), 0,
          'Không còn số giấy tờ người đại diện trong nhật ký cũ');


-- 19. Các bảng nội bộ không có policy RLS phải tiếp tục đóng với anon/authenticated.
-- Cảnh báo RLS enabled/no policy là chủ đích: service_role mới được truy cập trực tiếp.
with targets(schemaname, tablename) as (
  values
    ('app','platform_stats'),
    ('public','banner_ai_secret'),
    ('public','fanpage_apps'),
    ('public','fanpage_config'),
    ('public','fanpage_connections'),
    ('public','fanpage_oauth_states'),
    ('public','notification_delivery_logs'),
    ('public','push_config'),
    ('public','qr_logins'),
    ('public','tenant_drive'),
    ('public','zalo_connections'),
    ('public','zalo_oauth_states')
)
select is(
  (select count(*)::int from targets t
   join pg_namespace n on n.nspname = t.schemaname
   join pg_class c on c.relnamespace = n.oid and c.relname = t.tablename
   where c.relrowsecurity),
  12,
  '12 bảng nội bộ vẫn bật RLS'
);
with targets(schemaname, tablename) as (
  values
    ('app','platform_stats'),
    ('public','banner_ai_secret'),
    ('public','fanpage_apps'),
    ('public','fanpage_config'),
    ('public','fanpage_connections'),
    ('public','fanpage_oauth_states'),
    ('public','notification_delivery_logs'),
    ('public','push_config'),
    ('public','qr_logins'),
    ('public','tenant_drive'),
    ('public','zalo_connections'),
    ('public','zalo_oauth_states')
)
select is(
  (select count(*)::int from targets t
   where has_table_privilege('anon', format('%I.%I',t.schemaname,t.tablename),'SELECT')
      or has_table_privilege('anon', format('%I.%I',t.schemaname,t.tablename),'INSERT')
      or has_table_privilege('anon', format('%I.%I',t.schemaname,t.tablename),'UPDATE')
      or has_table_privilege('anon', format('%I.%I',t.schemaname,t.tablename),'DELETE')
      or has_table_privilege('authenticated', format('%I.%I',t.schemaname,t.tablename),'SELECT')
      or has_table_privilege('authenticated', format('%I.%I',t.schemaname,t.tablename),'INSERT')
      or has_table_privilege('authenticated', format('%I.%I',t.schemaname,t.tablename),'UPDATE')
      or has_table_privilege('authenticated', format('%I.%I',t.schemaname,t.tablename),'DELETE')),
  0,
  'Không cấp quyền đọc/ghi trực tiếp 12 bảng nội bộ cho anon/authenticated'
);
with targets(schemaname, tablename) as (
  values
    ('app','platform_stats'),
    ('public','banner_ai_secret'),
    ('public','fanpage_apps'),
    ('public','fanpage_config'),
    ('public','fanpage_connections'),
    ('public','fanpage_oauth_states'),
    ('public','notification_delivery_logs'),
    ('public','push_config'),
    ('public','qr_logins'),
    ('public','tenant_drive'),
    ('public','zalo_connections'),
    ('public','zalo_oauth_states')
)
select is(
  (select count(*)::int from targets t
   where not has_table_privilege('service_role', format('%I.%I',t.schemaname,t.tablename),'SELECT')),
  0,
  'service_role vẫn đọc được các bảng nội bộ qua tác vụ máy chủ'
);

select * from finish();
rollback;
