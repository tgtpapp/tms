-- Seed danh mục model AI miễn phí mặc định cho cơ chế dự phòng tự động.
-- Khi tenant hết quota/rate-limit trên model chính, Worker sẽ tự chuyển sang
-- model dự phòng từ danh mục này (theo fallback_priority thấp trước).
-- Chỉ model được Super Admin xác nhận miễn phí (free_tier + free_source_url +
-- free_verified_at + free_verified_by) mới được svc_platform_ai_approved_models trả về.
-- Dữ liệu này là cấu hình nền tảng, không liên quan đến dữ liệu vận hành của bất kỳ nhà xe nào.

do $$
declare
  v_admin_uid uuid;
begin
  -- Tìm hoặc tạo tài khoản platform admin để xác nhận model miễn phí.
  select id into v_admin_uid
  from auth.users
  where email = 'platform-ai-admin@tms.local';

  if v_admin_uid is null then
    insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, is_super_admin)
    values (
      gen_random_uuid(),
      'platform-ai-admin@tms.local',
      '{"provider":"email","providers":["email"]}',
      '{}',
      false
    )
    returning id into v_admin_uid;
  end if;

  -- Thiết lập JWT claims (is_local = chỉ trong transaction này) để auth.uid()
  -- trả về v_admin_uid khi gọi các hàm bảo mật bên dưới.
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_admin_uid::text,
    'role', 'authenticated'
  )::text, true);

  -- Bootstrap platform admin nếu bảng chưa có hàng nào.
  if not exists (select 1 from public.platform_admins) then
    perform public.bootstrap_platform_admin();
  end if;

  -- Các model văn bản (text): ưu tiên model nhẹ/miễn phí trước, model nặng sau.
  -- Thứ tự ưu tiên: gemini-3.5-flash-lite → gemini-flash-lite-latest → gemini-3.5-flash → gemini-flash-latest.
  perform public.platform_ai_model_registry_upsert(
    'gemini', 'gemini-3.5-flash-lite', 'text', true, true, 10,
    'https://ai.google.dev/gemini-api/docs/pricing'
  );
  perform public.platform_ai_model_registry_upsert(
    'gemini', 'gemini-flash-lite-latest', 'text', true, true, 20,
    'https://ai.google.dev/gemini-api/docs/pricing'
  );
  perform public.platform_ai_model_registry_upsert(
    'gemini', 'gemini-3.5-flash', 'text', true, true, 30,
    'https://ai.google.dev/gemini-api/docs/pricing'
  );
  perform public.platform_ai_model_registry_upsert(
    'gemini', 'gemini-flash-latest', 'text', true, true, 40,
    'https://ai.google.dev/gemini-api/docs/pricing'
  );

  -- Các model hình ảnh (image): Nano Banana dùng cho AI Studio.
  perform public.platform_ai_model_registry_upsert(
    'gemini', 'gemini-2.5-flash-image', 'image', true, true, 10,
    'https://ai.google.dev/gemini-api/docs/pricing'
  );
end $$;

-- Không NEON/CARBON (trả phí) — không tự động đưa vào danh sách dự phòng miễn phí.
