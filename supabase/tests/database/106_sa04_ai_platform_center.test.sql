-- SA04 AI Platform Center: provider allowlist, cost sync, production gate,
-- dispatch policy quyền, provider status và operation log (service_role ghi, Super Admin đọc).
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000e001', 'sa04-admin@test.local'),
  ('00000000-0000-0000-0000-00000000e002', 'sa04-ordinary@test.local');

insert into public.platform_bootstrap_allowlist(user_id) values ('00000000-0000-0000-0000-00000000e001') on conflict do nothing;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e001","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'bootstrap platform admin for SA04 test');

-- Catalog theo nhà cung cấp: model_id có '/' của Groq hợp lệ, mặc định chưa xác minh chi phí.
select lives_ok($
  select public.platform_ai_model_registry_upsert('groq','openai/gpt-oss-20b','text',false,false,100,null,
    'GPT OSS 20B (Groq)','unknown','https://console.groq.com/docs/models',null,null,null,null,false)
$, 'admin can register catalog model with slash in model id, disabled and not production');
select lives_ok($
  select public.platform_ai_model_registry_upsert('groq','openai/gpt-oss-20b','text',false,true,100,null,
    'GPT OSS 20B (Groq)','unknown','https://console.groq.com/docs/models',null,null,null,null,true)
$, 'catalog-only Groq model may be marked Production but must not enter current Gemini-only runtime');
select throws_ok($
  select public.platform_ai_dispatch_policy_set('text','openai/gpt-oss-20b',array[]::text[],false,true,3,30000)
$, '22023', null, 'provider without an accepted M09 runtime adapter cannot be dispatched');
select is(
  (select cost_status || '/' || production_allowed::text from public.platform_ai_model_registry_list()
    where provider='groq' and model_id='openai/gpt-oss-20b'),
  'unknown/false', 'catalog model stays unverified and out of production by default');

-- Provider ngoài danh mục SA04 bị chặn ở RPC.
select throws_ok($$
  select public.platform_ai_model_registry_upsert('openrouter','some/model','text',false,false,10,null)
$$, '22023', null, 'provider outside SA04 allowlist is rejected');

-- Model có phí không được phép Production khi thiếu URL nguồn giá.
select throws_ok($$
  select public.platform_ai_model_registry_upsert('mistral','mistral-small-latest','text',false,true,10,null,
    'Mistral Small','paid',null,null,null,null,null,true)
$$, '22023', null, 'paid model needs pricing source before production');

-- Free verified vẫn cần bằng chứng HTTPS (hợp đồng cũ giữ nguyên).
select throws_ok($$
  select public.platform_ai_model_registry_upsert('groq','openai/gpt-oss-120b','text',true,true,20,null)
$$, '22023', null, 'free_verified without source is rejected');

-- Runtime gate: chỉ model free_verified + enabled + production mới vào svc list.
select lives_ok($$
  select public.platform_ai_model_registry_upsert('gemini','gemini-sa04-rt','text',true,true,10,
    'https://ai.google.dev/gemini-api/docs/pricing','Gemini SA04 RT','free_verified',null,null,null,null,null,false)
$$, 'admin registers free model without production permission');
set local role service_role;
select ok('gemini-sa04-rt' <> all(coalesce(public.svc_platform_ai_approved_models('gemini','text'), '{}'::text[])),
  'free model without production_allowed is excluded from runtime');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e001","role":"authenticated"}';
select lives_ok($$
  select public.platform_ai_model_registry_upsert('gemini','gemini-sa04-rt','text',true,true,10,
    'https://ai.google.dev/gemini-api/docs/pricing','Gemini SA04 RT','free_verified',null,null,null,null,null,true)
$$, 'admin allows the free model for production');
set local role service_role;
select ok('gemini-sa04-rt' = any(public.svc_platform_ai_approved_models('gemini','text')),
  'free + enabled + production model reaches runtime');
reset role;

-- Ghi trực tiếp trái hợp đồng cost sync phải bị CHECK chặn.
set local role service_role;
select throws_ok($$
  insert into public.platform_ai_models (provider, model_id, capability, cost_status, free_tier)
  values ('groq','openai/gpt-oss-120b','text','paid',true)
$$, '23514', null, 'paid cost with free_tier=true violates cost sync check');
reset role;

