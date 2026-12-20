# TMS AI Center — Hướng dẫn vận hành

> Tài liệu tổng hợp cho người quản trị và kỹ sư vận hành. Chi tiết kỹ thuật theo từng phase:
> `docs/tms-ai-phase-02-8.md` (Phối hợp), `docs/tms-ai-phase-02-9.md` (Kho tri thức),
> `docs/tms-ai-phase-03-0.md` (Vận hành tự động), `docs/tms-ai-phase-03-1.md` (Phân tích & dự báo).
> Nguyên tắc xuyên suốt: **AI chỉ đọc và đề xuất — mọi thao tác ghi nghiệp vụ phải qua con người phê duyệt.**

## 1. Kiến trúc trong một trang

```
Giao diện (AI Command Center, tab: Đội · Nhiệm vụ · Phối hợp · Phê duyệt · Nhật ký ·
            Kho tri thức · Giám sát · Phân tích)
   │  RPC có phân quyền (RLS theo tenant_id)
   ▼
PostgreSQL: ai_agents · ai_tasks · ai_approvals · ai_activity_log · ai_capabilities
            + bảng phase 02.8–03.1 (collaboration, knowledge, operations, intelligence)
   │  hàng đợi nhiệm vụ (claim → lease → heartbeat → succeed/fail, chống thực thi trùng)
   ▼
Edge Function ai-task-worker  ──►  Gemini (khóa riêng của nhà xe, Vault)
   │  kết quả jsonb (reply, metrics: duration_ms + token, knowledge_sources…)
   ▼
ai_tasks.result + ai_activity_log (bất biến) + tự tạo ai_approvals khi có ý định ghi
```

- **Kích hoạt thực thi:** sau khi giao việc, giao diện tự gọi Worker ngay; cũng có nút chạy lại từng nhiệm vụ.
  Trạng thái: `cho_giao → dang_chay → xong | loi | cho_duyet | huy`.
- **Chống trùng lặp:** claim có `claim_token` + lease + heartbeat; worker xác minh quyền **2 lần** (trước và sau claim).
- **Retry/timeout:** `attempt_count/max_attempts`, `retry_after`, lease hết hạn → nhiệm vụ về hàng đợi;
  lỗi không retryable (cấu hình thiếu khóa…) dừng ngay, không lặp vô hạn.

## 2. Phân quyền (bảng điều khiển quyền — Roles & permissions)

| Quyền | Ý nghĩa |
| --- | --- |
| `ai.use` | Xem AI Command Center, gọi Worker thực thi (toàn nhà xe) |
| `ai.task.assign` | Giao / hủy nhiệm vụ |
| `ai.task.approve` | Phê duyệt / từ chối đề xuất AI (tự duyệt bị backend chặn) |
| `ai.agent.edit` | Tạo/sửa nhân viên AI, cấp/thu hồi quyền (`ai_agent_revoke`) |
| `ai.kb.read` / `ai.kb.edit` | Đọc / biên tập Kho tri thức |
| `ai.ops.run` / `ai.ops.edit` / `ai.ops.approve` | Chạy / sửa quy tắc / duyệt hành động Giám sát |
| `ai.intel.view` | Xem Phân tích & dự báo |

- Mọi bảng AI đều **RLS theo `tenant_id`**, browser chỉ có `SELECT`; mọi thao tác ghi qua RPC guard server-side.
- Nhật ký `ai_activity_log` **append-only** (trigger chặn UPDATE/DELETE kể cả service_role).
- **Tạo nhân viên AI**: nút *+ Tạo nhân viên AI* (cần `ai.agent.edit`) mở form mã / tên / vị trí / mô tả →
  `ai_agent_create`; nhân viên mới ở trạng thái **bản nháp**, phải bật hoạt động mới chạy nhiệm vụ.
