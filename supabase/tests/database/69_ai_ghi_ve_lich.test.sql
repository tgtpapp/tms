-- Kiểm thử ghi vé + lịch chạy do AI đọc: đúng nhà xe, mã vé TMS, ghế đã có người không ghi đè,
-- trạng thái đã thanh toán / cọc / giữ chỗ, không ghi sổ tiền, bảng so sánh lịch chạy, hoàn tác, nhật ký AI.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000a1b1', 'p2@test.local'),
  ('00000000-0000-0000-0000-00000000b1c1', 'ua2@test.local'),
  ('00000000-0000-0000-0000-00000000c1d1', 'ub2@test.local');
create schema t;
create table t.ids (k text primary key, v uuid not null);
grant usage on schema t to authenticated;
grant select on t.ids to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a1b1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-c', 'Nhà xe C') $$, 'Tạo nhà xe C');
select lives_ok($$ select public.create_tenant('nha-xe-d', 'Nhà xe D') $$, 'Tạo nhà xe D');
reset role;
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-00000000b1c1', (select id from public.tenants where code = 'nha-xe-c'), '0910000001', 'Chủ C', 'owner') $$, 'Chủ C');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-00000000c1d1', (select id from public.tenants where code = 'nha-xe-d'), '0910000003', 'Chủ D', 'owner') $$, 'Chủ D');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b1c1","role":"authenticated"}';
select lives_ok($$ insert into public.stops (code, name, kind) values ('BXBH', 'Bến xe Biên Hòa', 'ben_xe'), ('BR', 'Bà Rịa', 'diem_don_tra'), ('BXVT', 'BX Vũng Tàu', 'ben_xe') $$, 'Điểm');
select lives_ok($$ insert into public.routes (code, name, name_ve) values ('BH-VT', 'Biên Hòa - Vũng Tàu', 'Vũng Tàu - Biên Hòa') $$, 'Tuyến');
select lives_ok($$ select public.set_route_stops((select id from public.routes), jsonb_build_array(
  jsonb_build_object('stop_id', (select id from public.stops where code = 'BXBH'), 'minutes_from_start', 0),
  jsonb_build_object('stop_id', (select id from public.stops where code = 'BR'), 'minutes_from_start', 60),
  jsonb_build_object('stop_id', (select id from public.stops where code = 'BXVT'), 'minutes_from_start', 90))) $$, 'Điểm dừng');
select lives_ok($$ select public.save_fare_table(null, (select id from public.routes), app.local_today(), null, null, jsonb_build_array(
  jsonb_build_object('from', '', 'to', '', 'price', 150000))) $$, 'Bảng giá');
select lives_ok($$ insert into public.vehicle_types (code, name, reg_seats) values ('G4', 'Xe 4 ghế', 4) $$, 'Loại xe');
select lives_ok($$ select public.set_seat_layout((select id from public.vehicle_types), 2, 2, jsonb_build_array(
  jsonb_build_object('label', 'A01', 'deck', 1, 'row', 1, 'col', 1, 'kind', 'ghe'),
  jsonb_build_object('label', 'A02', 'deck', 1, 'row', 2, 'col', 1, 'kind', 'ghe'),
  jsonb_build_object('label', 'B01', 'deck', 1, 'row', 1, 'col', 2, 'kind', 'ghe'),
  jsonb_build_object('label', 'B02', 'deck', 1, 'row', 2, 'col', 2, 'kind', 'ghe'))) $$, 'Sơ đồ 4 ghế');
reset role;
insert into t.ids select 'VT', id from public.vehicle_types;

