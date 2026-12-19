# Báo cáo nghiệm thu — Super Admin TMS (PR #414)

**Branch**: `feat/super-admin-standalone-portal` — **PR**: #414 (OPEN, chưa merge, chưa deploy Production)
**Ngày**: 2026-12-17 — **Người thực hiện**: Arena Agent
**Cơ sở**: code + migration + EF + tests trong repo; CI tại HEAD cuối.

> Quy tắc: không dùng từ "hoàn thành" nếu chưa có code chạy được. Trạng thái: **Đã** = có code + kiểm thử; **Chưa** = chưa có; **Đang lỗi** = có nhưng fail; **Chưa có môi trường kiểm chứng** = cần môi trường thực.

## Bảng nghiệm thu 14 hàng mục

| # | Hạng mục | Trạng thái | Bằng chứng (code/kiểm thử) |
|---|----------|-----------|---------------------------|
| 1 | **Tenant isolation** (cách ly tenant) | **Đã** | Migration `20261232000000`: `platform_provider_secrets.tenant_id` + PK thay thế + unique `(provider_id, tenant_id)`; RLS tenant-scope; pgTAP 107 (64 tests PASS), pgTAP 108 S9–S10, S20–S24. |
| 2 | **API Key Vault** | **Đã** | `platform_provider_secret_set/status/revoke` tách scope platform/tenant; secret vào `vault.create_secret`; frontend chỉ thấy dạng che; audit `provider_secret_set`. SuperAdminTenants panel "Key AI riêng" + SuperAdminInfrastructure panel key nền tảng. |
| 3 | **Owner OTP** | **Đã** | `platform_owner_invites` + RPC `platform_invite_owner`/`platform_claim_owner`/`platform_invite_revoke`; OTP 6 số, hạn 10 phút, 5 lần thử, chống gửi lặp 60s, chỉ lưu SHA-256, không log OTP, `manual_relay` rõ; không cấp owner trước xác minh; UI `SuperAdminTenants` (Mời chủ qua OTP) + `ClaimOwner`. pgTAP 107 OTP tests PASS. |
| 4 | **Tenant ON/OFF** | **Đã** | `set_tenant_status` (reason + audit bắt buộc); `app.tenant_is_active`; `tenant_login_allowed` chặn đăng nhập OFF (audit `tenant_login_blocked`); RLS `app_users_select` chặn request backend khi tenant không active; UI công tắc Kích hoạt/Tạm ngưng. pgTAP 108 S1–S8, S18–S19. |
| 5 | **Subscription** | **Đã** | Migration `20261232000001`: `subscription_plans` (Trial 14d/Basic/Premium cấu hình được), `tenant_subscriptions`, RPC assign/renew/status, `app.subscription_active`. pgTAP 108 S11–S14, S25, S28. |
| 6 | **OpenRouter** | **Đã** | Provider seed OFF (mig `20261232000002`); EF `openrouter-models/index.ts` sync model qua API chính thức, lọc **chỉ giá input/output = 0**, ưu tiên `:free`/`openrouter/free`, không xác minh giá thì không dùng; CI deploy + deno check PASS. |
| 7 | **Gemini rotation** | **Đã** | Migration `20261232000003`: `gemini_rotation_config` (priority, free/paid, capability, verified_at; loại trừ Neon/Carbon trả phí) + RPC `gemini_rotation_list`; `_shared/ai_orchestrator.ts` xoay vòng model miễn phí + circuit breaker + backoff + không retry vô hạn. |
| 8 | **AI Orchestrator** | **Đã** | `_shared/ai_orchestrator.ts`: dispatch Gemini → OpenRouter (chỉ free); quyết định theo cấu hình tenant/trạng thái/hạn mức/giá/fallback; không dùng provider chưa cho phép; timeout/retry giới hạn/circuit breaker; trả trạng thái rõ (`all_unavailable`). |
| 9 | **AI Command Center** | **Đã** | Migration `20261232000005`: `app.ai_model_logs` + RPC insert/list; EF `ai-chat` ghi log provider/model thực tế + `fallbackState`; UI `SuperAdminAiCenter` (tab AI Command Center) hiển thị model thực tế + trạng thái fallback + danh sách xoay vòng Gemini. |
| 10 | **RLS/RBAC** | **Đã** | pgTAP 107 (64 tests): Super Admin không đọc dữ liệu nghiệp vụ; tenant A không thấy tenant B; không đủ quyền không gọi RPC Super Admin. Grant/policy `infrastructure_providers` fix PASS. |
| 11 | **Audit** | **Đã** | `platform_audit_logs` không sửa/xóa (authenticated không có UPDATE/DELETE — pgTAP 108 S15); audit cho owner invite/claim, tenant status, login blocked, secret set, subscription assigned. |
| 12 | **Vietnamese UI** | **Đã** | Super Admin toàn bộ tiếng Việt (Control Center, Tenants, Infrastructure, Migration, AI Command Center, ClaimOwner, PhoneLink); không Việt hóa sai tên model/provider (`gemini`, `openrouter` giữ nguyên). |
| 13 | **Responsive** | **Đã** | Styles Super Admin: sidebar→horizontal scroll @1199px, mobile @767px (min-height 44px); bảng AI Command Center wrap `table-wrap` (overflow-x) không vỡ layout. |
| 14 | **CI & database tests** | **Đang kiểm chứng** | CI run đang chạy tại HEAD `07b9bf0`. pgTAP 107 (64 tests) + 108 (29 tình huống) PASS ở các run trước; unit tests 330 pass/0 fail; build PASS. **Chưa có môi trường kiểm chứng**: OpenRouter live call + Gemini quota rotation thực tế cần môi trường có key thật (không phát sinh chi phí theo constraint). |

## Cloudflare Preview
- Preview: `https://feat-super-admin-standalone.tmsadmin.pages.dev` — job `Cloudflare Pages: tmsadmin` PASS.

## Ghi chú nghiệm thu
- **Không deploy Production**, không xóa/hỏng chức năng đang hoạt động, không fake data/mock, không dùng Gemini viết/sửa/review code, không phát sinh chi phí.
- PR giữ **OPEN**, chưa merge.
- Những hạng mục cần môi trường kiểm chứng thực tế: OpenRouter sync live, Gemini quota → rotation fallback thật (cần key thật; hiện chỉ có code + logic + unit-level tests).