- **Cấp / bớt nghiệp vụ từng nhân viên AI**: nút *Nghiệp vụ* ở thẻ nhân viên mở hộp chọn, chỉ hiện nghiệp vụ
  thuộc đúng vị trí (`ai_role_templates`) và chỉ bật những mã mà **chính người thao tác** có quyền tương ứng.
  Lưu qua `ai_agent_set_capabilities` — backend kiểm lại cả hai điều kiện và ghi nhật ký; nhân viên AI
  **không bao giờ** nhận được quyền vượt quá người cấp (kể cả quyền quản trị).

## 3. Chu trình một nhiệm vụ (chuẩn)

1. **Tạo nhân viên AI** (đội): tên, vai trò, chuyên môn, mẫu vai trò, phạm vi + **danh mục nghiệp vụ** (`ai_capabilities`, cờ `chi_doc`).
2. **Giao nhiệm vụ** → Worker tự chạy: nạp ngữ cảnh nghiệp vụ **theo quyền đã xác minh** → Gemini trả lời → ghi `result`.
3. **Nếu tiêu đề/kinh nghiệm có ý định ghi** → Worker **không ghi gì**, tạo đề xuất chờ ở tab **Phê duyệt**.
4. **Người có thẩm quyền** Phê duyệt/Từ chối (ghi `decided_by`, `decision_note`); từ chối → nhiệm vụ `huy`.
5. **Theo dõi:** tab Nhiệm vụ (trạng thái, tiến độ, kết quả), tab Nhật ký (hoạt động + **Hiệu suất thực thu**: token/thời gian do Worker đo).

## 4. Hiệu suất & chi phí

- Worker ghi vào `result.metrics`: `duration_ms` (đo thực tế) + `prompt_tokens/completion_tokens/total_tokens`
  (chỉ khi Gemini trả `usageMetadata` — **không bịa số**).
- Giao diện: hộp **Hiệu suất thực thi** trên tab Nhật ký (tổng token, tổng/avg thời gian, chỉ tính nhiệm vụ có số liệu).
- **Chưa có:** quy đổi ra tiền và hạn mức ngân sách — cần cấu hình giá theo model (chưa có nguồn giá trong hệ thống,
  chủ động không ước tính để tránh số sai).

## 5. Phối hợp nhiều AI (Phase 02.8)

- Tab **Phối hợp AI**: mục tiêu → các bước (nhân viên AI + tiêu đề + phụ thuộc) → **Tạo quy trình** → **Chạy các bước sẵn sàng**.
- DAG chạy theo wave, tôn trọng `max_parallel`; bàn giao giữa các bước qua `ai_worker_handoff` (service-only RPC, verify JWT/lease).
- Nháp được lưu/khôi phục an toàn (Silent Update) — không mất dữ liệu khi reload.

## 6. Kho tri thức (Phase 02.9)

- Tab **Kho tri thức**: tài liệu theo 8 phân loại, 3 mức tin cậy (`chinh_thuc` bắt buộc có người xác minh + thời điểm),
  phiên bản, trích dẫn nguyên văn (`ai_kb_citations`), nhật ký truy cập bất biến.
- Worker tự trích đoạn liên quan vào kết quả (`knowledge_sources`) — không tạo kho tệp riêng (dùng `file_store`/`tep` sẵn có).

## 7. Vận hành tự động (Phase 03.0)

- Tab **Giám sát**: 5 bộ phát hiện đọc **dữ liệu thật** (bảo dưỡng quá hạn theo km, giấy tờ sắp hết hạn, xe không chạy,
  chuyến thiếu xe/lái, công việc quá hạn) → cảnh báo + đề xuất.
- Hành động tự động **duy nhất**: tạo nhiệm vụ AI chờ phê duyệt (chỉ khi quy tắc bật `auto_action` + quyền `ai.ops.approve`);
  người khác duyệt mới chuyển `cho_giao`. **Không ghi bảng nghiệp vụ.**
