-- =====================================================================
-- Fanpage Facebook của nhà xe: soạn bài tuần, trả lời tin nhắn / bình luận (có duyệt), bộ câu trả lời mẫu đã duyệt.
-- - Kết nối: nhà xe cấp quyền cho ứng dụng Meta của nền tảng, chọn Fanpage. Mã truy cập Fanpage chỉ nằm ở
--   fanpage_connections (chỉ service_role đọc được), không bao giờ ra trình duyệt.
-- - Trình duyệt KHÔNG ghi trực tiếp các bảng nghiệp vụ; mọi thay đổi qua RPC có kiểm tra quyền settings.edit.
-- - Trả lời tự động chỉ cho: giá vé, hotline, địa chỉ (lấy từ dữ liệu nhà xe) và câu mẫu nhân viên đã duyệt.
--   Câu khác vào hàng chờ, nhân viên trả lời; có thể lưu thành câu mẫu để lần sau tự trả.
-- - Tin nhắn khách được xóa sau 180 ngày (cần xác minh theo quy định bảo vệ dữ liệu cá nhân).
-- =====================================================================

-- ------------------------------------------------------------------ kết nối (service_role)
create table public.fanpage_connections (
  tenant_id     uuid primary key references public.tenants (id),
  page_id       text not null check (page_id ~ '^[0-9]{5,25}$'),
  page_name     text,
  page_token    text not null,
  connected_at  timestamptz not null default now(),
  connected_by  uuid,
  constraint fanpage_connections_page_uq unique (page_id)
);
alter table public.fanpage_connections enable row level security;
revoke all on public.fanpage_connections from public, anon, authenticated;
grant select, insert, update, delete on public.fanpage_connections to service_role;

-- Phiên cấp quyền đang chờ (state + danh sách Fanpage của tài khoản), sống 15 phút
create table public.fanpage_oauth_states (
  state       text primary key,
  tenant_id   uuid not null references public.tenants (id),
  user_id     uuid not null,
  return_url  text not null check (return_url ~ '^https://'),
  pages       jsonb,
  created_at  timestamptz not null default now()
);
create index fanpage_oauth_states_tenant_idx on public.fanpage_oauth_states (tenant_id, created_at);
alter table public.fanpage_oauth_states enable row level security;
revoke all on public.fanpage_oauth_states from public, anon, authenticated;
grant select, insert, update, delete on public.fanpage_oauth_states to service_role;

-- Địa chỉ Edge Function và khóa gọi từ cron (cùng mẫu push_config); chỉ service_role
create table public.fanpage_config (
  id           int primary key default 1 check (id = 1),
  fn_url       text,
  cron_secret  text
);
insert into public.fanpage_config (id, cron_secret) values (1, encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (id) do update set cron_secret = coalesce(public.fanpage_config.cron_secret, excluded.cron_secret);
alter table public.fanpage_config enable row level security;
revoke all on public.fanpage_config from public, anon, authenticated;
grant select, insert, update, delete on public.fanpage_config to service_role;

-- CI ghi địa chỉ hàm sau mỗi lần triển khai (cùng mẫu push)
create function app.set_fanpage_url(p_url text)
returns void
language sql security definer set search_path = ''
as $$ update public.fanpage_config set fn_url = p_url where id = 1 $$;
revoke execute on function app.set_fanpage_url(text) from public, anon, authenticated;
grant execute on function app.set_fanpage_url(text) to service_role;

-- ------------------------------------------------------------------ khóa so khớp câu hỏi
create function app.fanpage_key(p text)
returns text
language sql immutable
set search_path = ''
as $$
  select trim(regexp_replace(regexp_replace(lower(trim(coalesce(p, ''))), '[?!.,;:]+', ' ', 'g'), '\s+', ' ', 'g'))
$$;
revoke execute on function app.fanpage_key(text) from public, anon, authenticated;
grant execute on function app.fanpage_key(text) to service_role;

-- ------------------------------------------------------------------ bài đăng (soạn tuần + soạn tay)
create table public.fanpage_posts (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null default app.current_tenant_id() references public.tenants (id),
  kind           text not null default 'tuan' check (kind in ('tuan', 'tay')),
  week_key       text check (week_key is null or week_key ~ '^[0-9]{4}-W[0-9]{2}$'),
  status         text not null default 'nhap' check (status in ('nhap', 'da_duyet', 'da_dang', 'bo_qua', 'loi')),
  content        text not null check (length(trim(content)) between 1 and 2000),
  photos         text[] not null default '{}' check (cardinality(photos) <= 3),
  scheduled_for  timestamptz not null,
  fb_post_id     text,
  published_at   timestamptz,
  error          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid default auth.uid(),
  approved_by    uuid,
  unique (tenant_id, id)
);
create index fanpage_posts_queue_idx on public.fanpage_posts (tenant_id, status, scheduled_for);
create index fanpage_posts_week_idx on public.fanpage_posts (tenant_id, week_key);
alter table public.fanpage_posts enable row level security;
create policy fanpage_posts_select on public.fanpage_posts for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('settings.view'));
revoke all on public.fanpage_posts from public, anon, authenticated;
grant select on public.fanpage_posts to authenticated;
grant select, insert, update, delete on public.fanpage_posts to service_role;

