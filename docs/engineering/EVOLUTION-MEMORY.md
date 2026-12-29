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

---

## EM-011 — Lặp lại lệch lịch sử migration Production (4 phiên bản áp ngoài CI mới)

- **ID / Ngày:** EM-011 / 2026-12-23.
- **Nhiệm vụ / phạm vi:** `supabase/migrations/` và `web/tests/unit/edgeFunctionDeploy.test.ts` — job deploy Supabase trên `main`.
- **Triệu chứng và bằng chứng:** CI run 51282544043 (commit 038f7951bcaad7769d9d9e86cbb9b07e607d8e47) đỏ ở bước `supabase db push` với `Remote migration versions not found in local migrations directory.`; bảng `migration list --remote` xác nhận 4 phiên bản chỉ có ở remote: `20261222041820`, `20261222041846`, `20261223021453`, `20261223022338`. Đây là cùng dạng sự cố EM-006; các migration mới phía sau bị chặn nên Edge Function chưa được deploy.
- **Nguyên nhân gốc:** **Đã xác nhận từ log CI và danh sách migration:** Production tiếp tục nhận `supabase db push` chạy ngoài CI từ máy cục bộ với tên phiên bản dấu thời gian tự sinh, ghi các phiên bản này vào `supabase_migrations.schema_migrations`; repo chỉ có phần nội dung đã chuẩn hoá tên nên `db push` so phiên bản báo thiếu tệp local.
- **Giải pháp:** thêm 4 tệp rỗng `*_da_ap_ngoai_ci.sql` đúng 4 phiên bản remote (không chạy lại SQL, không sửa ledger Production) và cập nhật danh sách hồi quy trong `edgeFunctionDeploy.test.ts`. Không sửa workflow, không tự `migration repair` Production.
- **Kết quả:** chưa chạy CI trong môi trường agent; cần CI chạy lại xác nhận `db push` qua bước lịch sử và deploy được database/Edge Function. Chưa coi là PASS trước khi run mới hoàn tất.
- **Known-good baseline / rollback:** xóa 4 tệp placeholder và mục tương ứng trong test sẽ quay lại trạng thái đỏ hiện tại.
- **Bài học tái sử dụng:** mỗi lần có người chạy `supabase db push` trực tiếp vào Production sẽ sinh thêm phiên bản remote-only; CI sẽ tiếp tục đỏ cho tới khi repo bổ sung tệp placeholder khớp đúng từng phiên bản. `OUT_OF_BAND_VERSIONS` trong unit test là danh sách cần đồng bộ mỗi lần gặp.
- **Phòng ngừa cho lần sau:** chỉ deploy migration qua pipeline CI; nếu lỡ chạy ngoài CI, ghi lại chính xác các version đã áp và bổ sung placeholder trong cùng ngày.
- **Liên kết bằng chứng:** CI run 51282544043, commit 038f7951bcaad7769d9d9e86cbb9b07e607d8e47.
- **Cập nhật 2026-12-24:** tái diễn đúng dạng này ở CI run 51499305035 (commit 02748b1d36c0a2125c50a971cd4116f9cbcbc9aa), bước `supabase db push` báo remote-only `20261223091613` (`supabase migration repair --status reverted 20261223091613`). Đã bổ sung tệp rỗng `20261223091613_da_ap_ngoai_ci.sql` và thêm phiên bản vào `OUT_OF_BAND_VERSIONS`; không sửa ledger Production, không chạy lại SQL. Chưa lặp lại vòng sửa này.

---

## EM-012 — Test pgTAP dùng DO block và select PASS không có TAP plan

