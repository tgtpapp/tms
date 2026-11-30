-- Fanpage: quyền ghi qua RPC, cách ly nhà xe, mã truy cập không ra trình duyệt, khử trùng tin nhắn, bộ câu mẫu.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'lx@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'ub@test.local');

create schema t;
create table t.ids (k text primary key, v uuid not null);
grant usage on schema t to authenticated;
grant select on t.ids to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;
insert into t.ids select 'A', id from public.tenants where code = 'nha-xe-a';
insert into t.ids select 'B', id from public.tenants where code = 'nha-xe-b';
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select v from t.ids where k = 'A'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b2', (select v from t.ids where k = 'A'), '0900000002', 'Lái A', 'driver') $$, 'Lái xe A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select v from t.ids where k = 'B'), '0900000003', 'Chủ B', 'owner') $$, 'Chủ B');

-- Ảnh quảng bá của A và B (bảng file_store, do quản trị hệ thống tạo như khi tải ảnh lên)
insert into public.file_store (tenant_id, name, drive_id)
  values ((select v from t.ids where k = 'A'), (select v from t.ids where k = 'A')::text || '/quang_ba/a1.jpg', 'da1');
insert into public.file_store (tenant_id, name, drive_id)
  values ((select v from t.ids where k = 'B'), (select v from t.ids where k = 'B')::text || '/quang_ba/b1.jpg', 'db1');

-- Chủ A: soạn bài, duyệt bài
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is((select public.fanpage_status() ->> 'connected'), 'false', 'Chủ A thấy trạng thái: chưa kết nối');
select lives_ok($$ select public.set_fanpage_post(null, 'Bài tuần: Dĩ An – Đà Lạt từ 150.000đ', array[(select v from t.ids where k = 'A')::text || '/quang_ba/a1.jpg'], now() + interval '1 day', false) $$, 'Chủ A soạn bài nháp');
select is((select status from public.fanpage_posts limit 1), 'nhap', 'Bài mới là nháp');
select throws_ok($$ select public.set_fanpage_post(null, 'Bài dùng ảnh nhà xe B', array[(select v from t.ids where k = 'B')::text || '/quang_ba/b1.jpg'], now(), false) $$, '22023', 'Ảnh không có trong thư viện quảng bá của nhà xe', 'Không dùng được ảnh của nhà xe khác');
select throws_ok($$ select public.set_fanpage_post(null, 'Bốn ảnh', array['a/quang_ba/1.jpg','a/quang_ba/2.jpg','a/quang_ba/3.jpg','a/quang_ba/4.jpg'], now(), false) $$, '22023', 'Tối đa 3 ảnh mỗi bài', 'Tối đa 3 ảnh mỗi bài');
select throws_ok($$ select public.set_fanpage_post(null, '   ', '{}', now(), false) $$, '22023', 'Nội dung bài phải từ 1 đến 2000 ký tự', 'Bài rỗng bị từ chối');
select lives_ok($$ select public.set_fanpage_post((select id from public.fanpage_posts limit 1), 'Bài tuần đã duyệt', array[(select v from t.ids where k = 'A')::text || '/quang_ba/a1.jpg'], now() + interval '1 day', true) $$, 'Chủ A duyệt bài');
select is((select status from public.fanpage_posts limit 1), 'da_duyet', 'Bài đã duyệt chờ đăng');
select is((select approved_by from public.fanpage_posts limit 1), '00000000-0000-0000-0000-0000000000b1'::uuid, 'Ghi người duyệt');

-- Câu mẫu: lưu, rồi sửa đúng dòng (không tạo trùng)
select lives_ok($$ select public.set_fanpage_qa(null, 'Giá vé bao nhiêu?', 'Từ 150.000đ', 'da_duyet') $$, 'Lưu câu mẫu');
select lives_ok($$ select public.set_fanpage_qa(null, 'giá vé bao nhiêu', 'Từ 160.000đ', 'da_duyet') $$, 'Lưu lại câu hỏi cùng ý (không tạo trùng)');
select is((select count(*)::int from public.fanpage_qa), 1, 'Chỉ có 1 câu mẫu cho cùng một câu hỏi');
select is((select question_key from public.fanpage_qa), 'giá vé bao nhiêu', 'Khóa so khớp chuẩn hóa');
select throws_ok($$ select public.set_fanpage_qa(null, 'x', 'y', 'xoa') $$, '22023', 'Trạng thái không hợp lệ', 'Trạng thái câu mẫu lạ bị từ chối');

-- Hộp thư: nhận tin, chống nhận trùng, trả lời
reset role;
insert into public.fanpage_inbox (tenant_id, channel, ext_id, thread_id, sender_name, message)
  values ((select v from t.ids where k = 'A'), 'tin_nhan', 'mid.1', 'psid1', 'Khách 1', 'Giá vé Dĩ An đi Đà Lạt bao nhiêu');
insert into public.fanpage_inbox (tenant_id, channel, ext_id, message)
  values ((select v from t.ids where k = 'B'), 'tin_nhan', 'mid.1', 'tin nhà xe B cùng mã tin');
