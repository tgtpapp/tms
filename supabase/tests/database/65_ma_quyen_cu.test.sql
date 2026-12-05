-- Kiểm thử: không hàm nào trong public / app còn dùng mã quyền cũ đã bỏ (sau khi tách ô Xem / Thêm / Sửa / Xóa).
-- Chặn mã cũ quay lại qua các migration sau này (paper_maker, ask_desktop_pw, crew_report đã từng sót).
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select is(
  (select count(*)::int
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app')
      and p.prosrc ~ '(ticket\.sell|parcel\.manage|trip\.manage|route\.manage|fare\.manage|vehicle\.manage|staff\.manage|salary\.manage|doc\.manage|archive\.manage|branch\.manage|office\.manage|user\.read|user\.manage|role\.manage|settings\.manage|audit\.read)'),
  0,
  'Không hàm nào còn mã quyền cũ'
);

-- hàm mới của khung nhắn tin AI phải dùng mã quyền mới (sell.* / trip.*)
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app') and p.proname in ('ai_apply', 'ai_undo', 'ai_schedule_preview', 'ai_find_routes', 'ai_route_key', 'ai_route_swap')
      and p.prosrc ~ '(ticket\.sell|trip\.manage|sell\.add|trip\.edit)'),
  0,
  'Hàm khung nhắn tin AI dùng đúng mã quyền mới'
);

select * from finish();
rollback;
