-- Kiểm thử: lịch sử AI Studio (tạo ảnh Nano Banana) tách riêng từng nhà xe.
-- - Ghi CHỈ do service_role (Edge Function ai-studio); trình duyệt không được thêm/sửa/xóa.
-- - Người có quyền ai.use của ĐÚNG nhà xe mới đọc được lịch sử; nhà xe khác không thấy.
-- - Lái xe thường (không ai.use) không thấy gì.
-- - Ràng buộc dữ liệu: kind/aspect/tỷ lệ khung/đường dẫn kết quả phải đúng thư mục nhà xe.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000b5', 'lx@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'ub@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'nha-xe-a'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b5', (select id from public.tenants where code = 'nha-xe-a'), '0900000005', 'Lái A', 'driver') $$, 'Lái xe A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'nha-xe-b'), '0900000009', 'Chủ B', 'owner') $$, 'Chủ B');

-- Edge Function ai-studio ghi lịch sử bằng service_role (mô phỏng đúng luồng thật).
reset role;
insert into public.ai_studio_creations (tenant_id, created_by, kind, aspect, prompt, reference_asset_ids, provider, model, status, failure_reason, output_path, output_mime, output_bytes)
values
  ((select id from public.tenants where code = 'nha-xe-a'), '00000000-0000-0000-0000-0000000000b1',
   'tao_moi', '16:9', 'nền quảng cáo tông xanh dương', '{}',
   'gemini', 'gemini-2.5-flash-image', 'done',
   null,
   (select id from public.tenants where code = 'nha-xe-a')::text || '/ai-studio/20261217-000001.png', 'image/png', 204800),
  ((select id from public.tenants where code = 'nha-xe-a'), '00000000-0000-0000-0000-0000000000b1',
   'chinh_sua', '4:3', 'làm sáng ảnh xe', '{}',
   'gemini', 'gemini-2.5-flash-image', 'failed',
   'Hết hạn mức của nhà cung cấp AI (quota).',
   null, null, null),
  ((select id from public.tenants where code = 'nha-xe-b'), '00000000-0000-0000-0000-0000000000c1',
   'tao_moi', '1:1', 'nền bến xe hoàng hôn', '{}',
   'gemini', 'gemini-2.5-flash-image', 'done',
   null,
   (select id from public.tenants where code = 'nha-xe-b')::text || '/ai-studio/20261217-000002.png', 'image/png', 102400);

-- Chủ nhà xe A (có ai.use): thấy đúng lịch sử nhà xe mình, không thấy của nhà xe B.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.ai_studio_creations), 2, 'Chủ A chỉ thấy 2 dòng lịch sử của nhà xe A');
select is((select count(*)::int from public.ai_studio_creations
           where tenant_id = (select id from public.tenants where code = 'nha-xe-b')), 0,
  'Chủ A không thấy dòng nào của nhà xe B');
select is((select count(*)::int from public.ai_studio_creations where status = 'failed'), 1, 'Chủ A thấy dòng thất bại của nhà xe mình');
select is((select bool_and(provider = 'gemini') from public.ai_studio_creations), true, 'Mọi dòng đều ghi rõ nhà cung cấp');
select is((select bool_and(position('/ai-studio/' in output_path) > 0) from public.ai_studio_creations where output_path is not null),
  true, 'Đường dẫn kết quả nằm trong thư mục ai-studio của nhà xe');

-- Super Admin (platform admin, không thuộc nhà xe nào) KHÔNG được mặc định xem lịch sử AI của nhà xe.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is((select count(*)::int from public.ai_studio_creations), 0, 'Super Admin không thấy dòng lịch sử AI Studio nào của nhà xe');

-- Chủ nhà xe B (có ai.use) chỉ thấy đúng 1 dòng của nhà xe B, không thấy dữ liệu nhà xe A.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.ai_studio_creations), 1, 'Chủ B chỉ thấy 1 dòng lịch sử của nhà xe B');
select is((select count(*)::int from public.ai_studio_creations
           where tenant_id = (select id from public.tenants where code = 'nha-xe-a')), 0,
  'Chủ B không thấy dòng nào của nhà xe A');

-- Lái xe thường (không ai.use): không thấy dòng nào.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b5","role":"authenticated"}';
select is((select count(*)::int from public.ai_studio_creations), 0, 'Lái xe không thấy lịch sử AI Studio');

