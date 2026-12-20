# TMS AI – Phase 02.5: AI Command Center (giao diện điều hành)

Lưu ý triển khai hiện hành: hướng dẫn Preview trong tài liệu này thuộc quy trình nghiệm thu Phase 02.5 trước đây. Không bắt buộc tạo Preview/PR cho sửa đổi mới; tuân theo luồng trực tiếp `main` tại `CLAUDE.md` mục 10.


Giao diện: `web/src/screens/AICommandCenter.tsx` + `AICommandCenter.css`
Lớp dữ liệu: `web/src/lib/aiWorkforce.ts` (gọi mạng) + `web/src/lib/aiWorkforceLogic.ts` (thuần, test bằng Node)

Phase 02.5 là **phần giao diện** tiêu thụ backend Phase 02.4 (bảng/RPC AI Workforce),
Phase 02.6 (Worker thực thi) và Phase 02.7 (hợp đồng năng lực, thu hồi quyền).

## 1. Phân hệ trên màn hình

| Khối | Nội dung | Nguồn dữ liệu thật |
| --- | --- | --- |
| Bảng điều khiển tổng thể | Đội ngũ AI, nhiệm vụ, chờ phê duyệt, kết nối AI (model) | đếm từ `ai_agents`, `ai_tasks`, `ai_approvals`; `tenant_gemini_connection('status')` |
| Trạng thái máy chủ | Dò từng bảng/RPC bắt buộc, phân biệt 5 tình trạng: sẵn sàng / chưa tạo / thiếu quyền / mất kết nối / lỗi máy chủ | `ai_workforce_probe()` (chỉ đọc metadata, không thực thi RPC nghiệp vụ) |
| Đội ngũ AI | Hồ sơ, vai trò, chuyên môn, **năng lực** (`ai_agents.capabilities`), **model**, trạng thái; bật/tạm dừng, **thu hồi quyền**, **khôi phục** | `ai_agent_set_status`, `ai_agent_revoke`, `ai_agent_restore` |
| Nhiệm vụ | Giao việc (chạy Worker ngay), theo dõi tiến độ, **kết quả** (reply/JSON, cắt 12.000 ký tự), lỗi, lần thử, chờ thử lại, dừng | `ai_task_assign` → Edge Function `ai-task-worker` → `ai_task_worker_succeed/fail`; `ai_task_cancel` |
| Chờ phê duyệt | Hàng đợi, tác động, phê duyệt/từ chối có ghi chú; **người gửi không tự phê duyệt** (server chặn) | `ai_approval_decide` |
| Nhật ký | Lịch sử thực thi, cảnh báo, lỗi theo thời gian (append-only) | `ai_activity_log` |

## 2. Nguyên tắc đã kiểm chứng

- **Không dữ liệu mẫu, không nút giả:** mọi nút gọi RPC/Edge Function thật; server là nơi
  quyết định quyền (`ai.use`, `ai.agent.edit`, `ai.task.assign`, `ai.task.approve`).
  Giao diện chỉ ẩn/hiện nút (`canAttempt`) để dễ dùng.
- **Không lộ khóa bí mật:** trạng thái kết nối AI chỉ trả `connected` + tên model;
  khóa Gemini riêng nằm trong Vault, chỉ Worker (service_role) đọc được.
- **Không fallback sang dịch vụ trả phí:** Worker dùng đúng khóa của nhà xe (`tenantKeyOnly`); thiếu khóa thì dừng và báo rõ.
  > *Cập nhật (AI Center hiện hành):* model được phép chuyển tự động **trong allowlist miễn phí đã duyệt**
  > (registry nền tảng ∩ chính sách nhà xe), vẫn giữ nguyên khóa nhà xe — xem `docs/tms-ai-center-van-hanh.md` §10.1.
  > Ghi chú `allowModelFallback: false` ở trên chỉ đúng với phạm vi Phase 02.5 ban đầu.
- **Phục hồi khi Provider lỗi tạm thời / hết quota (429, 5xx):** Worker ghi `ai_task_worker_fail`
  với `retryable = true` → nhiệm vụ tự xếp lại hàng đợi với backoff mũ (≤ 5 phút, tối đa
  `max_attempts`). Giao diện hiển thị "Chờ thử lại lúc …"; **không tự tạo nhiệm vụ mới**.
  Lỗi cấu hình (thiếu/ sai khóa) là `retryable = false` → kết thúc rõ ràng.
- **Lỗi Worker nói đúng nguyên nhân:** lớp dữ liệu đọc thân phản hồi lỗi của Edge Function
  (`classifyWorkerFailure`) để phân biệt: hết quota, chưa kết nối Gemini, nhiệm vụ đang chờ
  thử lại (409 `retry_later`), Worker khác đang chạy, hết số lần thử, thiếu quyền.

