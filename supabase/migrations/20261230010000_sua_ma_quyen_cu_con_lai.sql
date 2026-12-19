-- Sửa dứt điểm các hàm còn sót mã quyền cũ sau khi toàn bộ migration nền đã chạy.
-- Chạy cuối chuỗi migration để không bị migration cũ phía sau ghi đè định nghĩa đã sửa.
do $legacy_permissions$
declare
  d text;
  fn regprocedure;
  old_code text;
  new_code text;
  item record;
begin
  for item in
    select *
    from (values
      ('public.paper_maker(uuid)'::regprocedure, '''staff.manage''', '''staff.edit'''),
      ('app.ask_desktop_pw(uuid)'::regprocedure, '''user.edit'', ''user.manage''', '''user.edit'''),
      ('public.crew_report(uuid,text,text)'::regprocedure, '''trip.edit'', ''trip.manage''', '''trip.edit'''),
      ('public.assign_trip_multi(uuid,uuid,uuid[],uuid,text)'::regprocedure, '''trip.manage''', '''trip.edit''')
    ) as fixes(fn, old_code, new_code)
  loop
    d := pg_get_functiondef(item.fn);
    old_code := item.old_code;
    new_code := item.new_code;

    if position(old_code in d) > 0 then
      d := replace(d, old_code, new_code);
      execute d;
    end if;

    d := pg_get_functiondef(item.fn);
    if position(old_code in d) > 0 then
      raise exception 'Không loại bỏ được mã quyền cũ khỏi hàm %', item.fn;
    end if;
  end loop;
end
$legacy_permissions$;