- **ID / Ngày:** EM-012 / 2026-12-23.
- **Nhiệm vụ / phạm vi:** `supabase/tests/database/102_dispatch_role_guard_import.test.sql` — kiểm thử role guard khi `app.nhap_lich = on`.
- **Triệu chứng và bằng chứng:** CI run 51305433954 (commit 1ffed47e) job pgTAP đỏ duy nhất tại file 102: `No subtests run`, `Parse errors: No plan found in TAP output`; 96 file còn lại PASS. Không có lỗi SQL/ERROR trong log.
- **Nguyên nhân gốc:** **Đã xác nhận từ source + log:** file test chỉ chạy một khối `DO` rồi `select 'PASS: ...'`, không gọi `plan()`/`no_plan()`, không dùng assertion pgTAP và không gọi `finish()`. `pg_prove` không nhận được TAP plan nên đánh FAIL dù SQL chạy thành công.
- **Giải pháp:** viết lại test bằng pgTAP (`plan(6)`, `lives_ok`, `throws_ok`, `is`, `finish`) giữ nguyên dữ liệu và toàn bộ assertion nghiệp vụ; không sửa migration/trigger.
- **Kết quả:** chưa chạy pgTAP trong môi trường agent (không có shell/DB local); cần CI chạy lại xác nhận file 102 PASS. Chưa coi là PASS trước khi run mới hoàn tất.
- **Known-good baseline / rollback:** revert file test về bản cũ (đang lỗi no plan).
- **Bài học tái sử dụng:** mọi file trong `supabase/tests/database/*.test.sql` phải xuất TAP hợp lệ (`plan`/`no_plan` + assertion pgTAP + `finish`); khối `DO` tự raise exception không tạo ra TAP output cho `pg_prove`.
- **Phòng ngừa cho lần sau:** khi thêm test DB, dùng đúng mẫu pgTAP của các file lân cận; nếu chỉ cần kiểm tra logic phức tạp, bọc trong `lives_ok`/`throws_ok` thay vì `DO ... raise exception`.
- **Liên kết bằng chứng:** CI run 51305433954, commit 1ffed47e50910476757d8bf4f5d76c8a375ea1a9.

---

## EM-013 — Thứ tự kịch bản unit test cameraLive xung đột với việc config-only RPC hủy session

- **ID / Ngày:** EM-013 / 2026-12-24.
- **Nhiệm vụ / phạm vi:** `web/tests/unit/cameraLive.test.ts` (M07) — kịch bản WHEP retry fail-closed và thu hồi quyền `office.edit`.
- **Triệu chứng và bằng chứng:** CI run 51574633904 (commit b7077c7e87a906ea26511b18017cd3b3962afb74) job "Kiểm thử TMS M07" đỏ 1/33: `not ok 32 - WHEP retry fail-closed...`, `error: 'thử lại từ phiên đang phát phải tạo POST thứ năm'`, `cameraLive.test.ts:288:5` (waitFor), gọi từ `:287:5`.
- **Nguyên nhân gốc:** **Đã xác nhận từ test + `web/src/lib/cameraLive.ts`:** khối kiểm tra thu hồi `office.edit` được đặt trước khối kiểm tra "detached Session / cùng camera ID". `refreshCameraConfigList` (`cameraLive.ts:1008`) luôn gọi `destroyGroupSessions(group)` để scrub URL ngoài quyền xem, còn test ghi đè `client.rpc` thành chỉ nhận `cam_config_list`. Khi chạy tới `retryOneCameraStream(camera.id)` (`cameraLive.ts:1098`), `sessions` đã rỗng nên hàm là no-op; không có POST thứ 5, làm fail `waitFor` và làm lệch cả chuỗi POST/peer phía sau.
- **Giải pháp đã thử:** di chuyển nguyên vẹn khối `refreshCameraConfigList`/thu hồi `office.edit` xuống sau khối detached/replacement Session, giữ nguyên mọi assertion, số POST và chỉ số peer; không sửa code production, không nới lỏng test.
- **Kết quả:** chưa chạy lại unit test trong môi trường agent (không có shell); cần CI chạy lại job M07 để xác nhận 33/33 PASS. Chưa coi là PASS trước khi có bằng chứng CI.
- **Known-good baseline / rollback:** revert thay đổi thứ tự khối trong `cameraLive.test.ts` về trạng thái tại commit b7077c7e (đang lỗi ở dòng 288).
- **Bài học tái sử dụng:** khi viết test tuần tự trên một module store singleton, mỗi bước nào hủy session/store hoặc ghi đè mock RPC phải được đặt sau các bước giả định trạng thái "đang phát", hoặc phải dựng lại trạng thái trước bước kế tiếp.
- **Phòng ngừa cho lần sau:** đọc kỹ tác dụng phụ của mọi hàm setup/teardown (`destroyGroupSessions`, `stopAllCameraStreams`, `pruneUnauthorizedSessions`) trước khi chèn bước mới vào giữa một kịch bản dài; kiểm tra số POST/peer kỳ vọng khớp với vòng đời Session.
- **Liên kết bằng chứng:** CI run 51574633904, commit b7077c7e87a906ea26511b18017cd3b3962afb74, log job "Kiểm thử TMS M07" / `web/tests/unit/cameraLive.test.ts:288`.
---