- Lịch định kỳ: pg_cron dispatcher — **mặc định tắt**, mỗi nhà xe bật riêng trong màn Giám sát; có chạy thử (dry-run),
  giới hạn lần thử, cờ dừng khần cấp (`dung_khan_cap`).

## 8. Phân tích & dự báo (Phase 03.1)

- Tab **Phân tích**: số liệu truy vết được (nguồn + kỳ + số dòng), phân biệt `thuc_te / uoc_tinh / du_bao / khong_du_du_lieu`;
  độ phủ < 50% → **không kết luận**. Xuất CSV (chống công thức sheet).

## 9. Dừng khẩn cấp & thu hồi quyền

1. **Tạm dừng một nhân viên AI:** Đội → trạng thái `tam_dung` (Worker từ chối claim/lease ngay).
2. **Thu hồi quyền:** nút **Thu hồi quyền** (cần `ai.agent.edit`, bắt buộc lý do ≥ 3 ký tự) → `ai_agent_revoke` → trạng thái `thu_hoi`;
   khôi phục bằng `ai_agent_restore`.
3. **Dừng Giám sát tự động:** tắt `scheduler_enabled` / tắt quy tắc (mặc định scheduler tắt, dry-run bật).
4. **Hủy nhiệm vụ đang chạy:** tab Nhiệm vụ → Dừng (ghi nhật ký "Người vận hành dừng").
5. **Khóa toàn cục:** gỡ quyền `ai.use` của vai trò trong Roles → toàn bộ AI Center đóng cửa.

## 10. Cấu hình & bảo mật

- **Khóa Gemini:** mỗi nhà xe tự nối khóa riêng (Vault, RPC `svc_tenant_gemini_secret`, chỉ `service_role` gọi được);
  Worker/Hỏi AI chỉ dùng đúng khóa của nhà xe đó, khóa **không bao giờ** xuống trình duyệt hay log
  (đã có test chống lộ khóa). Không có đường nào để nhà xe A đọc/ dùng khóa của nhà xe B.
- **Model:** runtime hiện chỉ gọi Gemini (provider `gemini`); danh mục provider/model được quản trị ở mục 10.1.
- Không hardcoded secret trong repo (chỉ `VITE_*` + `config.ts` phía client).

### 10.1 Chính sách model & dự phòng tự động

Hai lớp duyệt độc lập, cùng do Super Admin quản trị:

| Lớp | Nơi cấu hình | RPC / bảng | Ý nghĩa |
| --- | --- | --- | --- |
| Registry miễn phí toàn nền tảng | Super Admin → **Danh mục Provider & Model AI** | `platform_ai_model_registry_list/upsert` · `platform_ai_models` | Chỉ model `enabled` + `free_tier` + có nguồn HTTPS và người xác minh mới được dùng làm dự phòng. Worker đọc qua `svc_platform_ai_approved_models` (service-only). |
| Chính sách riêng từng nhà xe | Super Admin → **Nhà xe → model Gemini** | `platform_set_tenant_gemini_models` · `platform_tenant_gemini_models` · `tenant_gemini_model_policies` | Thu hẹp thêm danh sách cho một nhà xe cụ thể; nhà xe không tự sửa được. |

Thứ tự áp dụng khi chạy thật:

1. **Model chính** (nhà xe chọn khi nối khóa) phải nằm trong chính sách riêng (nếu đã khai báo) và trong registry nền tảng
   khi registry đã có dữ liệu. Sai ⇒ dừng ngay, báo lỗi cấu hình, **không** âm thầm đổi model/khóa.
2. **Allowlist dự phòng** = giao của registry nền tảng và chính sách nhà xe (chỉ có một phía thì dùng phía đó).
   Không có danh sách nào ⇒ **không** tự chọn model dự phòng (fail closed).
3. Khi model chính lỗi, chỉ chuyển sang model kế tiếp **trong allowlist** và **giữ nguyên khóa của nhà xe**;
   không bao giờ chuyển sang khóa dùng chung `GEMINI_API_KEY`/`AI_PROVIDERS`.

