-- Banner AI hằng ngày: bảng cache dùng chung phải đóng kín với trình duyệt,
-- chỉ service_role làm việc, và CHỈ nhận URL ảnh từ miền wikimedia.org.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select has_table('public', 'ai_daily_banner_cache', 'Bảng cache banner được tạo');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.ai_daily_banner_cache'::regclass),
  'Bảng cache bật RLS'
);
select ok(not has_table_privilege('anon', 'public.ai_daily_banner_cache', 'SELECT'),
  'anon không đọc được metadata banner');
select ok(not has_table_privilege('authenticated', 'public.ai_daily_banner_cache', 'SELECT'),
  'authenticated không đọc trực tiếp bảng cache — mọi truy cập qua Edge Function');
select ok(has_table_privilege('service_role', 'public.ai_daily_banner_cache', 'SELECT'),
  'service_role đọc được cache');
select ok(has_table_privilege('service_role', 'public.ai_daily_banner_cache', 'INSERT'),
  'service_role tạo bản ghi cache');
select ok(has_table_privilege('service_role', 'public.ai_daily_banner_cache', 'DELETE'),
  'service_role dọn cache cũ');
select ok(not has_table_privilege('service_role', 'public.ai_daily_banner_cache', 'UPDATE'),
  'service_role không sửa bản ghi — bản ghi trong ngày là bất biến');

select throws_ok(
  $$ insert into public.ai_daily_banner_cache (day, image_url, page_url, image_title)
     values ('2099-01-01', 'https://evil.example/x.png', 'https://commons.wikimedia.org/wiki/X', 'X') $$,
  '23514', null, 'Chặn URL ảnh ngoài miền wikimedia.org');
select throws_ok(
  $$ insert into public.ai_daily_banner_cache (day, image_url, page_url, image_title)
     values ('2099-01-01', 'http://upload.wikimedia.org/x.png', 'https://commons.wikimedia.org/wiki/X', 'X') $$,
  '23514', null, 'Chặn URL ảnh không phải HTTPS');
select throws_ok(
  $$ insert into public.ai_daily_banner_cache (day, image_url, page_url, image_title)
     values ('2099-01-01', 'https://upload.wikimedia.org/x.png', 'https://evil.example/wiki/X', 'X') $$,
  '23514', null, 'Chặn trang nguồn ngoài Wikimedia Commons');

select lives_ok(
  $$ insert into public.ai_daily_banner_cache (day, image_url, page_url, image_title, artist, license)
     values ('2099-01-02', 'https://upload.wikimedia.org/wikipedia/commons/thumb/x.jpg', 'https://commons.wikimedia.org/wiki/X.jpg', 'X.jpg', 'Tác giả', 'CC BY-SA') $$,
  'Nhận URL ảnh Wikimedia hợp lệ');
select is(
  (select count(*) from public.ai_daily_banner_cache where day = '2099-01-02'),
  1::bigint, 'Bản ghi hợp lệ được lưu');

select * from finish();
rollback;
