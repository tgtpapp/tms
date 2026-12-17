-- AI Studio (Nano Banana): lịch sử tạo/chỉnh sửa hình ảnh theo từng nhà xe.
-- Ghi CHỈ do Edge Function `ai-studio` thực hiện bằng service_role (client không được ghi).
-- Ảnh kết quả lưu trong bucket riêng tư `company-photos` theo thư mục {tenant_id}/ai-studio/.
-- Super Admin không có quyền mặc định xem lịch sử AI của nhà xe khác: RLS chặn theo tenant.
create table public.ai_studio_creations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default app.current_tenant_id() references public.tenants(id),
  created_by uuid not null default auth.uid() references public.app_users(id),
  kind text not null check (kind in ('tao_moi', 'chinh_sua')),
  aspect text not null default '16:9' check (aspect in ('16:9', '9:16', '1:1', '4:3', '3:4')),
  prompt text not null check (length(trim(prompt)) between 1 and 1200),
  reference_asset_ids uuid[] not null default '{}',
  provider text not null check (length(trim(provider)) between 1 and 100),
  model text not null check (length(trim(model)) between 1 and 100),
  status text not null default 'done' check (status in ('done', 'failed')),
  failure_reason text check (failure_reason is null or length(failure_reason) <= 500),
  output_path text check (output_path is null or (split_part(output_path, '/', 1) = tenant_id::text and output_path like '%/ai-studio/%')),
  output_mime text check (output_mime is null or output_mime in ('image/png', 'image/jpeg', 'image/webp')),
  output_bytes integer check (output_bytes is null or output_bytes between 1 and 12582912),
  saved_to_library boolean not null default false,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  check ((status = 'done') = (output_path is not null)),
  check ((status = 'failed') = (failure_reason is not null)),
  check (saved_to_library = false or status = 'done')
);

create index ai_studio_creations_tenant_created_idx
  on public.ai_studio_creations (tenant_id, created_at desc);

alter table public.ai_studio_creations enable row level security;
revoke all on public.ai_studio_creations from public, anon, authenticated;

-- Chỉ cho đọc lịch sử nhà xe của mình, và chỉ người được cấp quyền Sử dụng AI.
-- Ghi (insert/update/delete) không có policy nào cho authenticated: chỉ service_role của Edge Function.
grant select on public.ai_studio_creations to authenticated;
grant select, insert, update, delete on public.ai_studio_creations to service_role;

create policy ai_studio_creations_select on public.ai_studio_creations
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('ai.use'));