Điều kiện được phép chuyển model (lỗi có thể phục hồi): `429` (kể cả `RESOURCE_EXHAUSTED` khi HTTP là 403), `404`
(model/phiên bản đã ngừng hỗ trợ), `408`, `500`, `502`, `503`, `504`, quá thời gian chờ. **Không** chuyển model với
`400/401/402/403/422` (khóa sai, billing, request sai) — dừng và trả đúng mã lỗi để người vận hành xử lý.

Mã lý do ghi vào telemetry (`ai_activity_log`, `ai_tasks.result.fallback_reason`) đều đã khử thông tin nhạy cảm:

| Mã | Nghĩa |
| --- | --- |
| `provider_error_429` | Hết quota / rate limit |
| `provider_error_404` | Model không còn hỗ trợ (đã chuyển model khác) |
| `provider_error_5xx` | Provider tạm lỗi |
| `provider_timeout` / `provider_unreachable` | Quá thời gian chờ / không kết nối được |
| `non_retryable_provider_error_4xx` | Lỗi không thể phục hồi (khóa, quyền, billing, request) |
| `provider_fallback` | Đã chuyển model thành công nhưng không có mã lỗi cụ thể |

Hiển thị cho người dùng: `ai_tasks.result` lưu `model` (model **thực thi**), `active_model`, `configured_model`,
`provider`, `fallback_attempts`, `fallback_reason`; AI Command Center hiện cột **Model thực thi** theo từng nhiệm vụ và
thẻ kết nối hiện **Model thực tế gần nhất · dự phòng (lý do)**. Không suy đoán model từ cấu hình.

**Giới hạn hiện tại (cố ý):** runtime nhà xe chưa gọi nhà cung cấp khác Gemini. Muốn bật dự phòng provider khác
(OpenRouter/… ) cần bổ sung đúng ba thứ: khóa riêng của từng nhà xe (Vault + RPC service-only), dòng registry
`provider/capability` đã xác minh miễn phí, và adapter gọi provider trong `_shared` + test cách ly/cost. OpenRouter
hiện chỉ dùng cho agent viết code trên CI (`.github/workflows/openrouter-*.yml`, model `:free`), không nằm trong runtime TMS.

### 10.2 Registry áp cho mọi luồng AI, không riêng trợ lý chat

Registry miễn phí là **cửa duy nhất** cho model Gemini của mọi tính năng có gọi AI. Khi registry đã có model
`enabled + free_tier + đã xác minh`, các luồng dưới đây **không** còn tự khám phá model ngoài danh sách:

| Luồng | Edge Function | Cách áp registry | Khi danh sách rỗng |
| --- | --- | --- | --- |
| Trợ lý chat / nhiệm vụ AI | `ai-chat`, `ai-task-worker` | model chính + allowlist dự phòng (mục 10.1) | giữ nguyên cấu hình |
| Đọc giấy tờ (CCCD, đăng kiểm, đổ dầu, scan) | `doc-reader` · `_shared/doc_reader.ts` | `readDocument({ approvedModels })`; chỉ thử model đã duyệt, tự khám phá bị chặn | khám phá như trước |
| Soạn / sửa văn bản | `doc-writer` | `restrictProvidersToApproved()` + `geminiModels(p, fn, approved)` | giữ `AI_PROVIDERS` |
| Bài tuần Fanpage + nghiên cứu sự kiện | `fanpage` · `_shared/fanpage_ai.ts`, `_shared/event_marketing.ts` | `approvedModels` cho `writeAiPost`/`researchGroundedEvents`/`writeEventPlans` | giữ `AI_PROVIDERS` |
| Tạo ảnh AI Studio | `ai-studio` | `assertTenantModelApproved(model, approved 'image')` | giữ `GEMINI_IMAGE_MODEL` |
| Trợ lý giọng nói Gemini Live | `gemini-live-token` | `assertTenantModelApproved(model, approved 'audio')` | giữ `GEMINI_LIVE_MODEL` |
| Scan lệnh khi lưu Drive / quét QR lệnh | `drive`, `lenh` | `readDocument({ approvedModels })` qua `_shared/platform_ai_models.ts` | khám phá như trước |

