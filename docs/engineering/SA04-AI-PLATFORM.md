# SA04 – AI Platform Center (bằng chứng triển khai)

## Phạm vi file (đối chiếu MODULE-OWNERSHIP-MAP: SA04)
- `web/src/screens/SuperAdminAiModels.tsx` — giao diện 5 khu vực A–E.
- `web/src/lib/superAdmin.ts` — client registry/policy/logs/provider-check (SA04 phần).
- `web/src/lib/aiProviderCatalog.ts` — danh mục 4 provider đã phê duyệt + model theo provider.
- `web/src/screens/SuperAdminControlCenter.css` — style SA04 (token --sa-*, dark qua html[data-mode='dark']).
- `supabase/functions/platform-infrastructure/index.ts` — action `ai_provider_check` (phần provider credentials của SA04).
- `supabase/functions/_shared/ai_dispatcher.ts` — điều phối dùng chung (phân loại lỗi, xếp hạng, chạy có giới hạn).
- `supabase/functions/_shared/ai_chat.ts` — bỏ nhánh OpenAI-compatible dùng chung; dùng classifier dùng chung. Luồng Gemini tenant giữ nguyên.
- `supabase/functions/ai-chat/index.ts` — ghi nhật ký vận hành SA04 (best-effort).
- `supabase/migrations/20270120000000_sa04_ai_platform_center.sql` — schema/RPC SA04.
- `supabase/tests/database/106_sa04_ai_platform_center.test.sql` — pgTAP (chạy ở CI có Supabase local).
- `web/tests/unit/sa04AiPlatform.test.ts` — unit test dispatcher/catalog/ranh giới OpenRouter.
- `web/vite.config.ts` — server/preview allowedHosts (chỉ dev/preview, không ảnh hưởng build production).
- `web/package.json` — đăng ký file test mới vào test:unit.

## Hiện trạng Production đã xác minh (chỉ đọc, 2026-12-29)
- Project `vnqkmaauqygnckgtshus`: cột `tenants.openrouter_fallback_enabled` không còn tồn tại (0).
- `platform_ai_models`: 0 dòng provider ngoài danh mục; đúng 5 dòng Gemini text free+enabled.
- `app.infrastructure_providers` thuộc category `ai_providers`: 0 dòng; khóa nền tảng: 0.
- Migration ledger mới nhất đã áp: 20270118000000 (20270119000000 chưa áp — ngoài phạm vi SA04).

## OpenRouter
- Đã loại khỏi: subscription config (migration 20270113, đã chạy Production), registry (0 dòng),
  lựa chọn UI (catalog SA04 chỉ gồm gemini/groq/cloudflare/mistral), runtime Hỏi AI
  (nhánh chat/completions + HTTP-Referer đã xóa trong ai_chat.ts), fallback (classifier SA04).
- Từ "OpenRouter" còn xuất hiện trong CLAUDE.md §20.5, SA05 review và prompt cấm dùng cho coding
  (SA05) — đó là danh sách cấm theo CLAUDE.md, không phải đường thực thi hay lựa chọn provider.
- Migration lịch sử 20261221 chứa tên cột cũ; không sửa lịch sử, migration 20270113 đã DROP cột.

## Kiểm chứng đã chạy
- `npm run typecheck` — PASS.
- `npm run test:unit` — 418/418 PASS (gồm 11 test SA04 mới: phân loại lỗi, chặn model có phí,
  không chọn được OpenRouter, fallback mock, giới hạn attempts/thời gian).
- Mock trực tiếp `runAiChat` (fetch giả): 429 ở model miễn phí → fallback model tenant thành công,
  ghi đúng model thực tế; 403 → dừng sau đúng 1 lượt gọi; entry AI_PROVIDERS ngoài Gemini bị bỏ qua.
- `npm run build:admin` — PASS; `npm run build` (TMS tenant) — PASS.
- esbuild parse/bundle 4 file Edge Function đã sửa — PASS.
- pglast parse migration + pgTAP test — PASS cú pháp tĩnh.
- Preview Super Admin cục bộ HTTP 200 (sau cổng đăng nhập Super Admin).

## Chưa chạy được trong sandbox (điền ở CI/môi trường có Supabase local)
- Migration đã chạy thật trên PostgreSQL 17 tạm (pgserver + stub auth/app tối thiểu) sau 2 lần sửa:
  (1) tham số mặc định ở đầu hàm `svc_platform_ai_operation_log` khiến Postgres từ chối tạo hàm;
  (2) CHECK allowlist trên provider fail khi còn dòng legacy — đổi thành "ngoài danh mục chỉ được
  tồn tại khi đã tắt". Kết quả: áp migration, backfill, vô hiệu hóa dòng rogue, RPC guard,
  policy sync priority, provider status, connection record, oplog đều PASS.
- pgTAP đã chạy thật trên PostgreSQL tạm (pgtap 1.3.3 cài từ GitHub, service_role BYPASSRLS
  đúng chuẩn Supabase, stub tối thiểu cho auth/bootstrap): 105 **11/11 PASS** (kể cả chạy sau
  migration SA04) và 106 **25/25 PASS**. Seed catalog chỉ chạy khi đã có Super Admin thật
  (đúng quy ước seed 20270111) để không phá assertion đếm số dòng của 105 trên DB kiểm thử sạch.
- Kiểm tra kết nối provider thật bằng khóa thật: NOT RUN — chưa có khóa nền tảng nào được cấu hình;
  endpoint kiểm tra dùng GET /models (không sinh token) khi có khóa.
- UI sau đăng nhập Super Admin thật + responsive/dark trực quan: NOT RUN (token dark/light dùng
  chung --sa-* đã có sẵn trong SuperAdminControlCenter.css).

- Seed catalog Groq/Mistral/Cloudflare/Gemini mới đều disabled + production_allowed=false;
- Seed catalog Groq/Mistral/Cloudflare/Gemini mới đều disabled + production_allowed=false;
  không gắn free_verified khi chưa có bằng chứng. Groq llama-3.3-70b/3.1-8b đã đóng cửa miễn phí
  (16/08/2026) nên không đưa vào danh mục; Mistral API là trả phí nên để cost_status='paid'.
- Khóa Gemini riêng tenant qua Vault giữ nguyên; SA04 chỉ quản lý khóa nền tảng (scope platform),
  không đọc/ghi khóa tenant trong màn hình này.
