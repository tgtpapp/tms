-- TMS AI Platform Model Registry — danh sách model AI được Super Admin phê duyệt trên nền tảng.
-- Chỉ chứa model miễn phí, không phát sinh chi phí. Không chứa dữ liệu nhà xe.
create table if not exists public.platform_ai_models (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('gemini')),
  model text not null,
  capability text not null check (capability in ('text', 'image')),
  free_tier boolean not null default false,
  verified boolean not null default false,
  priority integer not null default 0,
  created_at timestamptz not null default now(),
  unique (provider, model, capability)
);
alter table public.platform_ai_models enable row level security;
revoke all on public.platform_ai_models from public, anon, authenticated;
grant select on public.platform_ai_models to authenticated, service_role;
create policy platform_ai_models_select on public.platform_ai_models
  for select to authenticated
  using (true);

-- RPC: trả về danh sách model được phê duyệt (free_tier + verified) cho một provider/capability.
-- Trả về setof text để Supabase JS trả mảng chuỗi (phù hợp với loadApprovedFreeModels lọc typeof string).
-- Chỉ service_role được gọi (được Edge Function gọi qua client service_role).
create or replace function public.svc_platform_ai_approved_models(
  p_provider text,
  p_capability text
)
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return query
    select model
      from public.platform_ai_models
     where provider = p_provider
       and capability = p_capability
       and free_tier = true
       and verified = true
     order by priority desc, model;
end;
$$;
revoke execute on function public.svc_platform_ai_approved_models(text, text) from public, anon, authenticated;
grant execute on function public.svc_platform_ai_approved_models(text, text) to service_role;