Nguyên tắc: **không âm thầm hạ cấp**. Có registry mà không còn model dùng được ⇒ trả `503` với thông điệp
“chưa có model Gemini miễn phí nào được Super Admin duyệt …”, không gọi model có thể tính phí; người dùng vẫn
nhập tay / dùng bài mẫu được. Provider không phải Gemini trong `AI_PROVIDERS` (openai/claude/…) được giữ nguyên vì
registry hiện chỉ xác minh model Gemini.

**Chính sách model của nhà xe không làm gián đoạn AI đang chạy** (`platform_set_tenant_gemini_models`):

- Khôi phục dữ liệu cũ: nhà xe đang chạy model nào thì model đó là model được duyệt đầu tiên (không ghi đè).
- Gỡ khỏi danh sách đúng model nhà xe đang dùng mà model đó **vẫn** được duyệt trên nền tảng ⇒ từ chối (`22023`),
  buộc Super Admin đổi model của nhà xe trước.
- Model đó **đã bị thu hồi** khỏi registry ⇒ tự chuyển nhà xe sang model đã duyệt đầu tiên và ghi
  `audit_logs.action = 'platform_tenant_model_switch'` (`from`, `to`, `reason = model_removed_from_registry`).

Kiểm thử: `supabase/tests/database/107_gemini_model_policy_chuyen_model.test.sql`, `supabase/tests/unit/{doc_reader,fanpage_ai,event_marketing}.test.ts`.

### 10.3 Lưu trữ & dọn dẹp nhật ký AI

| Bảng | Chính sách | Thực thi |
| --- | --- | --- |
| `ai_live_sessions` (transcript giọng nói — dữ liệu cá nhân) | giữ **90 ngày**, xóa hẳn bản cũ | `app.svc_ai_live_purge()` · cron `don-nhat-ky-ai-live` 00:35 hằng ngày · chỉ service_role |
| `ai_activity_log` | **bất biến** (trigger chặn cả service_role), không dọn tự động | thiết kế có chủ đích để giữ bằng chứng chạy thật |
| `ai_tasks`, `ai_approvals`, `ai_studio_creations` | dữ liệu nghiệp vụ, giữ nguyên | không có đường xóa tự động |

Thử lại nhiệm vụ AI khi provider lỗi tạm thời: Worker ghi `retry_after` (backoff ≤ 5 phút, tối đa `max_attempts`)
rồi đưa nhiệm vụ về `cho_giao`. **Không có cron tự gọi Worker** vì Worker bắt buộc phiên đăng nhập người vận hành
(`ai.use` + `ai.task.assign`); giao diện hiện “Chờ thử lại lúc … · bấm Chạy sau thời điểm này” và nút **Chạy lại**
mở lại đúng lúc hết backoff. Không có cơ chế nào tự tạo nhiệm vụ mới hay tự gọi dịch vụ trả phí.

### 10.4 AI Studio (tạo/chỉnh ảnh) cần đúng ba quyền

AI Studio không phải màn hình "sửa cài đặt" thuần: ảnh do AI sinh ra nhưng đọc ảnh lại đi qua thư viện ảnh nhà xe.
Ba quyền được kiểm ở **máy chủ**, và giao diện gộp lại một chỗ bằng `studioAccess()` (`web/src/lib/aiStudioLogic.ts`):

| Quyền | Dùng để | Nơi thực thi |
| --- | --- | --- |
| `ai.use` | gọi Edge Function `ai-studio` để tạo/chỉnh ảnh | `supabase/functions/ai-studio/index.ts` |
| `settings.view` | mở (ký URL) ảnh kết quả trong bucket `company-photos` | policy `company_photos_obj_select` |
| `settings.edit` | "Lưu vào thư viện ảnh" (ghi `company_photo_assets`) | policy `company_photo_assets_insert` + `save_library` |

