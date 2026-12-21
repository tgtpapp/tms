-- Seed model Gemini miễn phí, đã được Super Admin phê duyệt trên nền tảng.
-- Chỉ dùng cho fallback trong AI Worker; không phải model trả phí.
insert into public.platform_ai_models (provider, model, capability, free_tier, verified, priority) values
  ('gemini', 'gemini-3.5-flash-lite', 'text', true, true, 10),
  ('gemini', 'gemini-flash-lite-latest', 'text', true, true, 20),
  ('gemini', 'gemini-3.5-flash', 'text', true, true, 30),
  ('gemini', 'gemini-flash-latest', 'text', true, true, 40),
  ('gemini', 'gemini-2.5-flash-image', 'image', true, true, 10)
on conflict (provider, model, capability) do nothing;