-- ------------------------------------------------------------------ câu trả lời mẫu (bộ nhớ đã duyệt)
create table public.fanpage_qa (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default app.current_tenant_id() references public.tenants (id),
  question      text not null check (length(trim(question)) between 2 and 300),
  question_key  text not null check (length(question_key) between 2 and 300),
  answer        text not null check (length(trim(answer)) between 1 and 1000),
  status        text not null default 'cho_duyet' check (status in ('cho_duyet', 'da_duyet', 'tu_choi')),
  source        text not null default 'nhap_tay' check (source in ('nhap_tay', 'hang_cho')),
  hits          int not null default 0 check (hits >= 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  approved_by   uuid,
  unique (tenant_id, question_key),
  unique (tenant_id, id)
);
alter table public.fanpage_qa enable row level security;
create policy fanpage_qa_select on public.fanpage_qa for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('settings.view'));
revoke all on public.fanpage_qa from public, anon, authenticated;
grant select on public.fanpage_qa to authenticated;
grant select, insert, update, delete on public.fanpage_qa to service_role;

-- ------------------------------------------------------------------ hộp thư (tin nhắn + bình luận)
create table public.fanpage_inbox (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null default app.current_tenant_id() references public.tenants (id),
  channel      text not null check (channel in ('tin_nhan', 'binh_luan')),
  ext_id       text not null check (length(ext_id) between 1 and 200),   -- mid tin nhắn / id bình luận (chống nhận trùng)
  thread_id    text check (thread_id is null or length(thread_id) <= 200),  -- PSID khách / id bài viết
  sender_name  text check (sender_name is null or length(sender_name) <= 200),
  message      text not null check (length(message) <= 2000),
  received_at  timestamptz not null default now(),
  state        text not null default 'cho_duyet'
               check (state in ('tu_dong_tra', 'cho_duyet', 'cho_gui', 'da_tra', 'bo_qua', 'loi')),
  qa_id        uuid,
  reply        text check (reply is null or length(reply) <= 2000),
  replied_at   timestamptz,
  reply_error  text check (reply_error is null or length(reply_error) <= 500),
  unique (tenant_id, ext_id),
  foreign key (tenant_id, qa_id) references public.fanpage_qa (tenant_id, id) on delete set null (qa_id)
);
create index fanpage_inbox_queue_idx on public.fanpage_inbox (tenant_id, state, received_at);
alter table public.fanpage_inbox enable row level security;
create policy fanpage_inbox_select on public.fanpage_inbox for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('settings.view'));
revoke all on public.fanpage_inbox from public, anon, authenticated;
grant select on public.fanpage_inbox to authenticated;
grant select, insert, update, delete on public.fanpage_inbox to service_role;

