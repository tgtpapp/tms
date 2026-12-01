-- Fanpage: cột nguồn soạn bài (AI / mẫu) có mặc định, không rỗng, chỉ nhận hai giá trị.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select has_column('public', 'fanpage_posts', 'soan_boi', 'Có cột soan_boi');
select col_not_null('public', 'fanpage_posts', 'soan_boi', 'soan_boi không rỗng');
select col_default_is('public', 'fanpage_posts', 'soan_boi', 'mau', 'Mặc định là bài mẫu');
select ok(
  exists (select 1 from pg_constraint where conrelid = 'public.fanpage_posts'::regclass and conname = 'fanpage_posts_soan_boi_chk'),
  'Có ràng buộc giá trị soan_boi'
);

select * from finish();
rollback;
