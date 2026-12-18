-- Kiểm thử hàng đợi lệnh đọc tab từ xa: bảng có RLS, khách vô danh không truy cập được,
-- lệnh mới phải ở trạng thái 'cho', và bảng đã nằm trong realtime.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select ok(exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relname = 'extension_commands' and c.relrowsecurity),
  'Bảng extension_commands tồn tại và bật RLS');

select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'extension_commands'), 5,
  'Có đủ 5 chính sách: xem, thêm/cập nhật cũ và thêm/cập nhật AI đọc riêng');

select ok(not has_table_privilege('anon', 'public.extension_commands', 'select')
          and not has_table_privilege('anon', 'public.extension_commands', 'insert')
          and not has_table_privilege('anon', 'public.extension_commands', 'update'),
  'Khách vô danh (anon) không đọc / thêm / sửa được hàng đợi');

select ok(has_table_privilege('authenticated', 'public.extension_commands', 'insert'),
  'Người đăng nhập được thêm lệnh (RLS quyết định ai được)');

select ok(exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'extension_commands' and column_name = 'status'
                    and column_default = '''cho''::text'),
  'Trạng thái mặc định của lệnh là cho');

select ok(exists (select 1 from pg_constraint where conrelid = 'public.extension_commands'::regclass and contype = 'c'
                  and pg_get_constraintdef(oid) like '%ai_read_vexere%'
                  and pg_get_constraintdef(oid) like '%lam_moi_tab%'
                  and pg_get_constraintdef(oid) like '%doc_lich_tab%'),
  'Hàng đợi cho phép đủ lệnh cập nhật cũ, làm mới tab và AI đọc chỉ đọc');

select ok(exists (select 1 from pg_constraint where conrelid = 'public.extension_commands'::regclass and contype = 'c'
                  and pg_get_constraintdef(oid) like '%dang_xu_ly%'),
  'Trạng thái lệnh bị giới hạn trong danh sách cho phép');

select ok(not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'extension_commands'
                      and (coalesce(qual, '') like '%trip.manage%' or coalesce(with_check, '') like '%trip.manage%')),
  'Chính sách không dùng mã quyền đã bỏ trip.manage (dùng trip.view / trip.add)');

select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'extension_commands'
                  and policyname = 'extension_commands_insert' and with_check like '%trip.add%'),
  'Thêm lệnh cần quyền trip.add (giống thêm chuyến mới)');

select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'extension_commands'
                  and policyname = 'extension_commands_ai_read_insert'
                  and with_check like '%trip.view%' and with_check like '%ai_read_vexere%'),
  'AI đọc chỉ cần trip.view và chỉ tạo loại lệnh ai_read_vexere');

select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'extension_commands'
                  and policyname = 'extension_commands_ai_read_update'
                  and coalesce(qual, '') like '%trip.view%' and coalesce(qual, '') like '%ai_read_vexere%'),
  'AI chỉ cập nhật trạng thái/kết quả lệnh đọc trong đúng tenant');

select ok(has_column_privilege('authenticated', 'public.extension_commands', 'status', 'update')
          and has_column_privilege('authenticated', 'public.extension_commands', 'result', 'update')
          and not has_column_privilege('authenticated', 'public.extension_commands', 'tenant_id', 'update')
          and not has_column_privilege('authenticated', 'public.extension_commands', 'kind', 'update')
          and not has_column_privilege('authenticated', 'public.extension_commands', 'hint', 'update'),
  'Người dùng chỉ được cập nhật cột trạng thái/kết quả, không đổi tenant/loại lệnh/nội dung yêu cầu');

select * from finish();
rollback;
