-- Kiểm thử quy tắc số lệnh vận chuyển theo mẫu của từng nhà xe (hàm thuần; không cần dữ liệu nhà xe).
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Mặc định = quy tắc cũ: giờ-ngày DDMMYYYY-3 số biển/LVC-hậu tố
select is(app.render_order_no('{gio}-{ngay}-{bien3}/LVC-{hau_to}', '2026-11-21 07:00:00+07', date '2026-11-21', '0123456', 2, 'TGTP', 'Asia/Ho_Chi_Minh'),
  '0700-21112026-456/LVC-TGTP', 'Mặc định: giờ, ngày 8 số, 3 số cuối biển');

-- Chưa có biển số (chuyến chưa xếp xe): bỏ dấu "-" thừa, giống lệnh cũ
select is(app.render_order_no('{gio}-{ngay}-{bien3}/LVC-{hau_to}', '2026-11-21 07:00:00+07', date '2026-11-21', '', 1, 'TGTP', 'Asia/Ho_Chi_Minh'),
  '0700-21112026/LVC-TGTP', 'Thiếu biển: không còn dấu "-" thừa');

-- Biến khác: ngày 6 số, số thứ tự trong ngày, số chữ số biển tùy chọn
select is(app.render_order_no('{ngay6}-{stt}/LVC-{hau_to}', '2026-11-21 07:00:00+07', date '2026-11-21', '', 7, 'TGTP', 'Asia/Ho_Chi_Minh'),
  '211126-007/LVC-TGTP', 'Ngày 6 số và số thứ tự 3 chữ số');
select is(app.render_order_no('{gio}{bien2}', '2026-11-21 07:00:00+07', date '2026-11-21', '0123456', 1, 'TGTP', 'Asia/Ho_Chi_Minh'),
  '070056', 'Hai số cuối biển xe');

-- Giờ theo múi giờ nhà xe: 23:30 giờ VN (16:30 UTC) vẫn là 2330
select is(app.render_order_no('{gio}', '2026-11-21 16:30:00+00', date '2026-11-21', '', 1, '', 'Asia/Ho_Chi_Minh'),
  '2330', 'Giờ theo múi giờ nhà xe');

-- Trùng số: thêm ".n" trước dấu "/" đầu tiên
select is(app.order_no_suffix('0700-21112026-456/LVC-TGTP', 2), '0700-21112026-456.2/LVC-TGTP', 'Trùng số thêm .2 trước /LVC');
select is(app.order_no_suffix('ABC', 3), 'ABC.3', 'Mẫu không có / thì thêm ở cuối');

-- Mẫu hợp lệ được nhận, mẫu sai bị từ chối
select is(app.check_order_rule('{gio}-{ngay}-{bien3}/LVC-{hau_to}'), '0700-21112026-789/LVC-TGTP', 'Mẫu mặc định hợp lệ (biển mẫu 0123456789)');
select is(app.check_order_rule('LT-{stt}-{ngay6}'), 'LT-001-211126', 'Mẫu tự do hợp lệ');
select throws_ok($$ select app.check_order_rule('abc') $$, '22023', null, 'Mẫu không có biến đổi theo chuyến: bị từ chối');
select throws_ok($$ select app.check_order_rule('{gio}-{xyz}') $$, '22023', null, 'Biến lạ: bị từ chối');
select throws_ok($$ select app.check_order_rule('{gio}-{ngay') $$, '22023', null, 'Dấu { thiếu }: bị từ chối');
select throws_ok($$ select app.check_order_rule('{gio}*{ngay}') $$, '22023', null, 'Ký tự lạ: bị từ chối');
select throws_ok($$ select app.check_order_rule('') $$, '22023', null, 'Mẫu rỗng: bị từ chối');
select throws_ok($$ select app.check_order_rule(repeat('a', 81) || '{gio}') $$, '22023', null, 'Mẫu quá dài: bị từ chối');

-- Biến {hh}: giờ 2 số (07), dùng khi nhà xe chọn giờ HH
select is(app.render_order_no('{hh}-{stt}/LVC-{hau_to}', '2026-11-21 07:45:00+07', date '2026-11-21', '', 1, 'TGTP', 'Asia/Ho_Chi_Minh'),
  '07-001/LVC-TGTP', 'Biến {hh} lấy giờ 2 số');
select is(app.check_order_rule('{hh}-{ngay}'), '07-21112026', 'Mẫu có {hh} hợp lệ');
select is(app.render_order_no('{gio}', '2026-11-21 07:45:00+07', date '2026-11-21', '', 1, '', 'Asia/Ho_Chi_Minh'),
  '0745', '{gio} vẫn là HHMM');
select throws_ok($$ select app.check_order_rule('{hhh}-{stt}') $$, '22023', null, 'Biến {hhh} sai: bị từ chối');

-- Biến {yymmdd}: ngày 6 số năm đầu (261121), ghép {hh} thành yymmddhh như tên tệp Lệnh đã quét
select is(app.render_order_no('{yymmdd}{hh}/LVC-{hau_to}', '2026-11-21 07:00:00+07', date '2026-11-21', '', 1, 'TGTP', 'Asia/Ho_Chi_Minh'),
  '26112107/LVC-TGTP', '{yymmdd}{hh} ra yymmddhh');
select is(app.check_order_rule('{yymmdd}{hh}/LVC-{hau_to}'), '26112107/LVC-TGTP', 'Mẫu {yymmdd}{hh} hợp lệ, xem trước 26112107/LVC-TGTP');
select is(app.render_order_no('{yymmdd}-{stt}/LVC-{hau_to}', '2026-11-21 07:00:00+07', date '2026-11-21', '', 7, 'TGTP', 'Asia/Ho_Chi_Minh'),
  '261121-007/LVC-TGTP', '{yymmdd} với số thứ tự');
select throws_ok($$ select app.check_order_rule('{yyyymmdd}{hh}') $$, '22023', null, 'Biến {yyyymmdd} không có: bị từ chối');

select * from finish();
rollback;