## 3. Quan hệ với Phase 02.8–03.1 (tránh trùng lặp)

- **Phối hợp đa Agent / chuyển giao công việc (handoff), kho tri thức, tự động hoá, phân tích**
  thuộc Phase 02.8–03.1 — đang triển khai ở PR #366 / #385 (nhánh `arena/b6ff5e67-tms`,
  `arena/e8d1cb8a-tms`). Phase 02.5 **không** triển khai các phần này.
- "Trả kết quả" của nhiệm vụ đã có ở Phase 02.5 (ô kết quả trong tab Nhiệm vụ).
- Khi PR #385 gộp thêm tab "Hiệu suất thực thi" vào tab Nhật ký, cần soi lại xung đột
  `AICommandCenter.tsx` giữa hai PR (đã ghi trong mô tả PR Phase 02.5).

## 4. Kiểm thử

```sh
cd web
npm run check        # icons + typecheck + unit + build + extension + zip
npm run test:unit    # có test/unit/aiWorkforce*.test.ts (phân loại lỗi, kết quả, tổng hợp, dò backend)
```

pgTAP (chạy trên CI cùng Supabase local):

- `supabase/tests/database/98_tms_ai_workforce.test.sql` — RPC 02.4, RLS, append-only log.
- `supabase/tests/database/99_tms_ai_workforce_behavior.test.sql` — 2 tenant, tự phê duyệt bị chặn, cách ly.
- `supabase/tests/database/100_tms_ai_phase_02_7.test.sql` — tạo agent, năng lực, thu hồi/khôi phục, chống nâng quyền.
- `supabase/tests/database/101_tms_ai_phase_02_6_worker.test.sql` — claim/lease/succeed/fail, **retry khi Provider lỗi tạm thời**.
- `supabase/tests/database/105_tms_ai_workforce_probe.test.sql` — probe liệt kê đủ RPC mà giao diện gọi thật.

## 5. Kiểm tra trên Preview

1. Mở bản Preview của PR (Cloudflare Pages PR preview), đăng nhập tài khoản **owner/admin**
   của nhà xe có ít nhất 1 nhân viên AI.
2. Vào **AI Command Center**:
   - Bảng điều khiển tổng thể phải hiện số liệu khớp tab (đội ngũ, nhiệm vụ, chờ duyệt).
   - Ô "Kết nối AI" hiện đúng model nhà xe đang cấu hình hoặc "Chưa kết nối".
   - Khi backend thiếu bảng/RPC: màn "Trạng thái máy chủ" liệt kê đúng đối tượng thiếu và có
     nút **Kiểm tra lại**.
3. **Giao việc** cho 1 nhân viên AI đang hoạt động → tab Nhiệm vụ hiện trạng thái chạy và
   ô **Kết quả** trả về văn bản AI thật (không phải đổi trạng thái giả).
4. Giao nhiệm vụ có ý định ghi (ví dụ "cập nhật…") → nhiệm vụ xong sẽ tạo bản ghi
   **Chờ phê duyệt**; đăng nhập tài khoản **khác** người giao để phê duyệt (người giao tự
   phê duyệt sẽ bị server từ chối).
5. **Thu hồi quyền** 1 nhân viên AI (bắt buộc lý do ≥ 3 ký tự) → nhiệm vụ đang chạy bị hủy,
   nút **Khôi phục** xuất hiện; khôi phục xong agent ở trạng thái tạm dừng.
6. Tắt mạng giữa chừng → giao diện báo "Mất kết nối" kèm nút Thử lại, không trắng dữ liệu cũ.
7. Tài khoản chỉ có `ai.use` (không có `ai.agent.edit` / `ai.task.assign` / `ai.task.approve`)
   vẫn xem được toàn bộ nhưng **không** thấy nút quản lý / giao việc / phê duyệt.

## 6. Giới hạn đã biết

- Tạo/sửa năng lực nhân viên AI từ giao diện (RPC `ai_agent_create`,
  `ai_agent_set_capabilities`) thuộc phần mở rộng Phase 02.7 — hiện tạo agent bằng SQL
  có kiểm soát; chưa có màn tạo agent trong Phase 02.5.
- Phối hợp đa Agent / chuyển giao công việc: xem mục 3.
- Số liệu hiệu suất (token, thời gian chạy) do PR #385 thêm qua `result.metrics`;
  Phase 02.5 chỉ hiển thị dữ liệu `result` mà Worker đã ghi.
