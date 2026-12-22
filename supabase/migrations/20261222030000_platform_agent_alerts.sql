-- Cảnh báo AI Coding Agent riêng cho Super Admin; tuyệt đối tách khỏi notifications của tenant.
create table public.platform_agent_alerts (
  id uuid primary key default gen_random_uuid(),
  github_run_id bigint not null unique,
  request_id uuid,
  title text not null,
  body text not null,
  conclusion text,
  run_url text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index platform_agent_alerts_created_idx on public.platform_agent_alerts(created_at desc);
alter table public.platform_agent_alerts enable row level security;
revoke all on public.platform_agent_alerts from public, anon, authenticated;
grant select, insert, update, delete on public.platform_agent_alerts to service_role;

create table public.platform_agent_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://'),
  p256dh text not null,
  auth text not null,
  device text,
  created_at timestamptz not null default now()
);
create index platform_agent_push_user_idx on public.platform_agent_push_subscriptions(user_id);
alter table public.platform_agent_push_subscriptions enable row level security;
revoke all on public.platform_agent_push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.platform_agent_push_subscriptions to service_role;

create function public.platform_agent_alerts_list()
returns table(id uuid, request_id uuid, title text, body text, conclusion text, run_url text, created_at timestamptz, read_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được xem cảnh báo AI nền tảng' using errcode = '42501';
  end if;
  return query select a.id, a.request_id, a.title, a.body, a.conclusion, a.run_url, a.created_at, a.read_at
    from public.platform_agent_alerts a order by a.created_at desc limit 50;
end;
$$;
revoke execute on function public.platform_agent_alerts_list() from public, anon, authenticated;
grant execute on function public.platform_agent_alerts_list() to authenticated;

create function public.platform_agent_alert_mark_read(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được cập nhật cảnh báo AI nền tảng' using errcode = '42501';
  end if;
  update public.platform_agent_alerts set read_at = coalesce(read_at, now()) where id = p_id;
end;
$$;
revoke execute on function public.platform_agent_alert_mark_read(uuid) from public, anon, authenticated;
grant execute on function public.platform_agent_alert_mark_read(uuid) to authenticated;
