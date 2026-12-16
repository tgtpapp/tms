-- Trợ lý AI Đa phương thức (Gemini Live): lưu lịch sử hội thoại + tóm tắt thao tác sau mỗi phiên.
-- Bảng nhật ký bất biến: người dùng chỉ ghi mới và xem lại của chính mình trong nhà xe mình.
create table public.ai_live_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  user_id uuid not null references auth.users(id),
  started_at timestamptz not null,
  ended_at timestamptz not null default now(),
  screen_start text not null default '' check (length(screen_start) <= 200),
  summary text not null default '' check (length(summary) <= 4000),
  transcript jsonb not null default '[]'::jsonb check (jsonb_typeof(transcript) = 'array'),
  actions jsonb not null default '[]'::jsonb check (jsonb_typeof(actions) = 'array'),
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create index ai_live_sessions_tenant_idx on public.ai_live_sessions (tenant_id, ended_at desc);
create index ai_live_sessions_user_idx on public.ai_live_sessions (tenant_id, user_id, ended_at desc);

alter table public.ai_live_sessions enable row level security;
revoke all on public.ai_live_sessions from public, anon, authenticated;
grant select, insert on public.ai_live_sessions to authenticated;
grant select, insert, update, delete on public.ai_live_sessions to service_role;

-- Nhật ký chỉ đọc của chính người dùng trong đúng nhà xe; không sửa/xóa được (bất biến).
create policy ai_live_sessions_select on public.ai_live_sessions
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and user_id = auth.uid());

create policy ai_live_sessions_insert on public.ai_live_sessions
  for insert to authenticated
  with check (tenant_id = app.current_tenant_id() and user_id = auth.uid());
