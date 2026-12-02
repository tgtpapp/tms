-- =====================================================================
-- Sửa 3 hàm còn dùng mã quyền cũ đã bỏ (sót từ migration 20261126xxxxx sau khi tách ô Xem/Thêm/Sửa/Xóa):
-- - public.paper_maker: staff.manage → staff.edit (người được sửa Lái xe & nhân viên lấy được người lập lý lịch).
-- - app.ask_desktop_pw: bỏ user.manage (mã đã bỏ), giữ user.edit.
-- - public.crew_report: bỏ trip.manage (mã đã bỏ), giữ trip.edit.
-- Chỉ thay chuỗi trong định nghĩa hàm hiện có; nếu không thay được thì dừng để khỏi ghi đè sai.
-- =====================================================================
do $$
declare
  d text;
  fn text;
  pairs text[][] := array[
    array['public.paper_maker(uuid)', $q$'staff.manage'$q$, $q$'staff.edit'$q$],
    array['app.ask_desktop_pw(uuid)', $q$'user.edit', 'user.manage'$q$, $q$'user.edit'$q$],
    array['public.crew_report(uuid,text,text)', $q$'trip.edit', 'trip.manage'$q$, $q$'trip.edit'$q$]
  ];
  i int;
begin
  for i in 1 .. array_length(pairs, 1) loop
    fn := pairs[i][1];
    d := pg_get_functiondef(fn::regprocedure);
    if position(pairs[i][2] in d) = 0 then
      raise exception 'Không tìm thấy mã quyền cũ trong %', fn;
    end if;
    d := replace(d, pairs[i][2], pairs[i][3]);
    execute d;
  end loop;
end $$;
