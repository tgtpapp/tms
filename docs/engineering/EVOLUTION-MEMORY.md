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

---

## EM-005 — Sửa trong mã nhưng lỗi oneof vẫn còn: job deploy Supabase đỏ ở bước migration

- **ID / Ngày:** EM-005 / 2026-12-20.
- **Nhiệm vụ / phạm vi:** Trợ lý AI giọng nói (panel "Hỏi AI" → phiên Gemini Live) — `supabase/functions/_shared/ai_live.ts` và `supabase/functions/gemini-live-token/index.ts`.
- **Triệu chứng và bằng chứng:** Người dùng vẫn thấy "Gemini từ chối mở phiên: Invalid value at 'auth_token.bidi_generate_content_setup.generation_config.speech_config.voice_config' (oneof), oneof field 'voice_config' is already set. Cannot set 'voice'". Trong khi đó mã nguồn tại `main` (commit 26083f46) đã chỉ gửi `prebuiltVoiceConfig.voiceName`. **Đã xác nhận từ API GitHub Actions:** lần chạy [50609211235](https://github.com/tgtpapp/tms/actions/runs/50609211235) (merge PR #426) — job "Đưa database + Edge Function lên Supabase (bản chạy thật)" (job 156163632536) **failure ở bước 8 "Đưa migration mới lên (chỉ thêm, không xóa dữ liệu)"**, nên bước 15 "Đưa Edge Function lên" (có `supabase functions deploy gemini-live-token`) bị **skipped**. Production vẫn chạy bản hàm cũ có `voice` cạnh `prebuiltVoiceConfig` → đúng thông báo oneof.
- **Nguyên nhân gốc:** Hai nguyên nhân xếp tầng. (1) **Đã xác nhận:** lỗi oneof là do bản hàm cũ còn chạy trên Production, không phải do mã hiện tại. (2) **Chưa xác nhận:** nội dung lỗi của `supabase db push --include-all --yes` — không tải được log job (`results-receiver.actions.githubusercontent.com` không truy cập được từ môi trường agent); chỉ suy ra từ trạng thái step.
- **Tái hiện:** chạy lại job deploy (`gh run rerun 50609211235 --failed` → job 156195385491) đỏ **đúng bước migration** lần thứ hai ⇒ lỗi xác định, không phải mạng chập chờn. Log vẫn không tải được từ môi trường agent.
- **Giải pháp đã thử (chẩn đoán):** bọc bước `supabase db push` trong `.github/workflows/ci.yml` để in các dòng lỗi then chốt thành `::error::` (chú thích của lần chạy — đọc được qua API/Annotations, giống cách bước pgTAP đang làm), giữ nguyên mã thoát nên job vẫn đỏ thật khi push lỗi.
- **Giải pháp đã thử (mã):** Gom về MỘT đường dựng giọng `buildLiveSpeechConfig()` (chỉ `voiceConfig.prebuiltVoiceConfig.voiceName`, tên giọng lọc qua `normalizeLiveVoice`); thêm `liveSetupProblems()` soi toàn bộ setup trước khi gửi Google — bắt (a) `voice_config` đặt nhiều hơn một trường oneof, kể cả bản snake_case `prebuilt_voice_config`, (b) mọi khóa snake_case lẫn trong payload REST, bỏ qua tên tham số nghiệp vụ trong `parameters.properties`; Edge Function ghi `console.error` khi phát hiện lỗi cấu trúc. Thêm kiểm thử Node (`web/tests/unit/liveAudio.test.ts`) và Deno (`supabase/tests/unit/ai_live_setup.test.ts`), gồm test khẳng định lỗi oneof bị bắt.
- **Kết quả:** Trong repo: `npm run test:unit` 339/339 PASS, `npm run typecheck` PASS; payload dựng ra chỉ có `{"speechConfig":{"voiceConfig":{"prebuiltVoiceConfig":{"voiceName":"Aoede"}}}`. **Chưa kiểm chứng:** bản deploy mới trên Production và phiên Live thật — còn phụ thuộc job deploy Supabase (đang đỏ ở bước migration; bước này giờ đã tự in lỗi ra chú thích để lần chạy sau đọc được nguyên nhân).
- **Known-good baseline / rollback:** revert các thay đổi `ai_live.ts` / `gemini-live-token` của mục này để về đúng trạng thái EM-003 (vẫn là payload hợp lệ một oneof).
- **Bài học tái dụng:** "sửa xong trong mã" ≠ "hết lỗi trên Production" — phải kiểm tra job deploy của lần chạy CI gần nhất, và đọc kỹ step nào bị **skipped** sau một step đỏ. Đừng sửa lại payload khi payload đã đúng.
- **Phòng ngừa cho lần sau:** (a) test cấu trúc payload phải soi cả oneof lẫn chuẩn đặt tên; (b) khi người dùng báo lỗi lặp lại, đối chiếu phiên bản đang chạy trên Production trước khi sửa mã; (c) sửa nguyên nhân job migration đỏ để Edge Function thực sự được deploy.
- **Liên kết bằng chứng:** [CI run 50609211235](https://github.com/tgtpapp/tms/actions/runs/50609211235), job `156163632536`, PR #426 (merge 26083f46).
- **Đối chiếu hợp đồng API (đọc tài liệu Live API, 2026-12-20) — đã xác nhận:** `POST /v1beta/auth_tokens` là đúng endpoint cho ephemeral token (Live API bắt buộc `v1beta`); payload dùng `bidiGenerateContentSetup`, `uses`, `expireTime`, `newSessionExpireTime`; WebSocket phải là `…v1beta.GenerativeService.BidiGenerateContentConstrained` + `?access_token=` (dùng `BidiGenerateContent` sẽ bị đóng 1008). `VoiceConfig` là **oneof** gồm `prebuilt_voice_config`, `voice` (giọng tạo qua Voices API) và `replicated_voice_config` (mẫu giọng nhân bản) ⇒ chỉ được đặt một. `activityHandling`/`turnCoverage` nằm ở cấp `realtimeInputConfig` (không nằm trong `automaticActivityDetection`). `gemini-3.8-live` có 30 giọng dựng sẵn, gồm `Aoede` (đang dùng). Server đóng phiên sau 120 giây không có hoạt động ⇒ keepalive khi tắt mic trong hook là cần thiết.
- **Độ trễ của Production (đã xác nhận bằng API):** lần deploy Supabase **thành công gần nhất là run [50457102259](https://github.com/tgtpapp/tms/actions/runs/50457102259) lúc 2026-12-19T06:57Z (commit addf305a)**; trong ~120 lần chạy `CI` trên `main` sau đó **không có lần nào deploy thành công** (phần lớn `skipped` vì test đỏ hoặc không đổi `supabase/`, riêng #426 đỏ ở `db push`). Vì vậy DB và toàn bộ Edge Function trên Production đang chậm khoảng một ngày — trước cả bản sửa oneof.
- **Đã loại trừ:** giả thuyết "lệch lịch sử do đổi tên migration" — tệp `lai_xe_multi_choice` được đổi phiên bản `20261230130000` → `20261218021332` ngày 2026-12-18, **trước** lần deploy thành công cuối (2026-12-19), nên Production đã biết đúng phiên bản hiện có.
- **Giả thuyết còn lại (chưa xác nhận):** 5 migration đang chờ (`20261219160000`, `20261219170000`, `20261219190000`, `20261230160000`, `20261231170000`) chạy được trên DB local rỗng và trong job test, nhưng có thể lỗi với **dữ liệu thật** trên Production. Bước `db push` giờ in cả `supabase migration list --db-url` khi đỏ, để phân biệt "lệch lịch sử" (cần `supabase migration repair`) với "migration lỗi vì dữ liệu".
- **Kiểm thử bổ sung:** test khẳng định đúng **tập khóa camelCase** của setup (`model`, `systemInstruction`, `tools`, `generationConfig`, `realtimeInputConfig`, `inputAudioTranscription`, `outputAudioTranscription`, `contextWindowCompression`) và của `realtimeInputConfig`; test `replicatedVoiceConfig`/`replicated_voice_config` bị bắt như một nhánh khác của cùng oneof.

---

## EM-004 — CI đỏ vì E2E còn mong đợi quy tắc GPLX cũ

- **ID / Ngày:** EM-004 / 2026-12-20.
- **Nhiệm vụ / phạm vi:** Pipeline deploy chặn ở bước "Chạy kiểm thử giao diện" (Playwright) trên `main`.
- **Triệu chứng và bằng chứng:** Annotation của job CI: `web/e2e/dang-nhap-phan-quyen.spec.ts:1265` — "Lái xe chưa có GPLX phải tạo cảnh báo: {saved:true, warnings:[]}". Job deploy Edge Function bị bỏ qua vì test đỏ, nên lỗi "oneof voice_config" vẫn còn trên Production.
- **Nguyên nhân gốc:** **Đã xác nhận:** migration `20261219190000_simplify_dispatch_assignment_rules.sql` (cùng commit a0fefcc) bỏ kiểm tra hồ sơ khi xếp xe, nên `assign_trip` luôn trả `saved:true`; test E2E vẫn mong cảnh báo GPLX. Hai phần cùng một squash commit nên không ai đối chiếu.
- **Giải pháp đã thử:** Chủ dự án chọn giữ quy tắc mới; đổi test sang kỳ vọng `saved:true`, bỏ bước cảnh báo/"Vẫn lưu".
- **Kết quả:** typecheck PASS; `playwright --list` nạp được. Chưa chạy E2E đầy đủ (không có DB local). Chưa xác nhận CI xanh.
- **Known-good baseline / rollback:** revert commit sửa test để quay lại kỳ vọng cảnh báo GPLX (khi đó phải khôi phục kiểm tra trong `assign_trip`).
- **Bài học tái sử dụng:** khi đổi quy tắc nghiệp vụ trong migration, phải cập nhật E2E cùng lúc; đọc annotation CI trên GitHub (API `check-runs/{id}/annotations`) khi không tải được log.
- **Phòng ngừa cho lần sau:** tìm các test E2E tham chiếu chuỗi/hành vi bị đổi trước khi merge migration nghiệp vụ.
- **Liên kết bằng chứng:** [CI run 50600696392](https://github.com/tgtpapp/tms/actions/runs/50600696392).

---

## EM-002 — Production deploy bị che trạng thái và CI chạy kiểm thử nặng không cần thiết

- **ID / Ngày:** EM-002 / 2026-12-20.
- **Nhiệm vụ / phạm vi:** Rà soát luồng deploy Cloudflare Pages + Supabase trong `.github/workflows/ci.yml` và các quy tắc triển khai của repo.
- **Triệu chứng và bằng chứng:** **Đã xác nhận từ code:** nhánh thiếu `CLOUDFLARE_API_TOKEN` trước đây ghi notice, đặt `ok=false` rồi `exit 0`, khiến job deploy có thể xanh dù toàn bộ bước build/deploy bị bỏ qua. Các bước khởi động Supabase local, mô phỏng project, chạy Edge Function và Playwright trước đây chạy cả khi không có thay đổi `supabase/`. Bộ lọc thay đổi còn coi mọi sửa đổi `.github/` là thay đổi database. Workflow-level concurrency giữ cả lượt CI main cũ, khiến các lượt mới xếp hàng phía sau. **Bằng chứng chạy:** [workflow run 50574601473](https://github.com/tgtpapp/tms/actions/runs/50574601473) đã chạy full local DB/E2E; TypeScript/build và các bước DB trước Playwright đều đạt, nhưng Playwright thất bại ở kiểm tra thông báo cập nhật và trạng thái phiên bản tài liệu Kho tri thức; vì test job thất bại, hai job deploy bị skip.
- **Nguyên nhân gốc:** **Đã xác nhận:** điều kiện workflow không khớp ý định trong comment; deploy Cloudflare có đường thoát thành công giả khi thiếu credential; test nặng không được gắn đầy đủ với output thay đổi Supabase; concurrency đặt ở cấp workflow thay vì chỉ ở job cần tuần tự.
- **Giải pháp đã thử:** bỏ job Preview PR khỏi workflow mặc định; thiếu Cloudflare token chuyển thành lỗi rõ ràng; chỉ đánh dấu cần deploy Supabase khi diff có file `supabase/`; chỉ chạy Supabase CLI/local DB/Edge/Playwright khi output thay đổi Supabase là true; pull request so sánh với base SHA; chuyển concurrency sang job test và giữ hàng đợi riêng cho deploy Production.
- **Kết quả:** các thay đổi workflow đã được commit trực tiếp lên `main`; workflow mới đã được GitHub nhận và tạo run. **Chưa xác nhận:** run cuối cùng sau các chỉnh sửa chưa hoàn tất tại thời điểm ghi mục này; chưa xác minh secret Cloudflare thực tế có đủ quyền. Không coi deploy thành công cho tới khi có URL Production và SHA được xác nhận.
- **Known-good baseline / rollback:** giữ nguyên thứ tự deploy Supabase trước Cloudflare Pages; không bỏ kiểm tra pgTAP/Deno khi có thay đổi Supabase. Có thể revert các commit workflow của ngày 2026-12-20 nếu cần, nhưng phải giữ đường báo lỗi khi thiếu token để tránh trạng thái xanh giả.
- **Bài học tái sử dụng:** job deploy không được trả thành công khi credential thiếu và bước deploy bị skip; kiểm thử database/E2E phải dựa trên diff thực tế; concurrency chỉ tuần tự hóa các job ghi Production, không khóa toàn bộ vòng CI main.
- **Phòng ngừa cho lần sau:** kiểm tra output change detection cho push và PR; xác minh các bước Supabase/E2E được skip khi chỉ sửa frontend; xác minh Cloudflare token thiếu làm job đỏ; xác minh deploy job chỉ chạy sau backend khi có migration; kiểm tra run mới nhất thay vì suy đoán từ file workflow.
- **Liên kết bằng chứng:** [workflow run 50574601473](https://github.com/tgtpapp/tms/actions/runs/50574601473), [CI workflow](https://github.com/tgtpapp/tms/blob/main/.github/workflows/ci.yml), [commit thay đổi concurrency](https://github.com/tgtpapp/tms/commit/7c4f2db522294dc6f90d026cf6df289501301bf1).

---

## EM-001 — OpenHands agent bị chặn bởi Python bytecode và policy automation

- **Ngày / phạm vi:** 2026-12-17; workflow/CI của PR #320 và issue #404.
- **Bằng chứng:** workflow run [50094475037](https://github.com/tgtpapp/tms/actions/runs/50094475037) thất bại ở job coding-agent với thông báo agent không được sửa đường dẫn sinh tự động `.github/scripts/__pycache__/`. Log cũng ghi nhận terminal có dấu hiệu chờ nhập tương tác và soft-timeout.
- **Nguyên nhân:** **Đã xác nhận:** controller từ chối workspace diff chứa `.github/scripts/__pycache__/`. **Chưa xác nhận:** chính xác lệnh nào sinh bytecode và nguyên nhân cụ thể của terminal soft-timeout; không quy kết khi chưa có log đủ.
- **Bài học tái sử dụng:** không nới policy chặn automation chỉ để làm CI xanh. Với nhiệm vụ sửa workflow, khai báo allowlist chính xác cho các file được phép; kiểm tra cả đường dẫn được phép lẫn bị cấm. Quyền của agent và publisher phải nhất quán, nhưng controller và các guardrail Production vẫn phải được bảo vệ.
- **Phòng ngừa:** dùng `PYTHONDONTWRITEBYTECODE=1` hoặc `python -B` khi phù hợp; ignore `__pycache__/` và `*.py[cod]`; dọn artifact trong `finally`; trước publish kiểm tra `git status --short` và toàn bộ diff. Đặt `PAGER=cat`, `GIT_PAGER=cat`, `GH_PAGER=cat`, `TERM=dumb`, `CI=1` trong runner phù hợp; dùng timeout hữu hạn, lệnh non-interactive và giới hạn output.
- **Trạng thái lịch sử:** thay đổi được thử trên PR #320 tại thời điểm ghi nhận chưa được CI/controller xác nhận. Không dùng ghi chép này để kết luận trạng thái hiện tại của PR #320.
- **Liên kết:** [Issue #404](https://github.com/tgtpapp/tms/issues/404), [PR #320](https://github.com/tgtpapp/tms/pull/320), [Workflow run 50094475037](https://github.com/tgtpapp/tms/actions/runs/50094475037).

 
## EM-006 — Supabase local startup blocked by duplicate migration version

- **ID / Ngày:** EM-006 / 2026-12-21.
- **Nhiệm vụ / phạm vi:** PR #414, migration Super Admin/Gemini; workflow run [50755116110](https://github.com/tgtpapp/tms/actions/runs/50755116110).
- **Triệu chứng và bằng chứng:** Job kiểm thử thất bại tại bước khởi động Supabase local. Log xác nhận `duplicate key value violates unique constraint "schema_migrations_pkey"`, `Key (version)=(20270109000000) already exists`. Hai file migration `20270109000000_fix_super_admin_gemini_policy_and_migration_rpcs.sql` và `20270109000000_super_admin_infrastructure_rpc_api.sql` cùng dùng một version.
- **Nguyên nhân gốc:** **Đã xác nhận từ danh sách migration và log CI:** trùng timestamp migration; không phải lỗi SQL bên trong hai migration.
- **Giải pháp:** đổi version của migration fix thành `20270109010000`, giữ nguyên nội dung SQL; thực hiện đổi tên trong cùng một commit để không tạo trạng thái trung gian trên `main`.
- **Kết quả:** Đã tạo commit sửa tên migration; chờ full CI chạy lại. Chưa xác nhận migration local, Supabase Production hay Cloudflare deployment.
- **Bài học tái sử dụng:** trước khi thêm migration phải kiểm tra version duy nhất trên toàn thư mục; CI phải xác nhận chạy toàn bộ migration từ database sạch trước khi bất kỳ bước deploy nào được mở.
- **Phòng ngừa:** migration timestamp phải duy nhất; nếu đổi tên, đổi đường dẫn và xóa đường dẫn cũ trong một commit atomic; không sửa migration ledger Production để né xung đột.
## EM-007 — E2E điều hướng quá sớm làm hủy request khởi tạo Super Admin

- **ID / Ngày:** EM-007 / 2026-12-21.
- **Phạm vi:** `web/e2e/dang-nhap-phan-quyen.spec.ts` — khởi tạo tài khoản Super Admin rồi mở `/admin.html`.
- **Triệu chứng và bằng chứng:** CI run [50760386916](https://github.com/tgtpapp/tms/actions/runs/50760386916), job `156638185228`, lỗi tại dòng 74 khi tìm tab “Quản lý doanh nghiệp”. Ảnh screenshot trong artifact `playwright-report` cho thấy `/admin.html` đang hiển thị đúng màn hình “Đăng nhập Super Admin”, không phải Control Center. Trace xác nhận request `POST /auth/v1/token?grant_type=password` bị `net::ERR_ABORTED` ngay khi test điều hướng sang `/admin.html`.
- **Nguyên nhân gốc đã xác nhận:** test click “Tạo Super Admin” rồi lập tức `page.goto('/admin.html')`. `click()` chỉ chờ thao tác click được dispatch, không chờ handler bất đồng bộ hoàn tất. Điều hướng mới hủy request đăng nhập đầu tiên trong `BootstrapScreen.submit`; do đó chưa tạo phiên Auth và chưa chạy `bootstrap_platform_admin`. Đây là race trong E2E, không phải lỗi accessible name của tab hay bằng chứng lỗi đăng nhập Production.
- **Giải pháp:** chờ tab “Quản lý doanh nghiệp” xuất hiện ở ứng dụng gốc (chỉ xuất hiện sau khi đăng nhập và bootstrap thành công), rồi mới điều hướng sang entry riêng `/admin.html`. Giữ nguyên luồng Auth, RPC, RLS và cổng Super Admin độc lập.
- **Giải pháp trước đó không hiệu quả:** thêm `aria-label` vào tab ở commit `d12a797`; run 50760386916 vẫn lỗi vì nguyên nhân thực là request bị hủy trước khi UI được dựng.
- **Kiểm chứng cần có:** chạy lại E2E trên CI; xác nhận bước bootstrap thành công ở `/`, sau đó `/admin.html` mở Control Center và các test tạo nhà xe/Chủ nhà xe tiếp tục chạy. Chưa coi là PASS trước khi run mới hoàn tất.
- **Bài học:** với test luồng Auth/bootstrap bất đồng bộ, phải chờ trạng thái UI/phiên đã xác nhận trước khi đổi entry hoặc reload; không xem click thành công là nghiệp vụ đã hoàn tất.
## EM-008 — RPC danh sách Super Admin lỗi kiểu trả về varchar/text

- **ID / Ngày:** EM-008 / 2026-12-21.
- **Phạm vi:** `public.platform_admins_list()` trong migration `20270101000000_platform_admin_accounts_and_audit.sql`; màn hình `web/src/screens/SuperAdminAccounts.tsx` gọi qua `listPlatformAdmins()`.
- **Triệu chứng và bằng chứng:** CI run [50762814398](https://github.com/tgtpapp/tms/actions/runs/50762814398), job `156646156233`; Playwright đã vào Control Center nhưng tab Tài khoản Super Admin hiển thị “Chưa có tài khoản Super Admin nào”. Trace ghi RPC `POST /rest/v1/rpc/platform_admins_list` trả HTTP 400, PostgreSQL `42804`: `Returned type character varying(255) does not match expected type text in column 2`.
- **Nguyên nhân gốc đã xác nhận:** hàm khai báo `RETURNS TABLE (... email text ...)` nhưng `RETURN QUERY` chọn trực tiếp `auth.users.email` kiểu `varchar(255)`. PostgreSQL không tự ép kiểu trong kiểm tra cấu trúc kết quả `RETURN QUERY`. UI bắt lỗi tải danh sách rồi vẫn render empty state, làm lỗi RPC trông giống danh sách thực sự rỗng.
- **Giải pháp:** migration bổ sung `20270111020000_fix_platform_admins_list_email_type.sql` thay thân hàm bằng `au.email::text`; giữ nguyên `SECURITY DEFINER`, kiểm tra `app.is_platform_admin()`, signature, `search_path` và GRANT/REVOKE hiện hành. Không đọc dữ liệu nghiệp vụ tenant.
- **Kiểm chứng cần có:** CI chạy migration từ database sạch, sau đó E2E xác nhận email `superadmin.ui@gmail.com` xuất hiện trong danh sách tài khoản Super Admin. Chưa coi là PASS trước khi run mới hoàn tất.
- **Bài học:** khi RPC `RETURNS TABLE` dùng `RETURN QUERY`, phải đối chiếu kiểu thực tế từng cột với kiểu khai báo; lỗi RPC bị UI bắt cần có trạng thái lỗi rõ ràng, không được nhầm với danh sách rỗng.

---

## EM-009 — Seed user Auth cho E2E phải băm bcrypt, không dùng Argon2id của pgcrypto

- **ID / Ngày:** EM-009 / 2026-12-23.
- **Phạm vi:** `web/e2e/z-camera-phong-ve.spec.ts` — fixture SQL tạo user `auth.users` để đăng nhập UI.
- **Triệu chứng và bằng chứng:** CI run 51212703937, failed commit f78bd09b: test dừng tại `loginTenant` vì `.mtab-bar` không xuất hiện sau 30s. Trace/network cho thấy UI gửi đúng email/mật khẩu đã seed tới `POST /auth/v1/token?grant_type=password` nhưng GoTrue trả `400 {"code":"invalid_credentials"}`; UI hiện “Sai mã nhà xe, số điện thoại hoặc mật khẩu”.
- **Nguyên nhân gốc:** **Đã xác nhận từ trace + fixture:** mật khẩu được băm bằng `extensions.crypt(..., extensions.gen_salt(' argon2id'))` (Argon2id của pgcrypto, kèm khoảng trắng đầu chuỗi) và lệnh insert `auth.users` bị cụt thành mảnh `crypt(...), now(),`. GoTrue của Supabase local kiểm tra mật khẩu bằng bcrypt nên không xác thực được bản băm Argon2id; user seed cũng thiếu `email_confirmed_at`.
- **Giải pháp đã thử:** hoàn thiện `insert into auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)` với `extensions.crypt(password, extensions.gen_salt('bf', 12))`, `email_confirmed_at = now()` và metadata provider email; giữ nguyên email dựng theo `loginEmail`, cleanup xóa `auth.users` và toàn bộ assertion camera.
- **Kết quả:** chưa chạy E2E trong môi trường agent (không có shell/DB local); cần CI chạy lại để xác nhận đăng nhập thành công rồi test camera tiếp tục. Chưa coi là PASS trước khi run mới hoàn tất.
- **Known-good baseline / rollback:** revert đoạn insert trong fixture để về trạng thái cũ (đang lỗi invalid_credentials).
- **Bài học tái sử dụng:** khi seed user trực tiếp vào `auth.users` cho test đăng nhập thật, chỉ dùng bản băm bcrypt (`gen_salt('bf', ...)`) mà GoTrue xác thực được; đặt `email_confirmed_at` và kiểm tra request token trong trace trước khi kết luận lỗi nằm ở UI/điều hướng.
- **Phòng ngừa cho lần sau:** fixture E2E seed Auth phải gồm đủ email đã xác nhận + băm bcrypt; đọc `1-trace.network` để phân biệt `invalid_credentials` với lỗi tìm phần tử.
- **Liên kết bằng chứng:** CI run 51212703937 (commit f78bd09b33d2b873fb3cb2d98444412df36d37ae), trace `z-camera-phong-ve.spec.ts` / `loginTenant`.
- **Cập nhật cùng ngày (lớp lỗi thứ hai, đã sửa):** sau khi băm bcrypt đúng, GoTrue trả tiếp `500 {"code":"unexpected_failure","message":"Database error querying schema"}` (annotation job 158224172911, run 51225046771) — nguyên nhân = fixture seed để **NULL 8 cột token** (`confirmation_token, recovery_token, email_change, email_change_token_current, email_change_token_new, phone_change, phone_change_token, reauthentication_token`) mà struct `User` của `supabase/auth` khai báo kiểu `string` thường → driver không quét được NULL (troubleshooting chính thức Supabase "Auth error: 500 Database error querying schema"). Fix: điền `''` cho cả 8 cột (commit `d1e88e0b`); đồng thời seed đủ `aud='authenticated'`, `instance_id`, `role` theo GoTrue. **Bài học:** seed user trực tiếp vào `auth.users` phải đủ mọi cột NOT NULL + cột token `''`; khi artifact CI (blob `*.blob.core.windows.net`) bị chặn, **annotation của test + chẩn đoán in trong `loginTenant` là nguồn dữ liệu duy nhất** — hãy in `response.status/body`, màn hình React hiện có và cờ phiên ngay trong fixture.

---

---

## EM-010 — Seed auth.users đủ bcrypt nhưng vẫn invalid_credentials vì thiếu aud/role

- **ID / Ngày:** EM-010 / 2026-12-23.
- **Phạm vi:** `web/e2e/z-camera-phong-ve.spec.ts` — fixture seed `auth.users` cho test camera phòng vé.
- **Triệu chứng và bằng chứng:** CI run 51229835831 (commit 6b0737210e4b31e93f745e2eafe6b537e855bfc2) vẫn lỗi tại `loginTenant` (`.mtab-bar` không xuất hiện). Trace/network cho thấy request `POST /auth/v1/token?grant_type=password` đúng email/mật khẩu nhưng GoTrue trả `400 {"code":"invalid_credentials"}`; mã fixture hiện tại đã dùng bcrypt đúng.
- **Nguyên nhân gốc:** **Đã xác nhận từ fixture + hành vi GoTrue:** `insert into auth.users` không đặt `aud` và `role` nên hai cột này mang giá trị NULL; GoTrue tìm người dùng theo `email + aud = 'authenticated'` nên không khớp và trả `invalid_credentials`. Đây là nguyên nhân còn lại sau khi EM-009 sửa Argon2id → bcrypt.
- **Giải pháp:** bổ sung `instance_id = '00000000-0000-0000-0000-000000000000'`, `aud = 'authenticated'`, `role = 'authenticated'` vào fixture; giữ nguyên bcrypt, `email_confirmed_at` và metadata provider email.
- **Kết quả:** chưa chạy E2E trong môi trường agent (không chạy shell/DB local); cần CI chạy lại xác nhận đăng nhập qua GoTrue rồi test camera tiếp tục.
- **Known-good baseline / rollback:** revert đoạn insert fixture về trạng thái trước (aud/role NULL, đang lỗi invalid_credentials).
- **Bài học tái sử dụng:** seed trực tiếp `auth.users` cho GoTrue không chỉ cần bcrypt + `email_confirmed_at`, mà còn phải có `aud`/`role` chuẩn để tìm thấy người dùng và cấp JWT `authenticated`.
- **Phòng ngừa cho lần sau:** fixture Auth tự seed phải đối chiếu đủ các cột định danh GoTrue (`instance_id`, `aud`, `role`, email xác nhận, hash bcrypt) và đọc `1-trace.network` để phân biệt lỗi lookup/hash với lỗi UI.
- **Liên kết bằng chứng:** CI run 51229835831 (commit 6b0737210e4b31e93f745e2eafe6b537e855bfc2), trace `z-camera-phong-ve.spec.ts` / `loginTenant`, `resources/cb34076872e14fcb5d6fb5259ed365e294d39f34.json`.
- **Cập nhật (bằng chứng bổ sung):** lớp aud/role chưa đủ — run 51232065548 (commit `5323461f`) vẫn lỗi `loginTenant` vì 8 cột token còn NULL (lớp thứ ba; xem cập nhật của EM-009). Bản sửa đầy đủ bổ sung cả cột token = `` (commit `d1e88e0b`).

---

## EM-011 — Project Playwright `dependencies` che mất test: sửa lỗi camera mới lộ lỗi Radio Card có sẵn trên main

- **ID / Ngày:** EM-011 / 2026-12-23.
- **Phạm vi:** `web/playwright.config.ts` (project `chromium-desktop-classic` có `dependencies: ['dien-thoai']`), `web/e2e/dang-nhap-phan-quyen.spec.ts` « Giao diện: Radio Card… », `web/src/styles.css:3944`.
- **Triệu chứng và bằng chứng:** run 51230473347 (commit `3f982459`) fail lặp 4 lần đúng một chỗ: `expect(radio.tops[0]).toBe(radio.tops[1])` — `Expected: 196 / Received: 197` (test line 2599). Trước đó mọi run (main lẫn các PR) chỉ fail `z-camera-phong-ve.spec.ts` ở project `dien-thoai` → project `chromium-desktop-classic` **bị skip** nên test Radio Card chưa từng chạy trên CI gần đây; lỗi chỉ "hất màn" khi fixture camera được sửa (EM-009).
- **Nguyên nhân gốc:** test bấm thẻ Premium rồi đo `getBoundingClientRect().top` mà **không di chuột ra khỏi thẻ**; sau `setViewportSize(1440)` con trỏ vẫn nằm trên thẻ vừa bấm → `styles.css:3944` `html[data-experience='premium'] .btn:hover { transform: translateY(-1px) }` làm thẻ thứ hai lệch đúng 1px → `Math.round` ra 196/197. Hover rule có từ 10/12 (`7859457e`), test viết 14/12 (đã pass thời đó); main đổi default UI = Premium + polish layout ngày 22/12 (`42ab21e3`) làm hình học sau resize đổi → fail cố định từ đó. **Không liên quan diff TMS Browser** (CSS account screen, không đụng `tb-*`/config/Trips); các nhánh khác không thấy vì đều bị camera chặn ở `dien-thoai`.
- **Giải pháp đã áp dụng (commit `865b2045`, theo chỉ đạo sửa toàn bộ lỗi):** `page.mouse.move(0, 0)` trước khi đo top của Radio Card — assertion giữ nguyên, chỉ loại trạng thái :hover còn sót của con trỏ (`.btn` không có transition nên hiệu lực tức thì). Phương án (b) scope hover transform cho class riêng nên để chủ sở hữu CSS cân nhắc riêng.
- **Bài học tái sử dụng:** khi một test "tự nhiên fail" sau khi bạn sửa lỗi khác, kiểm tra `dependencies`/`testIgnore` của project — nó có thể đã bị skip hàng loạt run trước; đối chiếu `git blame` dòng CSS/JS được trỏ tới và mốc `42ab21e3` (default UI đổi) trước khi nghi ngờ diff của mình; chẩn đoán bằng annotation (Expected/Received) là đủ để xác định cơ chế 1px.
- **Liên kết bằng chứng:** run 51230473347 (job 158264735793, các lần rerun cùng annotation `:2599:75`) — đã fix tại `865b2045`; run 51244616702 (commit `50dadb34`) xác nhận `Chạy kiểm thử giao diện` PASS (Radio Card không còn fail). `git blame styles.css:3944`, `42ab21e3`.

## EM-012 — Job Preview Cloudflare Pages fail ngay khi test job vừa xanh (không thuộc diff PR)

- **ID / Ngày:** EM-012 / 2026-12-23.
- **Phạm vi:** `.github/workflows/ci.yml` — 2 job `Đưa giao diện lên Cloudflare Pages (Preview PR)` và `Đưa cổng Super Admin lên Cloudflare Pages (Preview PR, dự án tmsadmin)`.
- **Triệu chứng và bằng chứng:** run 51244616702 (nhánh `arena/0b77fd62-tms`, commit `50dadb34`) — test job **success lần đầu** (e2e đầy đủ PASS) nhưng 2 job preview fail: (1) step `Lấy cấu hình giao diện công khai từ Cloudflare Production` exit 1 (curl CF API bằng `CLOUDFLARE_API_TOKEN` / env vars của dự án Pages); (2) `pr-493.tmsadmin.pages.dev` trả HTML nhưng thiếu `<title>TMS AI – Super Admin Control Center</title>`. **Không phải do diff PR:** run 51244717388 của PR #489 (nhánh `feat/super-admin-night-mainten`, code khác hoàn toàn) có test job success và fail đúng 2 job + 2 step này.
- **Nguyên nhân gốc (nghi vấn, cần chủ sở hữu secrets kiểm tra):** token Cloudflare hết hạn/đổi quyền, thiếu biến bắt buộc (`VITE_APP_ENV`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`) trên dự án Pages, hoặc Preview domain trả sai trang (dự án/branch sai). Các job này bị "che" từ lâu vì test job chưa từng pass nên chưa từng chạy.
- **Kết quả:** ghi BLOCKED — sandbox/agent không được đổi secrets hay cấu hình Cloudflare (điều cấm của nhiệm vụ). Test job + Windows build independently xanh; preview là hạ tầng phía repo.
- **Cập nhật sau khi đào sâu (đã fix 2/3):** (1) job `preview` web **đã xanh** ở run 51267818046 — nguyên nhân thật KHÔNG phải secret: step cấu hình bắt buộc env vars phải có trên project Cloudflare trong khi Production đã coi là tùy chọn (config nằm ở `web/.env.production`) → đã sửa theo đúng logic Production + thêm `::error` cho annotation. (2) admin-preview: sau khi in kèm header, chẩn đoán chắc chắn = **Cloudflare Access** bảo vệ `*.tmsadmin.pages.dev` → `HTTP 302 location: https://tmsadmin-pages.cloudflareaccess.com/cdn-cgi/access/login/...` (run 51270513776) — CI không có service token Access nên không đọc được trang; thuộc policy/secrets Cloudflare (cấm đổi) → BLOCKED, annotation đã nêu rõ 3 hướng xử lý cho chủ sở hữu.
- **Liên kết bằng chứng:** runs 51244616702/51246517891 (job 158293155544, 158293155578 — fail cũ), 51244717388 (PR #489 cùng lỗi), 51267818046 (preview web PASS sau fix), 51270513776 (annotation Location cloudflareaccess.com), `ci.yml` các job `preview`/`admin-preview`.
