-- =====================================================================
-- Cầu nối schema: PostgREST chỉ phơi schema `public`.
--
-- Lỗi thật được sửa ở đây: các màn Super Admin "Hạ tầng" và "Di chuyển máy chủ" đọc/ghi
-- bảng `app.*` qua supabase-js (`admin.from('infrastructure_providers')`, `.from('migration_steps')`,
-- `.rpc('migration_create_job')`…). Client mặc định của PostgREST chỉ thấy schema `public`, nên
-- MỌI lời gọi đó trả 404 "relation public.<tên> does not exist" / "function not found":
--   - tạo/sửa/xóa nhà cung cấp, ghi credentials, kiểm tra sức khỏe thành phần: luôn lỗi;
--   - tạo job di dời, xem bước / nhà xe / tài sản của job: luôn lỗi;
--   - bảng sức khỏe hệ thống `platform_stats`: luôn lỗi (màn hình chỉ hiện "không đọc được").
--
-- Cách sửa: phơi ĐÚNG những bảng cần thiết qua view `security_invoker` trong `public`, chỉ cấp cho
-- `service_role`. KHÔNG mở cả schema `app` cho PostgREST: `app` còn chứa hàm SECURITY DEFINER nội bộ
-- (dọn nhật ký, đồng bộ…) mà hàm thì mặc định `EXECUTE` cho PUBLIC — mở schema sẽ thành lỗ hổng.
-- =====================================================================

-- service_role là khóa backend tin cậy; cần DELETE để xóa nhà cung cấp (và dọn khi ghi credentials lỗi).
grant delete on app.infrastructure_providers to service_role;

-- ---------------------------------------------------------------- Hạ tầng
create view public.infrastructure_providers with (security_invoker = true) as
  select * from app.infrastructure_providers;
create view public.infrastructure_components with (security_invoker = true) as
  select * from app.infrastructure_components;
create view public.infrastructure_health_checks with (security_invoker = true) as
  select * from app.infrastructure_health_checks;
create view public.provider_credentials with (security_invoker = true) as
  select * from app.provider_credentials;

-- ---------------------------------------------------------------- Di chuyển máy chủ
create view public.migration_steps with (security_invoker = true) as
  select * from app.migration_steps;
create view public.migration_job_tenants with (security_invoker = true) as
  select * from app.migration_job_tenants;
create view public.migration_job_assets with (security_invoker = true) as
  select * from app.migration_job_assets;

-- ---------------------------------------------------------------- Sức khỏe hệ thống
create view public.platform_stats with (security_invoker = true) as
  select * from app.platform_stats;

-- Chỉ service_role: đây là dữ liệu hạ tầng + bí mật nhà cung cấp, không phơi cho người dùng thường.
revoke all on public.infrastructure_providers, public.infrastructure_components,
  public.infrastructure_health_checks, public.provider_credentials,
  public.migration_steps, public.migration_job_tenants, public.migration_job_assets,
  public.platform_stats from public, anon, authenticated;
grant select, insert, update, delete on public.infrastructure_providers to service_role;
grant select, insert, update on public.infrastructure_components,
  public.infrastructure_health_checks, public.provider_credentials,
  public.migration_steps, public.migration_job_tenants, public.migration_job_assets,
  public.platform_stats to service_role;

-- ---------------------------------------------------------------- Hàm bọc RPC
-- `app.migration_create_job` / `app.migration_list_jobs` tự kiểm tra `app.is_platform_admin()`
-- từ JWT. Hàm bọc giữ nguyên việc kiểm tra đó và chỉ chuyển tiếp — không nới quyền.
create function public.migration_create_job(
  p_scope text,
  p_source_ref text default null,
  p_dest_ref text default null,
  p_config jsonb default '{}'::jsonb
)
returns uuid
language sql
security definer
set search_path = ''
as $$ select app.migration_create_job(p_scope, p_source_ref, p_dest_ref, p_config) $$;

revoke execute on function public.migration_create_job(text, text, text, jsonb) from public, anon;
grant execute on function public.migration_create_job(text, text, text, jsonb) to authenticated;

create function public.migration_list_jobs()
returns table (
  id uuid, scope text, source_ref text, dest_ref text, status text,
  error_message text, created_by uuid, created_at timestamptz,
  started_at timestamptz, completed_at timestamptz
)
language sql
security definer
set search_path = ''
as $$ select * from app.migration_list_jobs() $$;

revoke execute on function public.migration_list_jobs() from public, anon;
grant execute on function public.migration_list_jobs() to authenticated;

-- Cập nhật bước là việc hệ thống (Edge Function gọi bằng service_role), người dùng không gọi được.
create function public.migration_update_step(
  p_job_id uuid,
  p_step_number integer,
  p_status text,
  p_detail jsonb default '{}'::jsonb,
  p_error_message text default null
)
returns void
language sql
security definer
set search_path = ''
as $$ select app.migration_update_step(p_job_id, p_step_number, p_status, p_detail, p_error_message) $$;

revoke execute on function public.migration_update_step(uuid, integer, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.migration_update_step(uuid, integer, text, jsonb, text) to service_role;
