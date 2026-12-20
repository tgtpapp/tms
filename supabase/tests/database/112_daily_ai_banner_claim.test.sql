-- Khóa (lease) tạo banner AI hằng ngày: chỉ một lượt chạy tại một thời điểm, tối đa 3 lần/ngày,
-- và không được đụng vào bộ ảnh đã sẵn sàng. Đây là hàng đợi duy nhất bảo vệ quota Cloudflare.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ---------------------------------------------------------------- Quyền
select ok(has_function_privilege('service_role', 'public.svc_daily_ai_banner_claim(date)', 'execute'),
  'service_role lấy được khóa tạo banner');
select ok(not has_function_privilege('authenticated', 'public.svc_daily_ai_banner_claim(date)', 'execute'),
  'người dùng đăng nhập KHÔNG gọi được hàm lấy khóa');
select ok(not has_function_privilege('anon', 'public.svc_daily_ai_banner_claim(date)', 'execute'),
  'khách chưa đăng nhập cũng không gọi được');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000014a1","role":"authenticated"}';
select throws_ok($$ select public.svc_daily_ai_banner_claim(current_date) $$,
  '42501', null, 'Gọi trực tiếp bằng phiên người dùng bị từ chối');
reset role;

-- ---------------------------------------------------------------- Ngày đã qua
select set_config('t112.today', (now() at time zone 'Asia/Ho_Chi_Minh')::date::text, true);
select is(public.svc_daily_ai_banner_claim(current_setting('t112.today')::date - 1), null::uuid,
  'Không tạo banner cho ngày đã qua');
select is((select count(*)::int from public.daily_ai_banner_sets), 0, 'Ngày đã qua không tạo dòng nào');

-- ---------------------------------------------------------------- Lượt đầu
select set_config('t112.token1', coalesce(public.svc_daily_ai_banner_claim(current_setting('t112.today')::date)::text, ''), true);
select isnt(current_setting('t112.token1'), '', 'Lượt đầu lấy được khóa');
select is((select status from public.daily_ai_banner_sets where day = current_setting('t112.today')::date), 'generating',
  'Bộ ảnh chuyển sang trạng thái đang tạo');
select is((select attempts from public.daily_ai_banner_sets where day = current_setting('t112.today')::date), 1,
  'Đếm lượt bắt đầu từ 1');
select ok((select lease_until > now() from public.daily_ai_banner_sets where day = current_setting('t112.today')::date),
  'Có hạn khóa trong tương lai');

-- ---------------------------------------------------------------- Lượt thứ hai bị chặn khi khóa còn hiệu lực
select is(public.svc_daily_ai_banner_claim(current_setting('t112.today')::date), null::uuid,
  'Đang có lượt chạy thì lượt thứ hai bị chặn');
select is((select attempts from public.daily_ai_banner_sets where day = current_setting('t112.today')::date), 1,
  'Lượt bị chặn không tăng bộ đếm');

-- ---------------------------------------------------------------- Khóa hết hạn thì lấy lại được
update public.daily_ai_banner_sets set lease_until = now() - interval '1 minute'
where day = current_setting('t112.today')::date;
select set_config('t112.token2', coalesce(public.svc_daily_ai_banner_claim(current_setting('t112.today')::date)::text, ''), true);
select isnt(current_setting('t112.token2'), '', 'Khóa hết hạn thì lấy lại được');
select is((select attempts from public.daily_ai_banner_sets where day = current_setting('t112.today')::date), 2,
  'Lượt thử lại tăng bộ đếm lên 2');
select isnt(current_setting('t112.token2'), current_setting('t112.token1'), 'Mỗi lượt có khóa riêng (không dùng lại token cũ)');

-- ---------------------------------------------------------------- Chặn khi đã sẵn sàng
update public.daily_ai_banner_sets set status = 'ready', ready_at = now(), lease_until = null
 where day = current_setting('t112.today')::date;
select is(public.svc_daily_ai_banner_claim(current_setting('t112.today')::date), null::uuid,
  'Bộ ảnh đã sẵn sàng thì không tạo lại');

-- ---------------------------------------------------------------- Chặn khi hết 3 lượt
update public.daily_ai_banner_sets
   set status = 'failed', ready_at = null, attempts = 3, lease_until = now() - interval '1 minute', retry_after = null
 where day = current_setting('t112.today')::date;
select is(public.svc_daily_ai_banner_claim(current_setting('t112.today')::date), null::uuid,
  'Đã thử 3 lần thì dừng (không đốt thêm quota)');

-- ---------------------------------------------------------------- Chặn khi đang chờ thử lại
update public.daily_ai_banner_sets
   set attempts = 1, retry_after = now() + interval '10 minutes', lease_until = null
 where day = current_setting('t112.today')::date;
select is(public.svc_daily_ai_banner_claim(current_setting('t112.today')::date), null::uuid,
  'Đang trong thời gian chờ thử lại thì chưa lấy khóa');

select * from finish();
rollback;
