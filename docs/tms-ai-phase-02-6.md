# TMS AI – Phase 02.6: Agent Execution Worker

## Phạm vi

Phase 02.6 bổ sung Worker thật cho hàng đợi `public.ai_tasks`, dùng kết nối Gemini riêng của đúng nhà xe đã có trong TMS. Không thêm provider/runtime mới, không đọc khóa chung, không ghi dữ liệu nghiệp vụ trực tiếp.

Migration: `20261213190000_tms_ai_phase_02_6_execution_worker.sql`
Edge Function: `supabase/functions/ai-task-worker/index.ts`
Kiểm thử: `supabase/tests/database/101_tms_ai_phase_02_6_worker.test.sql`

## Luồng thực thi

1. Người dùng giao nhiệm vụ trong AI Command Center.
2. Trình duyệt gọi `ai_task_worker` bằng JWT phiên hiện tại.
3. `ai_task_worker_authorize` lấy tenant từ JWT, kiểm `ai.use` + `ai.task.assign`, kiểm agent đang hoạt động và kiểm từng capability bằng `app.ai_agent_can`.
4. Edge Function dùng service role để claim task qua RPC nội bộ; token claim không bao giờ trả về trình duyệt.
5. Worker lấy Gemini API Key riêng của tenant từ Vault bằng `svc_tenant_gemini_secret`. Không fallback sang `GEMINI_API_KEY` hoặc `AI_PROVIDERS` dùng chung.
6. Worker nạp dữ liệu nghiệp vụ bằng JWT người dùng và `loadAiBusinessContext`. Quyền dữ liệu bị giới hạn ở capability đọc đã xác minh.
7. Worker gọi lõi Gemini hiện có `runAiChat` và lưu kết quả JSON vào `ai_tasks.result`.
8. Nghiệp vụ ghi hoặc yêu cầu thay đổi tạo bản đề xuất và hàng chờ `ai_approvals`. Worker không tự ghi dữ liệu nghiệp vụ, không tự phê duyệt.
9. Lỗi tạm thời được xếp retry với backoff; lỗi không retry kết thúc task. Hủy task hoặc thu hồi agent làm mất claim token và chuyển state sang `cancelled`.

## State machine

| Worker state | Trạng thái giao diện tương thích |
| --- | --- |
| `queued` | `cho_giao` |
| `claimed` | `cho_giao` |
| `running` | `dang_chay` |
| `succeeded` | `xong` |
| `failed` | `loi` |
| `cancelled` | `huy` |

Các cột lease/claim token/attempt được quản lý phía server. RPC claim/start/heartbeat/succeed/fail chỉ cấp EXECUTE cho `service_role`. Trình duyệt chỉ được gọi RPC authorize bằng JWT người dùng.

## Bảo mật

- Tenant ID không nhận từ payload client; lấy từ `app.ai_require_permission`.
- Capability phải thuộc agent và được người giao task có quyền; không tin scope do client tự gửi.
- Mặc định task không chỉ định scope chỉ nhận capability đọc mà chính người giao task được quyền; scope tường minh phải nằm trong quyền của agent và người giao.
- Capability ghi hoặc ý định thay đổi tạo approval request; chỉ tạo đề xuất, không thực thi thao tác.
- Gemini secret chỉ đọc phía server từ Vault; không log hoặc trả khóa.
- Quyền và capability được xác minh lại ngay trước khi Worker bắt đầu; trạng thái agent được kiểm tra cả ở bước start/heartbeat/complete.
- Claim token không được chọn bởi role authenticated và không xuất hiện trong response.
- Kết quả giới hạn 64 KB; lỗi lưu tối đa 1.000 ký tự.
- Trigger đồng bộ các lệnh hủy/thu hồi hiện có sang `execution_state='cancelled'`.

## Giới hạn còn lại cần nghiệm thu

- Worker hiện được kích hoạt ngay sau khi giao task trong Command Center; task chờ retry có thể chạy lại bằng nút **Chạy** sau thời điểm `retry_after`. Chưa cấu hình lịch nền/cron vì repository chưa có cấu hình scheduler và secret invocation được phê duyệt.
- Worker hiện thực hiện nhiệm vụ AI đọc/phân tích và lập đề xuất bằng Gemini tenant-specific. Nó chưa có bộ công cụ ghi dữ liệu nghiệp vụ; phê duyệt ở phase này là phê duyệt đề xuất, không phải xác nhận rằng thay đổi đã được thực hiện.
- Nhà xe chưa kết nối Gemini riêng sẽ nhận lỗi cấu hình rõ ràng; task không được báo thành công.
- Giới hạn lịch sử của phase 02.6: phase đó không chạy migration/deploy Edge Function Production và không merge PR trong phạm vi nghiệm thu lúc bấy giờ. Đây không phải lệnh cấm phát hành các phase tiếp theo; sửa lỗi/phát triển tiếp theo tuân theo `CLAUDE.md` mục 10.

## Kiểm thử / rollback

CI phải chạy migration từ đầu, toàn bộ pgTAP, typecheck Edge Function, E2E và kiểm tra secrets. Nếu bất kỳ kiểm thử nào thất bại, sửa trước khi nghiệm thu.

Rollback cần giữ lại task history: trước hết dừng giao task mới, sau đó thu hồi Edge Function; chỉ rollback migration sau khi xác nhận không còn task đang `claimed` / `running`. Không xóa `ai_tasks`, `ai_approvals` hoặc `ai_activity_log`.
