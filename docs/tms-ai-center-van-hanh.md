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

- **Khóa Gemini:** mỗi nhà xe tự nối khóa riêng (Vault, RPC `svc_tenant_gemini_secret`); Worker chỉ dùng đúng khóa + đúng
  model đã cấu hình (`allowModelFallback: false`), khóa **không bao giờ** xuống trình duyệt hay log (đã có test chống lộ khóa).
- **Model:** hiện chỉ tích hợp Gemini (kiểu provider `gemini`, kiến trúc `resolveChatProviders` cho phép mở rộng provider
  cùng giao thức — chưa bật nhà cung cấp khác vì chưa có khóa/đường kiểm chứng).
- Không hardcoded secret trong repo (chỉ `VITE_*` + `config.ts` phía client).

## 11. Sự cố thường gặp

| Triệu chứng | Nguyên nhân / xử lý |
| --- | --- |
| "Nhà xe chưa kết nối Gemini API Key riêng" | Chưa nối khóa trong cài đặt → nối khóa, chạy lại nhiệm vụ |
| Nhiệm vụ `loi` có thông báo "máy chủ AI đang bận (429)" | Hết hạn mức khóa → chờ/reset hạn mức hoặc đổi model |
| Đề xuất mãi `cho_duyet` | Cần người có quyền `ai.task.approve` khác người giao (tự duyệt bị chặn) |
| Màn hình báo "Chưa tạo / Thiếu quyền" ở health | Kiểm tra migration đã chạy + quyền vai trò (probe chỉ-đọc) |
| Scheduler không chạy | pg_cron phải có trong môi trường + nhà xe tự bật lịch; mặc định tắt |

## 12. Kiểm thử hồi quy

- `cd web && npm run check` — icons, typecheck, unit (273 test), build, extension, zip.
- CI PR: pgTAP (toàn bộ migration từ đầu, phân quyền, cách ly tenant), deno test Edge, Playwright E2E
  (đăng nhập/phân quyền, hợp tác DAG đầu-cuối với Worker thật trên Supabase local, Silent Update).