-- Điều phối: primary hợp lệ lưu được; model có phí không vào khi allow_paid=false.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e001","role":"authenticated"}';
select lives_ok($$
  select public.platform_ai_dispatch_policy_set('text','gemini-sa04-rt',array[]::text[],false,true,3,30000)
$$, 'admin saves dispatch policy with eligible primary');
select lives_ok($
  select public.platform_ai_model_registry_upsert('mistral','mistral-small-latest','text',false,true,10,null,
    'Mistral Small','paid','https://docs.mistral.ai/inference/pricing',0.15,0.6,null,null,true)
$, 'admin registers paid model with pricing source and production permission');
select lives_ok($
  select public.platform_ai_model_registry_upsert('groq','openai/gpt-oss-120b','text',false,true,20,null,
    'GPT OSS 120B (Groq)','unknown','https://console.groq.com/docs/models',null,null,null,null,true)
$, 'admin can register unknown-cost model but runtime must not use it by default');
select lives_ok($
  select public.platform_ai_model_registry_upsert('cloudflare','@cf/meta/llama-3.1-8b-instruct','text',false,true,30,null,
    'Llama 3.1 8B Instruct','trial_quota','https://developers.cloudflare.com/workers-ai/platform/pricing',null,null,null,null,true)
$, 'admin can register trial-quota model but runtime must not use it by default');
select throws_ok($
  select public.platform_ai_dispatch_policy_set('text','gemini-sa04-rt',array['mistral-small-latest'],false,true,3,30000)
$, '22023', null, 'paid fallback blocked when allow_paid_fallback=false');
select throws_ok($
  select public.platform_ai_dispatch_policy_set('text','gemini-sa04-rt',array['openai/gpt-oss-120b'],false,true,3,30000)
$, '22023', null, 'unknown-cost model blocked when paid fallback is disabled');
select throws_ok($
  select public.platform_ai_dispatch_policy_set('text','gemini-sa04-rt',array['@cf/meta/llama-3.1-8b-instruct'],false,true,3,30000)
$, '22023', null, 'trial-quota model blocked when paid fallback is disabled');
select lives_ok($$
  select public.platform_ai_dispatch_policy_set('text','gemini-sa04-rt',array['mistral-small-latest'],true,true,3,30000)
$$, 'paid fallback allowed only after explicit allow_paid_fallback=true');

-- Provider status: Super Admin thấy đúng 4 nhà cung cấp đã phê duyệt.
select is((select count(*)::int from public.platform_ai_provider_status_list()), 4,
  'provider status lists exactly the four approved providers');

-- Connection record: admin ghi được, model chuyển trạng thái connected.
select lives_ok($$
  select public.platform_ai_connection_record('gemini', true, 42, null)
$$, 'admin records successful connection probe');
select is(
  (select connection_status from public.platform_ai_model_registry_list()
    where model_id='gemini-sa04-rt'),
  'connected', 'enabled model reflects recorded connection status');

-- Nhật ký vận hành: authenticated không đọc/ghi trực tiếp; service_role ghi, Super Admin đọc.
select throws_ok($$ select * from public.platform_ai_operation_logs $$, '42501', null,
  'authenticated cannot read operation logs directly');
reset role;
set local role service_role;
select lives_ok($$
  select public.svc_platform_ai_operation_log(null,'gemini','gemini-sa04-rt','text','success',120,1,'quota_or_rate_limit (429)',null)
$$, 'service role writes sanitized operation log');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e001","role":"authenticated"}';
select is((select count(*)::int from public.platform_ai_operation_logs_list(10)
  where model_id='gemini-sa04-rt' and fallback_count=1), 1, 'platform admin reads operation log');

-- Người dùng thường: mọi RPC SA04 đều bị chặn 42501.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e002","role":"authenticated"}';
select throws_ok($$ select * from public.platform_ai_provider_status_list() $$, '42501', null,
  'ordinary user cannot list provider status');
select throws_ok($$ select * from public.platform_ai_operation_logs_list(10) $$, '42501', null,
  'ordinary user cannot read operation logs');
select throws_ok($$
  select public.platform_ai_dispatch_policy_set('text','gemini-sa04-rt',array[]::text[],false,true,3,30000)
$$, '42501', null, 'ordinary user cannot set dispatch policy');
select throws_ok($$
  select public.platform_ai_connection_record('gemini', true, 1, null)
$$, '42501', null, 'ordinary user cannot record connection result');
reset role;

select * from finish();
rollback;
