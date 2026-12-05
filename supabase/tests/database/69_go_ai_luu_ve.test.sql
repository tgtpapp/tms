-- Kiểm thử rollback tính năng "Nhắn tin cho AI để lưu vé": bảng nhật ký AI và 3 hàm ghi / xem trước / hoàn tác
-- phải đã bị gỡ; trạng thái ghế trở lại như trước (chỉ còn giu / dat / da_tt / cho_xep / het_han / huy);
-- các hàm thu tiền cũ vẫn dùng được bình thường.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('ai_apply', 'ai_undo', 'ai_schedule_preview')), 0,
  'Đã gỡ hàm ghi / hoàn tác / xem trước của khung nhắn tin AI');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relname = 'ai_actions'), 0,
  'Đã gỡ bảng nhật ký thao tác AI');
select is((select count(*)::int from pg_constraint
            where conname in ('seat_inventory_coc_hold', 'seat_inventory_giu_cho_coc', 'seat_inventory_coc_tien')), 0,
  'Đã gỡ ràng buộc riêng của vé cọc / giữ chỗ');
select ok(exists (select 1 from pg_constraint where conname = 'seat_inventory_cho_xep_paid'),
  'Ràng buộc vé chờ xếp ghế trở lại như trước tính năng');
select ok((select pg_get_constraintdef(oid) from pg_constraint where conname = 'seat_inventory_status_check')
          like '%''het_han''%' and (select pg_get_constraintdef(oid) from pg_constraint where conname = 'seat_inventory_status_check')
          not like '%coc%',
  'Trạng thái ghế trở lại như trước tính năng');
select ok((select pg_get_constraintdef(oid) from pg_constraint where conname = 'seat_no_double_sale') not like '%coc%',
  'Chống bán trùng ghế trở lại như trước tính năng');
select ok(to_regprocedure('public.pay_booking(uuid, uuid[], text)') is not null
          and to_regprocedure('public.crew_collect(uuid, text)') is not null
          and to_regprocedure('public.save_timetable(uuid, text, date, date, text, jsonb, uuid[])') is not null,
  'Hàm thu tiền / lịch chạy sẵn có vẫn còn');

select * from finish();
rollback;