## EM-014 — CI recovery không được suy diễn mọi lỗi thành lỗi code

- **ID / Ngày:** EM-014 / 2026-12-25.
- **Nhiệm vụ / phạm vi:** Issue #515 — Shared CI recovery classifier `.github/scripts/ci_recovery.py` và unit tests liên quan.
- **Triệu chứng và bằng chứng:** classifier trên `main` mặc định mọi run thất bại không thuộc approval/config/infrastructure thành `code_failure`, kể cả khi không có job thất bại hoặc log/step không chỉ ra lỗi code. Điều này có thể gọi coding agent với bằng chứng không đủ.
- **Nguyên nhân gốc:** nhánh `else` cuối trong `classify()` coi mọi failure chưa phân loại là lỗi code thay vì trạng thái không xác định.
- **Sửa:** chỉ dispatch repair khi evidence chứa dấu hiệu cụ thể của test/build/typecheck/compile; failure thiếu job evidence hoặc không đủ dấu hiệu được trả `unknown_failure / blocked`. Giữ nguyên retry có giới hạn cho runner và các chặn approval/config.
- **Kiểm chứng:** thêm unit tests cho code evidence, failure không có job, và failed job không có code evidence. Chờ CI trên PR mainline để xác nhận.
- **Known-good baseline / rollback:** commit main tại `00c7f7be8116ff9919708b7ba45af4ecbf282f5e`; revert patch classifier và tests nếu kiểm tra hồi quy phát hiện phân loại sai.
- **Bài học tái sử dụng:** failure không đồng nghĩa code defect; coding agent chỉ được kích hoạt khi log/failed step có bằng chứng đủ cụ thể.
- **Phòng ngừa:** duy trì nhánh `unknown_failure` fail-closed và test mọi nhánh phân loại trước khi thay đổi workflow intake.
- **Liên kết bằng chứng:** Issue #515; PR sửa mainline follow-up.

---

## EM-015 — Refactor fail-closed làm drift literal contract; exit code bị pipe che mất

