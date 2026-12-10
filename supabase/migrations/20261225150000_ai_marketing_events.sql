-- AI Marketing: phát hiện sự kiện theo địa bàn tuyến xe, lưu nguồn kiểm chứng và chờ người quản lý duyệt.
-- Không tự đăng Fanpage và không tự tạo ảnh banner.
create table public.marketing_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  event_key text not null check (length(trim(event_key)) between 8 and 240),
  title text not null check (length(trim(title)) between 3 and 180),
  summary text not null check (length(trim(summary)) between 20 and 1200),
  start_date date not null,
  end_date date,
  province text not null check (length(trim(province)) between 2 and 100),
  venue text check (venue is null or length(venue) <= 180),
  source_name text not null check (length(trim(source_name)) between 2 and 160),
  source_url text not null check (source_url ~ '^https://'),
  route_ids uuid[] not null default '{}',
  route_names text[] not null default '{}',
  search_queries text[] not null default '{}',
  research_provider text not null check (length(research_provider) <= 100),
  research_due_on date not null,
  demand_analysis text,
  plan_provider text,
  post_idea text,
  post_draft text,
  banner_brief text,
  status text not null default 'cho_duyet'
    check (status in ('cho_duyet', 'da_duyet', 'bo_qua', 'het_han')),
  researched_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, event_key),
  check (end_date is null or end_date >= start_date),
  check (cardinality(route_ids) > 0),
  check (cardinality(route_names) > 0)
);

alter table public.marketing_events drop constraint marketing_events_status_check;
alter table public.marketing_events add constraint marketing_events_status_check
  check (status in ('cho_duyet', 'da_duyet', 'bo_qua', 'het_han', 'da_tao_bai'));

create index marketing_events_queue_idx
  on public.marketing_events (tenant_id, status, start_date);
create index marketing_events_due_idx
  on public.marketing_events (research_due_on, status);

alter table public.marketing_events enable row level security;
revoke all on public.marketing_events from public, anon, authenticated;
grant select on public.marketing_events to authenticated;
grant select, insert, update, delete on public.marketing_events to service_role;

create policy marketing_events_select on public.marketing_events
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('settings.view'));

create trigger marketing_events_touch before update on public.marketing_events
  for each row execute function app.touch_updated_at();

create trigger marketing_events_audit after insert or update or delete on public.marketing_events
  for each row execute function app.write_audit();

alter table public.fanpage_posts
  add column event_id uuid;
alter table public.fanpage_posts
  add constraint fanpage_posts_event_fk
  foreign key (tenant_id, event_id) references public.marketing_events (tenant_id, id) on delete set null (event_id);
create index fanpage_posts_event_idx on public.fanpage_posts (tenant_id, event_id) where event_id is not null;\ncreate unique index fanpage_posts_event_once_idx on public.fanpage_posts (tenant_id, event_id) where event_id is not null;

create function public.review_marketing_event(p_event_id uuid, p_status text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_tid uuid := app.current_tenant_id();
begin
  if v_tid is null or not app.has_permission('settings.edit') then
    raise exception 'Không có quyền duyệt ý tưởng marketing' using errcode = '42501';
  end if;
  if p_status not in ('da_duyet', 'bo_qua') then
    raise exception 'Trạng thái duyệt không hợp lệ' using errcode = '22023';
  end if;
  update public.marketing_events
  set status = p_status, reviewed_at = now(), reviewed_by = auth.uid()
  where tenant_id = v_tid and id = p_event_id and status = 'cho_duyet';
  if not found then
    raise exception 'Không tìm thấy sự kiện đang chờ duyệt' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.review_marketing_event(uuid, text) from public, anon;
grant execute on function public.review_marketing_event(uuid, text) to authenticated;

create function public.create_event_fanpage_draft(p_event_id uuid, p_content text, p_scheduled_for timestamptz)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_event public.marketing_events%rowtype;
  v_id uuid;
begin
  if v_tid is null or not app.has_permission('settings.edit') then
    raise exception 'Không có quyền tạo bài Fanpage' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_content, ''))) not between 40 and 2000 then
    raise exception 'Nội dung bài đăng phải từ 40 đến 2.000 ký tự' using errcode = '22023';
  end if;
  if p_scheduled_for is null or p_scheduled_for <= now() then
    raise exception 'Thời gian đăng phải ở tương lai' using errcode = '22023';
  end if;
  select * into v_event from public.marketing_events
  where tenant_id = v_tid and id = p_event_id and status = 'da_duyet';
  if not found then
    raise exception 'Sự kiện chưa được duyệt hoặc không tồn tại' using errcode = 'P0002';
  end if;
  if (p_scheduled_for at time zone 'Asia/Ho_Chi_Minh')::date >= v_event.start_date then
    raise exception 'Bài cần được lên lịch trước ngày diễn ra sự kiện' using errcode = '22023';
  end if;
  insert into public.fanpage_posts (
    tenant_id, kind, status, content, photos, scheduled_for, created_by, soan_boi, event_id
  ) values (
    v_tid, 'tay', 'nhap', trim(p_content), '{}', p_scheduled_for, auth.uid(), 'ai', p_event_id
  ) returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.create_event_fanpage_draft(uuid, text, timestamptz) from public, anon;
grant execute on function public.create_event_fanpage_draft(uuid, text, timestamptz) to authenticated;

-- Nhật ký và khóa chống chạy tìm kiếm AI lặp lại mỗi 5 phút theo lịch Fanpage.
create table public.marketing_event_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  run_day date not null,
  status text not null check (status in ('running', 'success', 'no_events', 'skipped', 'error')),
  found_count int not null default 0 check (found_count >= 0),
  saved_count int not null default 0 check (saved_count >= 0),
  reason text check (reason is null or length(reason) <= 500),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (tenant_id, run_day)
);
alter table public.marketing_event_runs enable row level security;
revoke all on public.marketing_event_runs from public, anon, authenticated;
grant select, insert, update, delete on public.marketing_event_runs to service_role;
