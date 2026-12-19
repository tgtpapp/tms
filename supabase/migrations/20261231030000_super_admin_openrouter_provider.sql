-- =====================================================================
-- Super Admin: thêm OpenRouter là provider bổ sung (PHẦN III.5)
-- ---------------------------------------------------------------------
-- OpenRouter là provider MỚI, không thay thế Gemini/Groq/Cloudflare/Mistral.
-- Chỉ dùng model/provider được đánh dấu miễn phí (giá input/output = 0).
-- Seed provider + phân loại model miễn phí (metadata công khai, không secret).
-- =====================================================================

-- Thêm provider OpenRouter (nếu chưa có).
insert into app.infrastructure_providers (id, category_id, name, display_name, adapter_type, is_active)
select
  '00000000-0000-0000-0000-0000000000fa',
  (select id from app.infrastructure_categories where code = 'ai_providers'),
  'openrouter',
  'OpenRouter',
  'openrouter',
  false   -- mặc định OFF, chỉ bật sau khi xác minh và phê duyệt
on conflict (id) do update set
  display_name = excluded.display_name,
  adapter_type = excluded.adapter_type;

-- Provider metadata: trạng thái xác minh miễn phí (metadata công khai, không secret).
insert into app.infrastructure_components (provider_id, category_id, name, component_type, config, status)
select
  '00000000-0000-0000-0000-0000000000fa',
  (select id from app.infrastructure_categories where code = 'ai_providers'),
  'models',
  'metadata',
  jsonb_build_object(
    'verified_free', false,
    'verified_at', null,
    'source', 'https://openrouter.ai/docs/models',
    'policy', 'chỉ tự động dùng model có giá input/output bằng 0; không xác minh được giá thì không dùng'
  ),
  'pending'
on conflict do nothing;