- **ID / Ngày:** EM-015 / 2026-12-28.
- **Nhiệm vụ / phạm vi:** SA05 (platform-self-heal) — `dispatch-core.ts`, `index.ts` và contract test `.github/scripts/sa05-concurrency-contract.test.mjs` (thuộc shared-ci).
- **Triệu chứng và bằng chứng:** chạy 4 file contract SA05 trong sandbox: 53/55 PASS; 2 test Emergency Stop FAIL vì thiếu literal `status !== "completed"` trong khối `stop` và thiếu `preDispatchSettings?.stop_requested`/`postDispatchSettings?.stop_requested` trong dispatch-core. Đối chiếu `git show 8164053:` xác nhận bản cũ có các literal này; cherry-pick PR #650 (`009d300`) đã đổi điều kiện thành `!settings || settings.stop_requested`. Cùng vòng: lần `deno check` đầu báo "sạch" vì lệnh bị pipe qua `grep | tail` nuốt exit code — chạy lại ghi ra file mới lộ `TS2448` (biến dùng trước khai báo trong `acceptanceGates`).
- **Nguyên nhân gốc:** **Đã xác nhận:** contract test khóa bằng regex trên mã nguồn; refactor giữ ngữ nghĩa nhưng đổi hình dạng biểu thức làm literal biến mất. Lỗi thứ hai là lỗi quy trình đo: exit code của pipe là của lệnh cuối (grep), không phải của `deno check`.
- **Giải pháp đã thử:** sửa phía mã SA05 (không sửa file contract shared-ci): điều kiện thành `settings?.stop_requested !== false` (fail-closed nguyên vẹn: null vẫn chặn, chỉ `false` tường minh mới qua); helper `readActiveWorkflowRuns` mang thêm trường `status` từ GitHub API và điểm xác minh sau hủy lọc tường minh `status !== "completed"`. Contracts đạt 55/55, typecheck sạch khi đọc exit code trực tiếp.
- **Kết quả:** 55/55 contract PASS; Deno SA05 110/110 PASS. Bài học áp dụng trong cùng đợt cho mọi cổng còn lại (ghi log ra file, đọc exit code thật).
- **Known-good baseline / rollback:** revert 2 commit/diff sửa `dispatch-core.ts` + điểm xác minh trong `index.ts` về dạng `!settings || settings.stop_requested` sẽ tái hiện đúng 2 FAIL contract.
- **Bài học tái sử dụng:** khi refactor một điều kiện mà contract test khóa literal, phải giữ lại token nhận diện (kể cả bằng dạng biểu thức tương đương ngữ nghĩa như `?.x !== false`) hoặc cập nhật contract trong cùng thay đổi có chủ sở hữu file contract. Tuyệt đối không kết luận typecheck/test PASS qua exit code của pipe.
- **Phòng ngừa cho lần sau:** mọi lệnh kiểm chứng trong sandbox phải redirect ra file và kiểm tra exit code gốc trước khi trích dòng kết quả; grep có chủ đích khác với kiểm tra cổng.
- **Liên kết bằng chứng:** `sa05-concurrency-contract.test.mjs:21` (#32), test dispatch 3 checkpoint; commit sửa trong đợt §20 của `docs/engineering/SA05-REVIEW.md`.

## EM-016 — Backup đêm fail âm thầm: raw log nằm ở host blob GitHub, phải lộ nguyên nhân qua annotation

- **ID / Ngày:** EM-016 / 2026-12-29.
- **Nhiệm vụ / phạm vi:** Nghiệm thu bảo mật A–Z (shared-ci): `.github/workflows/sao-luu-dem.yml`, `.github/scripts/sao_luu_storage.py`, gate chuỗi deploy trong `ci.yml`.
- **Triệu chứng và bằng chứng:** `sao-luu-dem` FAIL 16 đêm liên tiếp (từ 2026-12-13, run cuối 52425162902) nhưng KHÔNG có issue nào theo dõi. Bước hỏng "Đóng gói, kiểm SHA-256 và lưu tệp Storage vào Drive". Log đầy đủ nằm ở `results-receiver.actions.githubusercontent.com` / `productionresultssa11.blob.core.windows.net` (bị chặn từ sandbox); annotation hiện có chỉ lộ "Bản sao Neon lệch số dòng repair_orders 96/95, repair_items 224/223" và tiêu đề cảnh báo pg_restore (chi tiết đã lược). Traceback của `sao_luu_storage.py` chỉ vào stdout log — không thành annotation.
- **Nguyên nhân gốc:** **Đã xác nhận (về cơ chế):** lỗi script Python in traceback ra raw log; API check-run annotations chỉ chứa các dòng `::error::`/`::warning::`. Sự cố nghiệp vụ gốc của backup (Drive/pg_restore) chưa kết luận được vì thiếu log — cần 1 lần chạy sau khi vá.
- **Giải pháp đã thử:** (1) `sao_luu_storage.py` bọc exception → phát `::error::` kèm `type(error).__name__` + thông điệp đã lược URL/khóa/chuỗi dài; (2) các dòng `error:` của pg_restore trong workflow được phát thành `::error::` (giữ lược DETAIL/CONTEXT); (3) step `if: failure()` tạo issue "Cảnh báo: Sao lưu mỗi đêm FAIL" (dedupe bằng issue list); (4) thêm workflow `sv1-sv2-drift.yml` read-only đối chiếu SV1/SV2 hằng ngày + issue khi drift. Tất cả được khóa bằng `security-gate-contract.test.mjs` (15 test).
- **Kết quả:** Contract PASS 15/15; py_compile/bash -n/YAML parse PASS. **Chưa kết luận PASS cho backup:** cần run thật kế tiếp để annotation lộ loại lỗi gốc.
- **Known-good baseline / rollback:** revert đợt sửa này trả về trạng thái "fail âm thầm" — sẽ tái hiện việc mất bằng chứng nguyên nhân.
- **Bài học tái sử dụng:** lỗi của job định kỳ PHẢI sinh annotation `::error::` (đọc được qua `repos/…/check-runs/{id}/annotations` từ bất cứ đâu) + issue cảnh báo; traceback trong raw log là không đủ vì raw log có thể nằm ở host bị chặn. Khi phân tích job fail từ ngoài GitHub, dùng API jobs → check-run annotations thay vì đoán.
- **Phòng ngừa cho lần sau:** mọi workflow bảo vệ (backup/restore/drift) cần bước alert `if: failure()`; mọi script Python trong workflow cần bộ phát annotation đã lược dữ liệu. Thêm test contract chặn việc xóa các cơ chế này.
- **Liên kết bằng chứng:** run 52425162902 (annotations API); `security-gate-contract.test.mjs` (4 test cảnh báo/drift); `docs/SECURITY-ACCEPTANCE-2026-12-29.md`.
