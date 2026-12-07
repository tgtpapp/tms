-- =====================================================================
-- Số lệnh theo mẫu: thêm biến {yymmdd} (ngày 6 số kiểu năm đầu, vd 261121 = 21/11/2026).
-- Ghép với {hh} thành yymmddhh, vd mẫu {yymmdd}{hh}/LVC-{hau_to} → 26112107/LVC-TGTP.
-- Cùng kiểu với tên tệp Lệnh đã quét (yymmddhh/LVC-<hậu tố>).
-- Migration này thay thế (create or replace) 2 hàm của 20261210090000; lệnh cũ không đổi số.
-- =====================================================================

create or replace function app.render_order_no(p_tpl text, p_depart timestamptz, p_date date, p_digits text, p_stt int, p_suf text, p_tz text)
returns text
language plpgsql stable set search_path = ''
as $$
declare
  v text := p_tpl;
  n int;
begin
  v := replace(v, '{gio}', to_char(p_depart at time zone p_tz, 'HH24MI'));
  v := replace(v, '{hh}', to_char(p_depart at time zone p_tz, 'HH24'));
  v := replace(v, '{yymmdd}', to_char(p_date, 'YYMMDD'));
  v := replace(v, '{ngay}', to_char(p_date, 'DDMMYYYY'));
  v := replace(v, '{ngay6}', to_char(p_date, 'DDMMYY'));
  for n in 1..9 loop
    v := replace(v, '{bien' || n || '}', right(coalesce(p_digits, ''), n));
  end loop;
  v := replace(v, '{stt}', lpad(p_stt::text, 3, '0'));
  v := replace(v, '{hau_to}', coalesce(p_suf, ''));
  v := regexp_replace(v, '-+(/|$)', '\1', 'g');
  return v;
end;
$$;

create or replace function app.check_order_rule(p_tpl text)
returns text
language plpgsql stable set search_path = ''
as $$
declare
  v_rest text;
  v_sample text;
begin
  if p_tpl is null or length(trim(p_tpl)) = 0 or length(p_tpl) > 80 then
    raise exception 'Mẫu số lệnh: từ 1 đến 80 ký tự' using errcode = '22023';
  end if;
  if p_tpl !~ '^[A-Za-z0-9 _./{}-]+$' then
    raise exception 'Mẫu số lệnh chỉ dùng chữ, số, khoảng trắng và - _ / . ' using errcode = '22023';
  end if;
  v_rest := regexp_replace(p_tpl, '\{(gio|hh|ngay|ngay6|yymmdd|stt|hau_to|bien[1-9])\}', '', 'g');
  if v_rest ~ '[{}]' then
    raise exception 'Biến không đúng: dùng {gio} {hh} {yymmdd} {ngay} {ngay6} {bien1}…{bien9} {stt} {hau_to}' using errcode = '22023';
  end if;
  if p_tpl !~ '\{(gio|hh|ngay|ngay6|yymmdd|stt|bien[1-9])\}' then
    raise exception 'Mẫu phải có ít nhất một biến đổi theo chuyến: {gio}, {hh}, {yymmdd}, {ngay}, {bien3}, {stt}…' using errcode = '22023';
  end if;
  v_sample := app.render_order_no(p_tpl, '2026-11-21 07:00:00+07', date '2026-11-21', '0123456789', 1, 'TGTP', 'Asia/Ho_Chi_Minh');
  if v_sample is null or length(trim(v_sample)) = 0 then
    raise exception 'Mẫu số lệnh không tạo ra số hợp lệ' using errcode = '22023';
  end if;
  return v_sample;
end;
$$;