-- ------------------------------------------------------------------ RPC cho trình duyệt (kiểm tra quyền bên trong)
create function public.fanpage_status()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select case when not app.has_permission('settings.view') then null else
    coalesce((select jsonb_build_object('connected', true, 'page_name', c.page_name, 'connected_at', c.connected_at)
                from public.fanpage_connections c where c.tenant_id = app.current_tenant_id()),
             jsonb_build_object('connected', false))
  end
$$;
revoke execute on function public.fanpage_status() from public, anon, authenticated;
grant execute on function public.fanpage_status() to authenticated;

create function public.set_fanpage_post(p_id uuid, p_content text, p_photos text[], p_scheduled_for timestamptz, p_approve boolean)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_photos text[] := coalesce(p_photos, '{}');
  v_row public.fanpage_posts;
  v_n int;
  v_id uuid;
begin
  if v_tid is null or not app.has_permission('settings.edit') then
    raise exception 'Không có quyền sửa fanpage' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_content, ''))) = 0 or length(p_content) > 2000 then
    raise exception 'Nội dung bài phải từ 1 đến 2000 ký tự' using errcode = '22023';
  end if;
  if cardinality(v_photos) > 3 then
    raise exception 'Tối đa 3 ảnh mỗi bài' using errcode = '22023';
  end if;
  if p_scheduled_for is null then
    raise exception 'Thiếu giờ đăng' using errcode = '22023';
  end if;
  select count(*) into v_n from public.file_store f
   where f.tenant_id = v_tid and f.name = any(v_photos) and f.name like (v_tid::text || '/quang_ba/%');
  if v_n <> cardinality(v_photos) then
    raise exception 'Ảnh không có trong thư viện quảng bá của nhà xe' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.fanpage_posts (tenant_id, kind, status, content, photos, scheduled_for, approved_by)
    values (v_tid, 'tay', case when p_approve then 'da_duyet' else 'nhap' end, p_content, v_photos, p_scheduled_for,
            case when p_approve then auth.uid() end)
    returning id into v_id;
  else
    select * into v_row from public.fanpage_posts where id = p_id and tenant_id = v_tid for update;
    if not found then raise exception 'Không tìm thấy bài' using errcode = 'P0002'; end if;
    if v_row.status not in ('nhap', 'da_duyet', 'loi') then
      raise exception 'Bài đã đăng hoặc đã bỏ qua, không sửa được' using errcode = '22023';
    end if;
    update public.fanpage_posts
       set content = p_content, photos = v_photos, scheduled_for = p_scheduled_for,
           status = case when p_approve then 'da_duyet' else 'nhap' end,
           approved_by = case when p_approve then auth.uid() else null end,
           error = null, updated_at = now()
     where id = p_id and tenant_id = v_tid
    returning id into v_id;
  end if;
  return v_id;
