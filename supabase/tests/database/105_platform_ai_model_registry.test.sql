-- Platform AI model registry: Super Admin writes, service-role-only runtime reads,
-- explicit free-tier evidence and no direct browser table access.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000d001', 'platform-ai-admin@test.local'),
  ('00000000-0000-0000-0000-00000000d002', 'ordinary-user@test.local');

insert into public.platform_bootstrap_allowlist(user_id) values ('00000000-0000-0000-0000-00000000d001') on conflict do nothing;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000d001","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'bootstrap platform admin for registry test');
select lives_ok($$ select public.platform_ai_model_registry_upsert('gemini','gemini-3.5-flash-lite','text',true,true,10,'https://ai.google.dev/gemini-api/docs/pricing') $$,
  'platform admin can attest and enable free text model with source');
select lives_ok($$ select public.platform_ai_model_registry_upsert('gemini','gemini-3-pro-image','image',true,true,1,'https://ai.google.dev/gemini-api/docs/pricing') $$,
  'image provider fallback can be enabled only after explicit free-tier verification');
-- Danh mục nền tảng còn có model ảnh/live do migration cấp phát AI ghi nhận (chưa xác minh giá),
-- nên chỉ khẳng định đúng hai model kiểm thử này có mặt thay vì đếm toàn bộ.
select is((select count(*)::int from public.platform_ai_model_registry_list()
            where model_id in ('gemini-3.5-flash-lite', 'gemini-3-pro-image')), 2,
  'platform admin lists registry models');
select throws_ok($$ select public.platform_ai_model_registry_upsert('gemini','gemini-3.1-flash-lite','text',true,true,20,null) $$,
  '22023', null, 'free model cannot be approved without a source URL');
select throws_ok($$ select * from public.platform_ai_models $$, '42501', null, 'authenticated cannot read registry table directly');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000d002","role":"authenticated"}';
select throws_ok($$ select * from public.platform_ai_model_registry_list() $$, '42501', null, 'ordinary user cannot list platform models');
select throws_ok($$ select public.platform_ai_model_registry_upsert('gemini','gemini-3.1-flash-lite','text',true,true,20,'https://ai.google.dev/gemini-api/docs/pricing') $$,
  '42501', null, 'ordinary user cannot approve or change models');
reset role;

set local role service_role;
select throws_ok($$ insert into public.platform_ai_models (provider, model_id, capability, free_tier, enabled)
  values ('gemini','gemini-unverified-model','text',true,true) $$,
  '23514', null, 'free tier cannot be enabled without non-null evidence and verifier');
-- Bootstrap cấp sẵn danh mục model free đã xác minh (migration 20270115090000), nên runtime
-- nhận đúng tập đã xác minh: model kiểm thử (ưu tiên 10) rồi tới các model seed theo ưu tiên.
select is(public.svc_platform_ai_approved_models('gemini','text'),
  array['gemini-3.5-flash-lite','gemini-helium','gemini-4-hydrogen','gemini-3.8-flash','gemini-3.6-flash']::text[],
  'runtime receives only enabled free-attested models for exact capability');
select is(public.svc_platform_ai_approved_models('gemini','image'), array['gemini-3-pro-image']::text[], 'runtime returns only approved free image-capability model');
reset role;

select * from finish();
rollback;
