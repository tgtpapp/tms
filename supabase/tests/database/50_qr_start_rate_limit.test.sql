begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

-- Dùng IP giả lập trong ngữ cảnh test PostgREST; production lấy header do Supabase Platform thiết lập.
select set_config('request.headers', '{"cf-connecting-ip":"198.51.100.77"}', true);
set local role anon;
select lives_ok($$ select public.qr_start('test-device-' || g::text) from generate_series(1, 10) g $$,
  'Cho phép tối đa 10 lần tạo QR trong 10 phút từ cùng IP');
select throws_ok($$ select public.qr_start('test-device-eleventh') $$, '53000',
  'Bạn tạo mã QR quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.',
  'Chặn lần tạo QR thứ 11 từ cùng IP');

select set_config('request.headers', '{"cf-connecting-ip":"198.51.100.78"}', true);
select lives_ok($$ select public.qr_start('another-ip') $$,
  'IP khác có bộ đếm độc lập');

select set_config('request.headers', '{}', true);
select throws_ok($$ select public.qr_start('missing-ip') $$, '42501',
  'Không xác định được địa chỉ kết nối, vui lòng thử lại',
  'Từ chối khi không có IP tin cậy');

reset role;
select is((select relrowsecurity from pg_class where oid = 'public.qr_start_attempts'::regclass), true,
  'Bảng giới hạn tần suất bật RLS');
select * from finish();
rollback;