Trước đây tab AI Studio nằm trong nhóm nút chỉ hiện khi có `settings.edit`, còn lịch sử lại chỉ cần `ai.use` ⇒
người được cấp dùng AI (không sửa cài đặt) không mở được màn hình, và người chỉ có `settings.edit` mở được nhưng
bấm tạo là lỗi 403. Nay: tab mở theo `ai.use`, thiếu quyền thì vẫn bấm được để đọc **lý do bằng tiếng Việt**;
nút "Lưu vào thư viện ảnh" chỉ hiện khi có `settings.edit` (thiếu thì ghi rõ lý do thay vì để bấm rồi lỗi).

### 10.5 Không còn "AI tự ghi vé / lịch chạy"

Tính năng nhắn tin cho AI để ghi vé + lịch chạy (kèm bảng `ai_actions`, hàm `ai_apply` / `ai_undo` /
`ai_schedule_preview`) **đã bị gỡ** ở migration `20261205110000_go_tinh_nang_ai_luu_ve.sql` và được giữ nguyên
trạng thái gỡ bởi `supabase/tests/database/69_go_ai_luu_ve.test.sql`. Đừng đọc file migration cũ
`20261205100000_ai_ghi_ve_lich.sql` mà tưởng các hàm này còn tồn tại: chúng không có trong schema hiện hành và
không nơi nào trong `web/src` hay `supabase/functions` gọi tới. Nhân viên AI hiện **chỉ lập đề xuất**; Worker ghi
`execution_mode = 'proposal_requires_human_review'` và một bản ghi phê duyệt để người có thẩm quyền xem xét.

### 10.6 PostgREST chỉ thấy schema `public` (bẫy đã từng làm hỏng màn Super Admin)

Các bảng nội bộ nằm ở schema `app.*` (đúng chủ trương: không phơi ra API). Nhưng supabase-js luôn gọi
PostgREST, mà PostgREST chỉ phơi schema `public` ⇒ `.from('infrastructure_providers')`,
`.from('migration_steps')`, `.rpc('migration_create_job')` trong Edge Function **luôn** trả 404, dù bảng/hàm
có thật. Hệ quả trước khi sửa: tạo/sửa/xóa nhà cung cấp, ghi credentials, kiểm tra sức khỏe thành phần, tạo job
di dời, xem bước/nhà xe/tài sản của job, và đọc `platform_stats` — tất cả đều lỗi.

Cách sửa (`20261231220000_public_bridge_super_admin_app_schema.sql`): mở **đúng 8 view** `security_invoker`
trong `public` (hạ tầng: providers/components/health_checks/credentials; di dời: steps/job_tenants/job_assets;
`platform_stats`), chỉ cấp cho `service_role`, và 3 hàm bọc `public.migration_{create_job,list_jobs,update_step}`
chuyển tiếp xuống `app.*` (giữ nguyên `app.is_platform_admin()` theo JWT). **Không** mở cả schema `app` cho
PostgREST: hàm trong `app` mặc định `EXECUTE` cho PUBLIC nên mở schema sẽ thành lỗ hổng (ví dụ gọi được hàm dọn
nhật ký). `platform-migration` cũng được sửa để gọi `migration_create_job` bằng client **của người dùng** —
gọi bằng service_role thì `auth.uid() = null` nên hàm luôn báo “Chỉ Super Admin”.

Kiểm thử: `supabase/tests/database/111_public_bridge_super_admin_app_schema.test.sql` (8 view tồn tại và
`security_invoker`; `authenticated`/`anon` không có quyền nào; hàm bọc vẫn từ chối người thường; Super Admin tạo
job ⇒ đủ 8 bước, `created_by` đúng; service_role tạo/xóa được nhà cung cấp qua view).

## 11. Sự cố thường gặp