-- Trình duyệt KHÔNG được ghi: không có grant insert/update/delete cho authenticated.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok($$
  insert into public.ai_studio_creations (tenant_id, kind, aspect, prompt, provider, model, status, output_path, output_mime, output_bytes)
  values ((select id from public.tenants where code = 'nha-xe-a'), 'tao_moi', '16:9', 'giả từ trình duyệt', 'gemini', 'gemini-2.5-flash-image', 'done',
          (select id from public.tenants where code = 'nha-xe-a')::text || '/ai-studio/hack.png', 'image/png', 100)
$$, '42501', null, 'Trình duyệt không tự thêm được lịch sử');
select throws_ok($$
  update public.ai_studio_creations set saved_to_library = true
$$, '42501', null, 'Trình duyệt không tự sửa được lịch sử');
select throws_ok($$
  delete from public.ai_studio_creations
$$, '42501', null, 'Trình duyệt không tự xóa được lịch sử');

-- Ràng buộc dữ liệu phía máy chủ (ghi qua service_role như Edge Function).
reset role;
select throws_ok($$
  insert into public.ai_studio_creations (tenant_id, kind, aspect, prompt, provider, model, status, output_path, output_mime, output_bytes)
  values ((select id from public.tenants where code = 'nha-xe-a'), 'tao_lung', '16:9', 'x', 'gemini', 'm', 'done',
          (select id from public.tenants where code = 'nha-xe-a')::text || '/ai-studio/a.png', 'image/png', 100)
$$, '23514', null, 'Chỉ nhận kind tao_moi / chinh_sua');
select throws_ok($$
  insert into public.ai_studio_creations (tenant_id, kind, aspect, prompt, provider, model, status, output_path, output_mime, output_bytes)
  values ((select id from public.tenants where code = 'nha-xe-a'), 'tao_moi', '21:9', 'x', 'gemini', 'm', 'done',
          (select id from public.tenants where code = 'nha-xe-a')::text || '/ai-studio/a.png', 'image/png', 100)
$$, '23514', null, 'Chỉ nhận các tỷ lệ khung đã định nghĩa');
select throws_ok($$
  insert into public.ai_studio_creations (tenant_id, kind, aspect, prompt, provider, model, status, output_path, output_mime, output_bytes)
  values ((select id from public.tenants where code = 'nha-xe-a'), 'tao_moi', '16:9', 'x', 'gemini', 'm', 'done',
          'nha-xe-khac/ai-studio/a.png', 'image/png', 100)
$$, '23514', null, 'Đường dẫn kết quả phải bắt đầu bằng tenant_id');
select throws_ok($$
  insert into public.ai_studio_creations (tenant_id, kind, aspect, prompt, provider, model, status, output_path, output_mime, output_bytes)
  values ((select id from public.tenants where code = 'nha-xe-a'), 'tao_moi', '16:9', 'x', 'gemini', 'm', 'done',
          (select id from public.tenants where code = 'nha-xe-a')::text || '/2026/khac.png', 'image/png', 100)
$$, '23514', null, 'Đường dẫn kết quả phải nằm trong thư mục ai-studio');
select throws_ok($$
  insert into public.ai_studio_creations (tenant_id, kind, aspect, prompt, provider, model, status)
  values ((select id from public.tenants where code = 'nha-xe-a'), 'tao_moi', '16:9', 'x', 'gemini', 'm', 'done')
$$, '23514', null, 'Trạng thái done bắt buộc có đường dẫn kết quả');
select throws_ok($$
  insert into public.ai_studio_creations (tenant_id, kind, aspect, prompt, provider, model, status)
  values ((select id from public.tenants where code = 'nha-xe-a'), 'tao_moi', '16:9', 'x', 'gemini', 'm', 'failed')
$$, '23514', null, 'Trạng thái failed bắt buộc có lý do thất bại');
select throws_ok($$
  insert into public.ai_studio_creations (tenant_id, kind, aspect, prompt, provider, model, status, failure_reason, output_path, output_mime, output_bytes)
  values ((select id from public.tenants where code = 'nha-xe-a'), 'tao_moi', '16:9', 'x', 'gemini', 'm', 'failed', 'lỗi',
          (select id from public.tenants where code = 'nha-xe-a')::text || '/ai-studio/a.png', 'image/png', 100)
$$, '23514', null, 'Trạng thái failed không được có đường dẫn kết quả');

-- service_role vẫn sửa được (đánh dấu đã lưu vào thư viện như Edge Function làm).
select lives_ok($$
  update public.ai_studio_creations set saved_to_library = true
  where tenant_id = (select id from public.tenants where code = 'nha-xe-a') and status = 'done'
$$, 'service_role đánh dấu ảnh đã vào thư viện');
select is((select count(*)::int from public.ai_studio_creations where saved_to_library), 1,
  'Đúng 1 dòng được đánh dấu đã lưu vào thư viện');

select * from finish();
rollback;