end $$;
revoke execute on function public.set_fanpage_post(uuid, text, text[], timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.set_fanpage_post(uuid, text, text[], timestamptz, boolean) to authenticated;

create function public.skip_fanpage_post(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_tid uuid := app.current_tenant_id();
begin
  if v_tid is null or not app.has_permission('settings.edit') then
    raise exception 'Không có quyền sửa fanpage' using errcode = '42501';
  end if;
  update public.fanpage_posts set status = 'bo_qua', updated_at = now()
   where id = p_id and tenant_id = v_tid and status in ('nhap', 'da_duyet', 'loi');
  if not found then raise exception 'Không bỏ qua được bài này' using errcode = '22023'; end if;
end $$;
revoke execute on function public.skip_fanpage_post(uuid) from public, anon, authenticated;
grant execute on function public.skip_fanpage_post(uuid) to authenticated;

create function public.set_fanpage_qa(p_id uuid, p_question text, p_answer text, p_status text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_id uuid;
begin
  if v_tid is null or not app.has_permission('settings.edit') then
    raise exception 'Không có quyền sửa fanpage' using errcode = '42501';
  end if;
  if p_status not in ('da_duyet', 'cho_duyet', 'tu_choi') then
    raise exception 'Trạng thái không hợp lệ' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.fanpage_qa (tenant_id, question, question_key, answer, status, source, approved_by)
    values (v_tid, trim(p_question), app.fanpage_key(p_question), trim(p_answer), p_status, 'nhap_tay',
            case when p_status = 'da_duyet' then auth.uid() end)
    on conflict (tenant_id, question_key) do update
       set question = excluded.question, answer = excluded.answer, status = excluded.status,
           approved_by = excluded.approved_by, updated_at = now()
    returning id into v_id;
  else
    update public.fanpage_qa
       set question = trim(p_question), question_key = app.fanpage_key(p_question), answer = trim(p_answer),
           status = p_status, approved_by = case when p_status = 'da_duyet' then auth.uid() else null end,
           updated_at = now()
     where id = p_id and tenant_id = v_tid
    returning id into v_id;
    if not found then raise exception 'Không tìm thấy câu mẫu' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;
revoke execute on function public.set_fanpage_qa(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.set_fanpage_qa(uuid, text, text, text) to authenticated;

create function public.queue_fanpage_reply(p_id uuid, p_text text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_tid uuid := app.current_tenant_id();
begin
  if v_tid is null or not app.has_permission('settings.edit') then
    raise exception 'Không có quyền trả lời' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_text, ''))) = 0 or length(p_text) > 2000 then
    raise exception 'Nội dung trả lời phải từ 1 đến 2000 ký tự' using errcode = '22023';
  end if;
  update public.fanpage_inbox set state = 'cho_gui', reply = trim(p_text), reply_error = null
   where id = p_id and tenant_id = v_tid and state in ('cho_duyet', 'loi');
  if not found then raise exception 'Tin này không trả lời được nữa' using errcode = '22023'; end if;
end $$;
revoke execute on function public.queue_fanpage_reply(uuid, text) from public, anon, authenticated;
grant execute on function public.queue_fanpage_reply(uuid, text) to authenticated;

create function public.skip_fanpage_inbox(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_tid uuid := app.current_tenant_id();
begin
  if v_tid is null or not app.has_permission('settings.edit') then
    raise exception 'Không có quyền trả lời' using errcode = '42501';
  end if;
  update public.fanpage_inbox set state = 'bo_qua'
   where id = p_id and tenant_id = v_tid and state in ('cho_duyet', 'loi');
  if not found then raise exception 'Không bỏ qua được tin này' using errcode = '22023'; end if;
end $$;
revoke execute on function public.skip_fanpage_inbox(uuid) from public, anon, authenticated;
grant execute on function public.skip_fanpage_inbox(uuid) to authenticated;

-- ------------------------------------------------------------------ việc nền (cron, nội bộ)
create function app.svc_fanpage_tick()
returns void
language plpgsql security definer set search_path = ''
as $$
declare c record;
begin
  select fn_url, cron_secret into c from public.fanpage_config where id = 1;
  if c.fn_url is null or c.cron_secret is null then return; end if;
  perform net.http_post(url := c.fn_url,
    body := jsonb_build_object('action', 'cron', 'secret', c.cron_secret),
    headers := jsonb_build_object('Content-Type', 'application/json'));
end $$;
revoke execute on function app.svc_fanpage_tick() from public, anon, authenticated;

create function app.svc_fanpage_purge()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.fanpage_inbox where received_at < now() - interval '180 days' and state in ('da_tra', 'bo_qua', 'loi');
  delete from public.fanpage_oauth_states where created_at < now() - interval '1 day';
end $$;
revoke execute on function app.svc_fanpage_purge() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('fanpage-tick', '*/5 * * * *', 'select app.svc_fanpage_tick()');
    perform cron.schedule('fanpage-purge', '30 19 * * *', 'select app.svc_fanpage_purge()');   -- 02:30 giờ VN
  end if;
end $$;