select throws_ok($$ insert into public.fanpage_inbox (tenant_id, channel, ext_id, message) values ((select v from t.ids where k = 'A'), 'tin_nhan', 'mid.1', 'nhận trùng') $$, '23505', null, 'Tin trùng trong cùng nhà xe bị chặn');
select is((select count(*)::int from public.fanpage_inbox), 2, 'Mỗi nhà xe đúng 1 tin mã mid.1 (riêng nhau)');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.fanpage_inbox), 1, 'Chủ A chỉ thấy tin của nhà xe A');
select lives_ok($$ select public.queue_fanpage_reply((select id from public.fanpage_inbox limit 1), 'Dạ từ 150.000đ ạ') $$, 'Chủ A trả lời tin');
select is((select state from public.fanpage_inbox limit 1), 'cho_gui', 'Tin chuyển sang chờ gửi');
select throws_ok($$ select public.skip_fanpage_inbox((select id from public.fanpage_inbox limit 1)) $$, '22023', 'Không bỏ qua được tin này', 'Đã xếp gửi thì không bỏ qua được');
select lives_ok($$ select public.set_fanpage_qa(null, 'Hotline của nhà xe là gì', 'Gọi 0901 234 567', 'da_duyet') $$, 'Lưu câu trả lời đã duyệt thành câu mẫu');
select throws_ok($$ select public.queue_fanpage_reply((select id from public.fanpage_inbox limit 1), '') $$, '22023', 'Nội dung trả lời phải từ 1 đến 2000 ký tự', 'Trả lời rỗng bị từ chối');

-- Lái xe: không thấy và không sửa được gì của Fanpage
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select is((select public.fanpage_status()), null::jsonb, 'Lái xe không xem được trạng thái Fanpage');
select is((select count(*)::int from public.fanpage_posts), 0, 'Lái xe không thấy bài Fanpage');
select is((select count(*)::int from public.fanpage_inbox), 0, 'Lái xe không thấy tin nhắn khách');
select is((select count(*)::int from public.fanpage_qa), 0, 'Lái xe không thấy câu mẫu');
select throws_ok($$ select public.set_fanpage_post(null, 'Lái xe đăng bài', '{}', now(), true) $$, '42501', 'Không có quyền sửa fanpage', 'Lái xe không soạn được bài');

-- Chủ B: không thấy dữ liệu nhà xe A
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.fanpage_posts), 0, 'Nhà xe B không thấy bài của nhà xe A');
select is((select count(*)::int from public.fanpage_qa), 0, 'Nhà xe B không thấy câu mẫu của nhà xe A');
select is((select count(*)::int from public.fanpage_inbox), 1, 'Nhà xe B chỉ thấy tin của nhà xe B');
select throws_ok($$ select public.skip_fanpage_post((select id from public.fanpage_posts limit 1)) $$, '22023', 'Không bỏ qua được bài này', 'Nhà xe B không bỏ qua được bài nhà xe A');
select throws_ok($$ insert into public.fanpage_posts (tenant_id, content, scheduled_for) values ((select v from t.ids where k = 'A'), 'chèn trực tiếp', now()) $$, '42501', null, 'Trình duyệt không ghi trực tiếp bảng bài đăng');
select throws_ok($$ insert into public.fanpage_inbox (tenant_id, channel, ext_id, message) values ((select v from t.ids where k = 'B'), 'tin_nhan', 'mid.x', 'chèn trực tiếp') $$, '42501', null, 'Trình duyệt không ghi trực tiếp hộp thư');
select throws_ok($$ select * from public.fanpage_connections $$, '42501', null, 'Trình duyệt không đọc được mã truy cập Fanpage');
select throws_ok($$ select app.svc_fanpage_tick() $$, '42501', null, 'Trình duyệt không gọi được việc nền');

-- Tin của nhà xe B không được gắn câu mẫu của nhà xe A (khóa ngoại kép)
reset role;
select throws_ok($$ insert into public.fanpage_inbox (tenant_id, channel, ext_id, message, qa_id) values ((select v from t.ids where k = 'B'), 'binh_luan', 'c.9', 'hỏi', (select id from public.fanpage_qa where tenant_id = (select v from t.ids where k = 'A') limit 1)) $$, '23503', null, 'Không gắn câu mẫu của nhà xe khác');

-- Kết nối (chỉ service_role): không lộ ra trình duyệt
insert into public.fanpage_connections (tenant_id, page_id, page_name, page_token)
  values ((select v from t.ids where k = 'A'), '123456789', 'Nhà xe A', 'TOKEN-MAU-KHONG-LO');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok($$ select page_token from public.fanpage_connections $$, '42501', null, 'Chủ A không đọc được mã truy cập Fanpage');
select is((select public.fanpage_status() ->> 'connected'), 'true', 'Chủ A thấy đã kết nối');
select is((select public.fanpage_status() ->> 'page_name'), 'Nhà xe A', 'Trạng thái chỉ có tên Fanpage');
select is((select public.fanpage_status()::text like '%TOKEN%'), false, 'Trạng thái không chứa mã truy cập');
reset role;

-- Việc nền: không có cấu hình thì không làm gì
select lives_ok($$ select app.svc_fanpage_purge() $$, 'Dọn dữ liệu cũ chạy được');
select lives_ok($$ select app.svc_fanpage_tick() $$, 'Chưa cấu hình cron thì không lỗi');

select * from finish();
rollback;
