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
- **Cập nhật 2026-12-20 (xem EM-005, EM-006):** lỗi vẫn hiện trên Production vì bản Edge Function đã sửa CHƯA được deploy — nguyên nhân đã xác định: lịch sử migration Production lệch 7 phiên bản "ma" (EM-006). Đã thêm bộ soi cấu trúc + chốt chặn trong mã. **Đã deploy 2026-12-20 13:32Z (xem EM-007):** `gemini-live-token` version 62 đã lên Production; cần một phiên Live thật để đóng hẳn mục này.

---

## EM-006 — Nguyên nhân thật của deploy đỏ: lịch sử migration Production có 7 phiên bản "ma"

- **ID / Ngày:** EM-006 / 2026-12-20.
- **Nhiệm vụ / phạm vi:** `.github/workflows/ci.yml` (job deploy Supabase) + `supabase/migrations`.
- **Triệu chứng và bằng chứng:** Sau khi PR #429 merge, job "Đưa database + Edge Function lên Supabase" lại đỏ ở bước `supabase db push`. Nhờ bước này giờ in lỗi ra chú thích (`::error::`), đọc được ngay từ API `check-runs/{id}/annotations` (job 156218212357) thay vì phải tải log:
  `Remote migration versions not found in local migrations directory.` kèm danh sách `20261219074134 20261219074208 20261219080303 20261219080410 20261219100000 20261219110000 20261219120000` và gợi ý `supabase migration repair --status reverted …`.
- **Nguyên nhân gốc (đã xác nhận):** bảng `supabase_migrations.schema_migrations` trên Production có 7 phiên bản **không tồn tại trong `supabase/migrations` của repo**. Các phiên bản này là dấu thời gian tự sinh (`supabase migration new`, khoảng 2026-12-19T07:41–12:00Z) — trùng khớp thời điểm các commit sửa điều hành (`752523ea`, `a9baf9af`, `80aefe58`…), nhưng trong git các tệp đó mang tên theo quy ước ngày tương lai (`20261219160000_…`). ⇒ Ai đó đã chạy `supabase db push` **trực tiếp vào Production từ máy cục bộ** với tệp chưa/không bao giờ vào `main`, rồi đổi tên tệp. `db push` so sánh **chỉ phiên bản**, nên lần push nào sau đó cũng dừng lại trước khi áp migration mới — kéo theo bước "Đưa Edge Function lên" bị **skipped**, và đó là lý do bản sửa oneof `voice_config` (EM-003/EM-005) chưa bao giờ lên Production.
- **Giải pháp (cần người có quyền DB chạy, một lần):**
  1. `supabase migration list --remote=<db-url>` — xem 7 phiên bản "ma" và các bản đang chờ.
  2. `supabase migration repair --status reverted 20261219074134 20261219074208 20261219080303 20261219080410 20261219100000 20261219110000 20261219120000 --remote=<db-url>` (chỉ xoá dòng lịch sử; **không** xoá dữ liệu/đối tượng đã tạo).
  3. Chạy lại job deploy. 4/5 migration đang chờ đều idempotent (`create or replace function`, `drop trigger if exists`, `drop constraint if exists`); riêng `20261231170000_platform_ai_model_registry.sql` là `create table`/`create function` **không** idempotent — nếu đối tượng đã tồn tại (do push tay trước đó) thì đánh dấu đã áp bằng `migration repair --status applied 20261231170000`, **không** sửa tay schema.
