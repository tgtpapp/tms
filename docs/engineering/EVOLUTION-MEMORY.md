# Evolution Memory — AI Coding Agents

> Chỉ dành cho coding agents trong repository. Đây là tri thức kỹ thuật có nguồn gốc; không phải bộ nhớ runtime của TMS và tuyệt đối không chứa dữ liệu, credential hoặc nội dung riêng của tenant.

## Cách sử dụng

1. Đọc `AGENTS.md` và `CLAUDE.md` trước khi làm việc.
2. Tìm theo module, lỗi, công cụ và workflow liên quan; chỉ đọc mục phù hợp.
3. Ghi bài học có giá trị tái sử dụng sau sự cố/thử nghiệm; không ghi nhật ký thao tác vụn vặt.
4. Phân biệt rõ **Đã xác nhận**, **Giả thuyết**, **Chưa kiểm chứng**. Gắn liên kết commit, PR hoặc workflow khi có.
5. Trạng thái hiện tại của PR, branch, CI và deploy phải được kiểm tra trực tiếp trên GitHub; các ghi chép bên dưới là lịch sử, không phải trạng thái hiện hành.

## Mẫu ghi bài học

- **ID / Ngày:**
- **Nhiệm vụ / phạm vi:**
- **Triệu chứng và bằng chứng:**
- **Nguyên nhân gốc:** (ghi rõ mức độ xác nhận)
- **Giải pháp đã thử:**
- **Kết quả:**
- **Known-good baseline / rollback:**
- **Bài học tái sử dụng:**
- **Phòng ngừa cho lần sau:**
- **Liên kết bằng chứng:**

---

## EM-003 — Gemini Live từ chối mở phiên vì đặt hai trường oneof của VoiceConfig

- **ID / Ngày:** EM-003 / 2026-12-20.
- **Nhiệm vụ / phạm vi:** Trợ lý AI giọng nói (Gemini Live) — cấu hình `speechConfig` trong `supabase/functions/_shared/ai_live.ts`.
- **Triệu chứng và bằng chứng:** Màn hình báo: "Gemini từ chối mở phiên: Invalid value at 'auth_token.bidi_generate_content_setup.generation_config.speech_config.voice_config' (oneof), oneof field 'voice_config' is already set. Cannot set 'voice'".
- **Nguyên nhân gốc:** **Đã xác nhận từ thông báo lỗi và code:** `voiceConfig` đặt đồng thời `prebuiltVoiceConfig` và `voice`; hai trường này là một oneof nên máy chủ từ chối khi tạo ephemeral token.
- **Giải pháp đã thử:** Bỏ trường `voice`, chỉ giữ `prebuiltVoiceConfig.voiceName`; cập nhật test `liveAudio.test.ts` khẳng định `voiceConfig` chỉ có đúng một trường.
- **Kết quả:** `npm run test:unit` 332/332 PASS, `npm run typecheck` PASS (trên nhánh làm việc). Chưa kiểm chứng trên Production/Gemini thật.
- **Known-good baseline / rollback:** revert commit sửa `ai_live.ts` để quay lại trạng thái trước (đang lỗi).
- **Bài học tái sử dụng:** trước khi thêm "đường tương thích" cho một trường API, kiểm tra proto: các trường trong `oneof` không được đặt cùng nhau, dù cùng giá trị.
- **Phòng ngừa cho lần sau:** test cấu trúc setup phải khẳng định đúng số trường trong mỗi oneof; đọc thông báo lỗi `(oneof)` như dấu hiệu gửi thừa trường.
- **Liên kết bằng chứng:** ảnh chụp màn hình lỗi do người dùng gửi (Screenshot_20261220_150049_Chrome.jpg).
- **Cập nhật 2026-12-20 (xem EM-005):** lỗi vẫn hiện trên Production vì bản Edge Function đã sửa CHƯA được deploy; đồng thời đã thêm bộ soi cấu trúc + chốt chặn trong mã.

---

## PR #414 — Super Admin độc lập: API Key Vault cách ly tenant + OTP claim Chủ nhà xe

- **ID / Ngày:** PR #414 / 2026-12-20.
- **Nhiệm vụ / phạm vi:** `supabase/migrations/20261231000000`, `supabase/migrations/20261231010000`, `supabase/tests/database/108_super_admin_on_off_subscription_key_isolation.test.sql`, `supabase/functions/platform-infrastructure/index.ts`, `web/src/lib/superAdmin.ts`, `web/src/screens/SuperAdminTenants.tsx`.
- **Thay đổi bảo mật P0:**
  1. `app.sync_provider_secret_scope()` viết bằng IF/ELSE (không ternary, không COALESCE trộn UUID/TEXT).
  2. RLS policy trên `app.provider_credentials`: platform scope chỉ `is_platform_admin()` + `tenant_id IS NULL`; tenant scope ràng buộc `tenant_id = app.current_tenant_id()`; không có điều kiện `or true`.
  3. RPC `platform_provider_secret_set/status/revoke`: kiểm tra `is_platform_admin()` (platform) và `app.current_tenant_id()` (tenant) bên trong hàm; không tin `tenant_id` từ frontend; không trả plaintext.
  4. `svc_platform_provider_secret`: chỉ grant `service_role`; platform chỉ đọc `tenant_id IS NULL`; tenant chỉ đọc key của chính tenant.
  5. `platform_claim_owner`: xác minh SMS từ `auth.users` (không tin frontend gửi số điện thoại); OTP hết hạn, giới hạn attempts; Super Admin không thể tự nhận quyền Chủ nhà xe.
  6. pgTAP test 108: kiểm tra cách ly tenant API Key, không dùng `or true`.
- **Edge Function:** `platform-infrastructure` bổ sung actions `set_secret`, `get_secret_status`, `revoke_secret`.
- **Frontend:** `SuperAdminTenants.tsx` nút kiểm tra API Key Vault theo tenant (không trả plaintext).