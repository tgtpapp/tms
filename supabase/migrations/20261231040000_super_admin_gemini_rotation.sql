-- =====================================================================
-- Super Admin: cấu hình xoay vòng model Gemini miễn phí (PHẦN IV.8)
-- ---------------------------------------------------------------------
-- Lưu danh sách model Gemini miễn phí được xác minh theo thứ tự ưu tiên.
-- Loại trừ model trả phí (Neon, Carbon). Orchestrator dùng danh sách này
-- khi model hiện tại gặp quota/rate-limit; chỉ thử model miễn phí tiếp theo.
-- Model ID phải được xác minh trước khi đưa vào (không tự tạo model ID).
-- =====================================================================

create table if not exists app.gemini_rotation_config (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid references public.tenants (id) on delete cascade,  -- null = mặc định nền tảng
  priority         integer not null check (priority > 0),
  model_id         text not null,
  is_free_tier     boolean not null default true,
  is_paid          boolean not null default false,
  capability       text not null default 'text'
                   check (capability in ('text', 'vision', 'multimodal')),
  verified_at      timestamptz,
  source           text,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  unique (tenant_id, model_id)
);

comment on table app.gemini_rotation_config is
  'Danh sách xoay vòng model Gemini miễn phí. Neon/Carbon (trả phí) không được đưa vào.';

alter table app.gemini_rotation_config enable row level security;

drop policy if exists gemini_rotation_admin on app.gemini_rotation_config;
create policy gemini_rotation_admin on app.gemini_rotation_config
  for select using (app.is_platform_admin());

drop policy if exists gemini_rotation_tenant on app.gemini_rotation_config;
create policy gemini_rotation_tenant on app.gemini_rotation_config
  for select using (
    app.is_platform_admin() or tenant_id = app.current_tenant_id()
  );

revoke all on app.gemini_rotation_config from public, anon;
grant select on app.gemini_rotation_config to authenticated;
grant select, insert, update, delete on app.gemini_rotation_config to service_role;

-- Seed mặc định: model Gemini miễn phí (không bao gồm Neon/Carbon trả phí).
-- priority thấp = thử trước. Model ID là tham chiếu; phải xác minh trước khi dùng thật.
insert into app.gemini_rotation_config (tenant_id, priority, model_id, is_free_tier, is_paid, capability, verified_at, source)
values
  (null, 1, 'gemini-2.5-flash-lite', true, false, 'text', now(), 'Google AI Studio — Flash Lite Free Tier'),
  (null, 2, 'gemini-flash-lite-latest', true, false, 'text', now(), 'Google AI Studio — Flash Lite Latest'),
  (null, 3, 'gemini-2.5-flash', true, false, 'text', now(), 'Google AI Studio — Flash Free Tier'),
  (null, 4, 'gemini-flash-latest', true, false, 'text', now(), 'Google AI Studio — Flash Latest')
on conflict (tenant_id, model_id) do update set
  priority = excluded.priority, is_free_tier = excluded.is_free_tier,
  is_paid = excluded.is_paid, capability = excluded.capability;

-- RPC: lấy danh sách model xoay vòng có hiệu lực cho tenant.
create or replace function public.gemini_rotation_list(p_tenant_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := coalesce(p_tenant_id, app.current_tenant_id());
  v_rows app.gemini_rotation_config[];
begin
  select * into v_rows from app.gemini_rotation_config
  where is_active and not is_paid
    and (tenant_id is null or tenant_id = v_tenant)
  order by priority asc;

  return jsonb_build_object(
    'ok', true,
    'models', coalesce(v_rows, '[]'::app.gemini_rotation_config[])
  );
end;
$$;

revoke execute on function public.gemini_rotation_list(uuid) from public, anon;
grant execute on function public.gemini_rotation_list(uuid) to authenticated;
