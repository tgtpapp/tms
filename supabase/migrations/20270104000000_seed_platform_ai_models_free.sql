-- Seed model dự phòng chỉ khi đã có Super Admin thật trong nền tảng.
-- Không tạo tài khoản giả, không bootstrap hoặc cấp quyền Super Admin trong migration.
-- Chỉ đưa model có Free Tier đã được kiểm chứng vào danh sách tự động.
do $$
declare
  v_admin_uid uuid;
begin
  select user_id into v_admin_uid from public.platform_admins limit 1;
  if v_admin_uid is null then
    raise notice 'Chưa có Super Admin thật; bỏ qua seed model, không tạo tài khoản giả.';
    return;
  end if;

  insert into public.platform_ai_models (
    provider, model_id, capability, free_tier, enabled, fallback_priority,
    free_source_url, free_verified_at, free_verified_by, updated_by
  ) values (
    'gemini', 'gemini-3.5-flash-lite', 'text', true, true, 10,
    'https://ai.google.dev/gemini-api/docs/pricing', now(), v_admin_uid, v_admin_uid
  )
  on conflict (provider, model_id, capability) do nothing;
end $$;

-- Gemini Helium/Hydrogen, Flash Latest và model ảnh không được tự gắn nhãn Free.
-- Chỉ thêm vào free rotation sau khi đối chiếu đúng bảng giá/hạn mức của Gemini API.
