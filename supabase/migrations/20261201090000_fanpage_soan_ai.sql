-- Fanpage: đánh dấu bài tuần do AI viết (ai) hay dùng bài mẫu cố định (mau). Bài vẫn phải duyệt trước khi đăng.
-- Chỉ thêm cột có mặc định; không đổi quyền, không đổi RPC.
alter table public.fanpage_posts add column if not exists soan_boi text not null default 'mau';
alter table public.fanpage_posts drop constraint if exists fanpage_posts_soan_boi_chk;
alter table public.fanpage_posts add constraint fanpage_posts_soan_boi_chk check (soan_boi in ('mau', 'ai'));