- **Kết quả:** Chẩn đoán đã xác nhận. Vì agent không có credential DB (không chạy được `migration repair`), đã chọn cách **không cần quyền DB**: thêm 7 tệp rỗng `supabase/migrations/<version>_da_ap_ngoai_ci.sql` để lịch sử local khớp lịch sử Production. `db push` chỉ áp các phiên bản **chưa** có trong lịch sử remote, nên 7 tệp rỗng này không chạy lại và không tạo/sửa gì trong database; nhờ đó `db push` đi tiếp tới 5 migration đang chờ rồi mới tới bước deploy Edge Function. Có test chặn việc xoá 7 tệp đó (`web/tests/unit/edgeFunctionDeploy.test.ts`). Nếu chủ đầu tư muốn lịch sử sạch: chạy `migration repair --status reverted <7 version>` rồi xoá các tệp rỗng. **Chưa kiểm chứng:** deploy thành công trên Production và phiên Live thật.
- **Known-good baseline / rollback:** chỉ sửa bảng lịch sử migration, không đụng dữ liệu; có thể `migration repair --status applied <version>` để đưa dòng lịch sử trở lại nếu cần.
- **Bài học tái sử dụng:** (1) "deploy đỏ ở migration" phải đọc đúng thông điệp `Remote migration versions not found…` — đây là lệch **lịch sử**, không phải SQL sai. (2) `supabase db push` chỉ so **phiên bản**, nên đổi tên tệp migration đã áp = khoá cứng pipeline. (3) Không bao giờ push migration trực tiếp vào Production ngoài CI.
- **Phòng ngừa cho lần sau:** giữ nguyên tên phiên bản của migration đã áp (không đổi tên/renumber); mọi thay đổi schema đi qua `main` + job deploy; bước `db push` đã tự in lỗi + `migration list` ra chú thích nên lần đỏ sau đọc được trong một lời gọi API.
- **Liên kết bằng chứng:** [run 50625909792](https://github.com/tgtpapp/tms/actions/runs/50625909792) (job `156218212357`), commit merge `1739481`, PR #429.

---

## EM-007 — Mở khoá được lịch sử migration nhưng push vẫn đỏ: migration chờ không idempotent

- **ID / Ngày:** EM-007 / 2026-12-20.
- **Nhiệm vụ / phạm vi:** `supabase/migrations` (7 phiên bản đang chờ) + job deploy Supabase trong `.github/workflows/ci.yml`.
- **Triệu chứng và bằng chứng:** Sau khi merge PR #433 (7 tệp đánh dấu "đã áp ngoài CI", EM-006), lần chạy [50628787227](https://github.com/tgtpapp/tms/actions/runs/50628787227) của `main`: job kiểm thử **success**, job "Đưa database + Edge Function lên Supabase" **failure** ở bước "Đưa migration mới lên". Chú thích của job (`check-runs/156224767771/annotations`) ghi đúng một dòng SQL: `ERROR: function "set_tenant_status" already exists with same argument types (SQLSTATE 42723)`. Lỗi lịch sử "Remote migration versions not found…" đã **hết** ⇒ 7 tệp đánh dấu phát huy tác dụng, `db push` đã áp được các migration idempotent phía trước và dừng ở `20261228000000_super_admin_dong_bo_trang_thai_nha_xe.sql`.
- **Nguyên nhân gốc (đã xác nhận):** Cùng một lần `db push` tay vào Production (2026-12-19, EM-006) đã tạo sẵn `public.set_tenant_status(uuid, text)`, nhưng tệp migration trong repo lại viết `create function` (không có `or replace`). `db push` chạy mỗi migration trong **một transaction** nên cả tệp bị huỷ, không có gì được ghi vào lịch sử, và bước "Đưa Edge Function lên" tiếp tục bị **skipped** ⇒ bản sửa oneof `voice_config` (EM-003/EM-005) vẫn chưa lên Production. Bộ "5 migration đang chờ đều idempotent" ở EM-006 là **sai**: chỉ đúng với 3 tệp, còn lại là `create table`/`create function` trần.
- **Giải pháp đã thử:** Viết lại 4 tệp đang chờ thành **chạy lại được** (chỉ thêm guard, không đổi ngữ nghĩa): `create or replace function`; `create table if not exists`; `create index if not exists`; `drop policy if exists`/`drop trigger if exists` trước mỗi `create policy`/`create trigger`; seed `insert … on conflict (code) do nothing`. Ba tệp còn lại (`20261230140000`, `20261230150000`, `20261230160000`) vốn đã idempotent nên giữ nguyên.
- **Kết quả (đã kiểm chứng 2026-12-20):** `npm run typecheck` PASS, `npm run test:unit` 342/342 PASS trước khi merge. Sau khi merge PR #434 (`8248a11`), lần chạy [50630801733](https://github.com/tgtpapp/tms/actions/runs/50630801733) của `main`: job "Đưa database + Edge Function lên Supabase" (job `156231332179`) **success** — bước 8 "Đưa migration mới lên" và bước 15 "Đưa Edge Function lên" đều success (trước đó bước 15 bị skipped). Đọc trực tiếp qua Supabase API: `list_migrations` đã có `20261228000000, 20261229000000, 20261230000000, 20261230140000, 20261230150000, 20261230160000, 20261231170000`; `gemini-live-token` **version 62**, `updated_at` 2026-12-20T13:32:34Z, `verify_jwt=false` ⇒ bản sửa oneof `voice_config` đã lên Production. **Chưa kiểm chứng:** một phiên Live thật do chủ đầu tư bấm mic.
- **Known-good baseline / rollback:** các tệp bị sửa đều **chưa** được áp ở đâu (Production chưa ghi lịch sử), nên revert commit là quay lại trạng thái cũ an toàn; không có thao tác dữ liệu nào bị ảnh hưởng.
- **Bài học tái sử dụng:** (1) "migration đang chờ đều idempotent" phải kiểm **từng câu lệnh**, không suy từ vài tệp mẫu. (2) Một `create function`/`create table` trần là đủ làm hỏng cả pipeline nếu đối tượng đã tồn tại do push tay. (3) Lỗi migration của `db push` giờ nằm trong chú thích job, đọc bằng `check-runs/<job>/annotations` — không cần tải log.
- **Phòng ngừa cho lần sau:** mọi migration mới dùng `create or replace function`, `create table/index if not exists`, `drop … if exists` trước `create policy/trigger/constraint`, và seed có `on conflict`; khi sửa migration chưa áp, chạy lại `db push` trên database đã có đối tượng (hoặc kiểm tra bằng `to_regprocedure`) trước khi merge.
- **Liên kết bằng chứng:** run [50628787227](https://github.com/tgtpapp/tms/actions/runs/50628787227), job `156224767771`, PR #433 (merge `afe472b`), EM-003/EM-005/EM-006.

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
