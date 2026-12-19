-- =====================================================================
-- Super Admin: nhật ký model AI thực tế đang chạy (PHẦN V.10 — AI Command Center)
-- ---------------------------------------------------------------------
-- Ghi mỗi lần gọi AI: provider + model thực tế + trạng thái fallback +
-- kết quả. AI Command Center hiển thị chính xác model đang chạy (fallback
-- đúng). Kỹ thuật chi tiết nằm ở trang quản trị riêng (hiện tại đây).
-- Không lưu nội dung prompt/response, chỉ metadata kỹ thuật.
-- =====================================================================

create table if not exists app.ai_model_logs (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete cascade,
  caller_user     uuid,                                                  -- user gọi (nếu có)
  purpose         text not null default 'chat'
                  check (purpose in ('chat', 'messenger', 'doc_reader', 'workforce', 'banner', 'other')),
  provider        text not null,                                        -- gemini / openrouter / groq / …
  model           text not null,                                        -- model thực tế đang chạy
  fallback_state  text not null default 'none'
                  check (fallback_state in ('none', 'gemini_fallback', 'openrouter_fallback', 'all_unavailable')),
  status          text not null default 'ok' check (status in ('ok', 'error')),
  latency_ms      integer,
  error_message   text,
  created_at      timestamptz not null default now()
);

create index ai_model_logs_tenant_idx on app.ai_model_logs (tenant_id, created_at desc);
create index ai_model_logs_created_idx on app.ai_model_logs (created_at desc);

comment on table app.ai_model_logs is
  'Nhật ký model AI thực tế đang chạy. Command Center hiển thị chính xác model + trạng thái fallback.';

alter table app.ai_model_logs enable row level security;

drop policy if exists ai_model_logs_admin on app.ai_model_logs;
create policy ai_model_logs_admin on app.ai_model_logs
  for select using (app.is_platform_admin());

drop policy if exists ai_model_logs_tenant on app.ai_model_logs;
create policy ai_model_logs_tenant on app.ai_model_logs
  for select using (app.is_platform_admin() or tenant_id = app.current_tenant_id());

revoke all on app.ai_model_logs from public, anon;
grant select on app.ai_model_logs to authenticated;
grant select, insert, delete on app.ai_model_logs to service_role;

-- Ghi nhật ký (gọi bằng service_role từ EF).
create or replace function public.ai_model_log_insert(
  p_tenant_id uuid, p_provider text, p_model text, p_fallback text,
  p_status text, p_latency_ms integer default null,
  p_caller uuid default null, p_purpose text default 'chat'
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  insert into app.ai_model_logs (tenant_id, provider, model, fallback_state, status, latency_ms, caller_user, purpose)
  values (p_tenant_id, p_provider, p_model, p_fallback, p_status, p_latency_ms, p_caller, p_purpose)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.ai_model_log_insert(uuid, text, text, text, text, integer, uuid, text) from public, anon;
grant execute on function public.ai_model_log_insert(uuid, text, text, text, text, integer, uuid, text) to service_role;

-- Đọc nhật ký (Super Admin: mọi tenant; tenant: chỉ của mình).
create or replace function public.ai_model_log_list(p_limit int default 100)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_rows app.ai_model_logs[];
begin
  select * into v_rows from app.ai_model_logs
  order by created_at desc
  limit greatest(coalesce(p_limit, 100), 1) * 10;

  return jsonb_build_object('ok', true, 'logs', coalesce(v_rows, '[]'::app.ai_model_logs[]));
end;
$$;

revoke execute on function public.ai_model_log_list(int) from public, anon;
grant execute on function public.ai_model_log_list(int) to authenticated;