| Triệu chứng | Nguyên nhân / xử lý |
| --- | --- |
| "Nhà xe chưa kết nối Gemini API Key riêng" | Chưa nối khóa trong cài đặt → nối khóa, chạy lại nhiệm vụ |
| Nhiệm vụ `loi` ghi `provider_error_429` | Hết hạn mức/rate limit của khóa nhà xe. Đã tự thử các model trong allowlist; nếu vẫn lỗi: chờ hạn mức mới hoặc đổi khóa/model |
| Đề xuất mãi `cho_duyet` | Cần người có quyền `ai.task.approve` khác người giao (tự duyệt bị chặn) |
| Màn hình báo "Chưa tạo / Thiếu quyền" ở health | Kiểm tra migration đã chạy + quyền vai trò (probe chỉ-đọc) |
| Scheduler không chạy | pg_cron phải có trong môi trường + nhà xe tự bật lịch; mặc định tắt |
| "Model Gemini đang cấu hình chưa được Super Admin xác minh Free Tier" | Registry `platform_ai_models` đã có dữ liệu nhưng model đang chọn chưa bật/ chưa xác minh miễn phí → Super Admin bật đúng model hoặc đổi model nhà xe |
| "Model Gemini đang chọn không nằm trong danh sách model được quản trị viên cho phép" | Chính sách riêng của nhà xe (`tenant_gemini_model_policies`) không chứa model đang chọn → cập nhật chính sách hoặc chọn lại model |
| Không thấy model dự phòng nào được dùng | Allowlist dự phòng rỗng (registry/chính sách chưa duyệt) hoặc lỗi thuộc nhóm không thể phục hồi (`non_retryable_provider_error_*`) — hệ thống cố ý không đổi model |

## 12. Kiểm thử hồi quy

- `cd web && npm run check` — icons, typecheck, unit (**347 test**), build, extension, zip.
- `deno test supabase/tests/unit/` (**164 test**) — lõi AI: fallback quota/404/5xx, telemetry an toàn, allowlist
  registry ∩ chính sách nhà xe, cách ly khóa tenant, usage/token, **cổng model miễn phí cho đọc giấy tờ /
  soạn văn bản / fanpage** (registry rỗng ⇒ giữ cấu hình cũ; có registry ⇒ không tự khám phá model khác).
- `web/tests/unit/superAdminEndpoints.test.ts` — chống nối nhầm Edge Function: màn "Trung tâm di dời
  server" phải gọi `platform-migration` (không phải `platform-infrastructure`), và mọi `action` màn hình
  gọi phải có nhánh xử lý ở hàm Edge tương ứng.
- `web/tests/unit/aiPermissionCodesSync.test.ts` — chống lệch mã quyền: mọi `ai.*` mà giao diện dùng phải có
  trong migration (mã gõ sai ⇒ nút khóa vĩnh viễn mà typecheck không bắt được).
- CI PR: pgTAP (toàn bộ migration từ đầu, phân quyền, cách ly tenant), deno test Edge, Playwright E2E
  (đăng nhập/phân quyền, hợp tác DAG đầu-cuối với Worker thật trên Supabase local, Silent Update).
- pgTAP mới của đợt rà soát sâu: `105` registry miễn phí (ghi/đọc quyền), `107` chính sách model nhà xe
  không làm gián đoạn AI (từ chối gỡ model đang dùng, tự chuyển + audit khi model bị thu hồi),
  `108` `public.infrastructure_list()` chỉ Super Admin, `109` lưu trữ nhật ký Trợ lý AI 90 ngày,
  `111` cầu nối `app.*` → `public` cho PostgREST (chỉ service_role; hàm bọc vẫn chặn người thường),
  `112` khóa tạo banner AI (`svc_daily_ai_banner_claim`): chỉ service_role, một lượt tại một thời điểm,
  tối đa 3 lần/ngày, tôn trọng `retry_after`, không tạo lại khi bộ ảnh đã `ready`.