-- ================================================================ nhà xe D không ghi được vào tuyến của C
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000c1d1","role":"authenticated"}';
select is(public.ai_schedule_preview(jsonb_build_array(
  jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00'))) -> 0 ->> 'ly_do',
  'Không có tuyến này trong TMS', 'Nhà xe D không thấy tuyến của C');
select is(jsonb_array_length(public.ai_apply('[]', jsonb_build_array(
  jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:30'))) -> 'lich' -> 'loi'), 1,
  'Tuyến của C không ghi được vào nhà xe D');

-- ================================================================ chủ C: xem trước lịch rồi ghi
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b1c1","role":"authenticated"}';
select is(public.ai_schedule_preview(jsonb_build_array(
  jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00'))) -> 0 ->> 'trang_thai',
  'moi', 'Chưa có chuyến: bảng so sánh ghi mới');
select is(public.ai_schedule_preview(jsonb_build_array(
  jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Vũng Tàu - Biên Hòa', 'gio', '06:00'))) -> 0 ->> 'direction',
  've', 'Nhận tuyến theo chiều về');

create temp table res as select public.ai_apply(jsonb_build_array(
    jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00', 'ten', 'Khách Một',
                       'sdt', '0901 111 111', 'ghe', 'A1', 'trang_thai', 'da_tt', 'don', 'VP Cty', 'tra', 'Bà Rịa'),
    jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00', 'ten', 'Khách Hai',
                       'sdt', '0902222222', 'ghe', 'A02', 'trang_thai', 'coc', 'coc', '50000'),
    jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00', 'ten', 'Khách Ba',
                       'sdt', '0903333333', 'ghe', 'B1', 'trang_thai', 'giu_cho'),
    jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00', 'ten', 'Khách Bốn',
                       'sdt', '090444444', 'ghe', 'B02', 'trang_thai', 'da_tt'),
    jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00', 'ten', 'Khách Năm',
                       'sdt', '0905555555', 'ghe', 'A01', 'trang_thai', 'da_tt'),
    jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00', 'ten', 'Khách Sáu',
                       'sdt', '0906666666', 'ghe', 'Z9', 'trang_thai', 'da_tt'),
    jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00', 'ten', 'Khách Bảy',
                       'sdt', '0907777777', 'ghe', 'B02', 'trang_thai', 'coc'),
    jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '07:00', 'ten', 'Khách Tám',
                       'sdt', '0909999999', 'ghe', 'A01', 'trang_thai', 'da_tt')),
  jsonb_build_array(jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00', 'loai_xe', 'Xe 4 ghế'))) as r;
select is((select r -> 'lich' ->> 'moi' from res), '1', 'Thêm 1 chuyến còn thiếu');
select is((select r -> 've' ->> 'saved' from res), '3', 'Ghi 3 vé');
select is(jsonb_array_length((select r -> 've' -> 'loi' from res)), 5, 'Báo lại 5 dòng vé chưa ghi được');
select ok((select r -> 've' -> 'loi' from res)::text like '%Ghế đã có người, không ghi đè%', 'Ghế trùng: báo ghế đã có người');
select ok((select r -> 've' -> 'loi' from res)::text like '%Số điện thoại phải gồm 10 số%', 'SĐT sai: báo lại');
select ok((select r -> 've' -> 'loi' from res)::text like '%Ghế không có trên sơ đồ%', 'Ghế lạ: báo lại');
select ok((select r -> 've' -> 'loi' from res)::text like '%Thiếu số tiền cọc%', 'Cọc thiếu số tiền: báo lại');
select ok((select r -> 've' -> 'loi' from res)::text like '%Không có chuyến%', 'Chưa có chuyến 07:00: báo lại, không tự tạo chuyến');

reset role;
select is((select count(*)::int from public.trips), 1, 'Đúng 1 chuyến mới');
select is((select vehicle_type_id from public.trips), (select v from t.ids where k = 'VT'), 'Chuyến có sơ đồ ghế theo loại xe');
select is((select string_agg(seat_label || ':' || status || ':' || deposit, ',' order by seat_label) from public.seat_inventory),
  'A01:da_tt:0,A02:coc:50000,B01:giu_cho:0', 'Đã thanh toán / cọc (có tiền cọc) / giữ chỗ');
select is((select count(*)::int from public.ledger_transactions), 0, 'Không ghi tiền vào sổ');
select is((select count(*)::int from public.seat_inventory where hold_until is not null), 0, 'Cọc / giữ chỗ giữ tới giờ chạy, không tự nhả');
select is((select count(*)::int from public.bookings where code ~ '^[A-Z0-9]{6}$'), 3, 'Mã vé là mã TMS');
select is((select customer_phone from public.bookings where customer_name = 'Khách Một'), '0901111111', 'SĐT chỉ giữ chữ số');
select is((select pickup_note from public.seat_inventory where seat_label = 'A01'), 'VP Cty', 'Điểm đón ghi vào vé');
select is((select to_stop_id from public.seat_inventory where seat_label = 'A01'),
  (select id from public.stops where code = 'BR'), 'Điểm trả theo tên "Bà Rịa"');
select is((select to_stop_id from public.seat_inventory where seat_label = 'A02'),
  (select id from public.stops where code = 'BXVT'), 'Không có điểm trả: trả cuối tuyến');
select is((select count(*)::int from public.ai_actions where kind = 'ca_hai' and created_by = '00000000-0000-0000-0000-00000000b1c1'), 1,
  'Nhật ký thao tác AI ghi lần ghi vé + lịch');

-- ================================================================ ghế đã có người không ghi đè
insert into t.ids select 'A1', (select (r ->> 'action_id')::uuid from res);
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b1c1","role":"authenticated"}';
select is(jsonb_array_length(public.ai_apply(jsonb_build_array(
  jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00', 'ghe', 'A2', 'trang_thai', 'giu_cho',
                     'sdt', '0908888888')), '[]') -> 've' -> 'loi'), 1, 'Vé cọc đang giữ ghế: không ghi đè, báo lại');
select is(public.ai_schedule_preview(jsonb_build_array(
  jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00'))) -> 0 ->> 'trang_thai',
  'co', 'Đã có chuyến trong lịch: bảng so sánh ghi đã có sẵn');
select is(public.ai_apply('[]', jsonb_build_array(
  jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00', 'loai_xe', 'Xe 4 ghế'))) -> 'lich' ->> 'cap_nhat',
  '0', 'Chuyến đã có sơ đồ ghế: giữ nguyên');

-- Hoàn tác đúng lần ghi đầu: khách đã lên xe (việc xảy ra sau khi ghi) → báo lại, không xóa gì
select lives_ok($$ select public.set_boarded((select id from public.seat_inventory where seat_label = 'A01'), true) $$,
  'Đánh dấu khách đã lên xe');
select throws_ok(format($$ select public.ai_undo(%L) $$, (select v from t.ids where k = 'A1')), '22023', null,
  'Hoàn tác: khách đã lên xe thì báo lại, không xóa');
select lives_ok($$ select public.set_boarded((select id from public.seat_inventory where seat_label = 'A01'), false) $$,
  'Bỏ đánh dấu đã lên xe');
reset role;
select is((select count(*)::int from public.trips), 1, 'Hoàn tác bị chặn: chuyến giữ nguyên');
select is((select count(*)::int from public.seat_inventory), 3, 'Hoàn tác bị chặn: vé giữ nguyên');
select is((select count(*)::int from public.ai_actions where reverted_at is not null), 0, 'Hoàn tác bị chặn: không đánh dấu đã hoàn tác');

-- ================================================================ Hoàn tác lần ghi vé chưa thu tiền
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b1c1","role":"authenticated"}';
create temp table res3 as select public.ai_apply(jsonb_build_array(
  jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00', 'ghe', 'B2',
                     'trang_thai', 'giu_cho', 'sdt', '0901234567')), '[]') as r;
select is((select r -> 've' ->> 'saved' from res3), '1', 'Ghi vé giữ chỗ cho khách mới');
select is((select count(*)::int from public.seat_inventory where status = 'giu_cho'), 2, 'Ghế B02 giữ chỗ cho khách mới');
select lives_ok(format($$ select public.ai_undo(%L) $$, (select r ->> 'action_id' from res3)), 'Hoàn tác lần ghi vé vừa rồi');
reset role;
select is((select count(*)::int from public.seat_inventory where status = 'giu_cho'), 1, 'Hoàn tác: xóa vé vừa ghi, vé cũ giữ nguyên');
select is((select count(*)::int from public.bookings where customer_phone = '0901234567'), 0, 'Hoàn tác: xóa cả đơn vé không còn ghế');
select is((select count(*)::int from public.ai_actions where reverted_at is not null), 1, 'Hoàn tác: nhật ký AI ghi nhận');

-- ================================================================ vé đã thu tiền thì Hoàn tác báo lại
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b1c1","role":"authenticated"}';
create temp table res2 as select public.ai_apply(jsonb_build_array(
  jsonb_build_object('ngay', app.local_today() + 1, 'tuyen', 'Biên Hòa - Vũng Tàu', 'gio', '06:00', 'ghe', 'B2',
                     'trang_thai', 'giu_cho', 'sdt', '0901234568')), '[]') as r;
select is((select r -> 've' ->> 'saved' from res2), '1', 'Ghi vé giữ chỗ thứ hai vào ghế vừa hoàn tác');
select is(public.pay_booking((select booking_id from public.seat_inventory where seat_label = 'B02' and status = 'giu_cho'), null, 'tien_mat'), 150000::bigint,
  'Thu tiền vé giữ chỗ: ghi đủ tiền vé');
select throws_ok(format($$ select public.ai_undo(%L) $$, (select r ->> 'action_id' from res2)), '22023', null,
  'Vé đã thu tiền thật: Hoàn tác báo lại, không xóa');
reset role;
select is((select count(*)::int from public.ledger_transactions), 1, 'Thu tiền ghi đúng 1 bút toán');
select is((select count(*)::int from public.seat_inventory where status = 'da_tt'), 2, 'Vé đã thu tiền vẫn còn (vé đầu + vé vừa thu)');

-- ================================================================ vé cọc: thu nốt chỉ ghi phần còn lại
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b1c1","role":"authenticated"}';
select is(public.pay_booking((select booking_id from public.seat_inventory where seat_label = 'A02'),
  array[(select id from public.seat_inventory where seat_label = 'A02')], 'tien_mat'), 100000::bigint,
  'Vé cọc 50.000: thu nốt đúng 100.000, không thu lại tiền cọc');
reset role;
select is((select status from public.seat_inventory where seat_label = 'A02'), 'da_tt', 'Vé cọc đã thu nốt → đã thanh toán');

-- ================================================================ nhật ký thao tác AI giữ 90 ngày
insert into public.ai_actions (tenant_id, kind, summary, created_at)
values ((select id from public.tenants where code = 'nha-xe-c'), 've', 'cũ', now() - interval '200 days');
select ok(app.svc_purge_audit() >= 1, 'Dọn nhật ký: xóa thao tác AI cũ hơn 90 ngày');
select is((select count(*)::int from public.ai_actions where tenant_id = (select id from public.tenants where code = 'nha-xe-c')), 5,
  'Nhật ký 90 ngày: giữ các lần ghi gần đây, xóa bản ghi 200 ngày');

select * from finish();
rollback;
