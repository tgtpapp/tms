// SA05 — Luồng giao việc OpenCode tách khỏi Edge Function runtime để kiểm thử hồi quy
// bằng deno test với deps giả lập. Nguyên tắc chống lỗi gốc:
// 1) Slot claim nguyên tử trong DB TRƯỚC khi tạo Issue/dispatch (không còn đếm-rồi-hành-động);
// 2) Chặn nhiệm vụ trùng theo scope (module + prompt chuẩn hóa);
// 3) Không để Issue mồ côi: mọi nhánh thất bại sau khi tạo Issue đều đóng Issue + giải phóng slot;
// 4) Emergency Stop chen giữa chừng ở mọi điểm kiểm tra (trước claim, trước dispatch,
//    sau dispatch) và luôn thắng: hủy run vừa kích hoạt nếu đã dispatch.

import {
  buildOpenCodeTaskIssue,
  isValidIssueNumber,
  validateOpenCodeDispatchInput,
} from "./opencode-task.ts";
import { normalizeOpenCodeTaskScope, SLOT_TTL_MINUTES, type SlotClaimOutcome } from "./slots.ts";

export type OpenCodeSettings = { stop_requested: boolean; max_concurrent_opencode_runs: number } | null;

export type OpenCodeIdentityResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

export type OpenCodeIssueResult =
  | { ok: true; number: number; url?: string }
  | { ok: false; status: number; detail: string; ownerMismatch?: boolean };

export type OpenCodeDispatchResult =
  | { ok: true }
  | { ok: false; status: number; detail: string };

export type OpenCodeDeps = {
  getSettings(): Promise<OpenCodeSettings>;
  // Token GitHub phải thuộc owner; thất bại → từ chối giao việc với lỗi chi tiết.
  verifyIdentity(): Promise<OpenCodeIdentityResult>;
  // Đếm run OpenCode đang hoạt động qua GitHub API; null = không đọc được (fail-closed).
  countActiveRuns(): Promise<number | null>;
  // Claim nguyên tử (SQL): 'claimed' | 'duplicate' | 'at_capacity' | 'stopped' | 'unavailable'.
  claimSlot(scope: string, maxConcurrent: number): Promise<SlotClaimOutcome>;
  attachSlotDispatchInfo(scope: string, issueNumber: number): Promise<void>;
  releaseSlot(scope: string, reason: string): Promise<void>;
  createIssue(draft: { title: string; body: string }): Promise<OpenCodeIssueResult>;
  dispatchWorkflow(issueNumber: number): Promise<OpenCodeDispatchResult>;
  closeIssue(issueNumber: number, reason: string): Promise<void>;
  // Tìm run đã được kích hoạt cho Issue (best-effort, dùng cho hủy khi Stop chen sau dispatch).
  findRunForIssue(issueNumber: number): Promise<{ id: number } | undefined>;
  cancelRun(runId: number): Promise<void>;
};

export type OpenCodeCoreResponse = { status: number; body: Record<string, unknown> };

const response = (status: number, body: Record<string, unknown>): OpenCodeCoreResponse => ({ status, body });

export async function dispatchOpenCodeTaskCore(
  body: { module?: unknown; prompt?: unknown } | null,
  deps: OpenCodeDeps,
): Promise<OpenCodeCoreResponse> {
  const input = validateOpenCodeDispatchInput(body);
  if (!input.ok) return response(input.status, { error: input.error });
  const module = typeof body?.module === "string" ? body.module : "";

  // 1) Emergency Stop: fail-closed khi không xác minh được trạng thái.
  const settings = await deps.getSettings();
  if (!settings) return response(503, { error: "Không xác minh được Emergency Stop; từ chối giao việc (fail-closed)." });
  if (settings.stop_requested) return response(409, { error: "Emergency Stop đang bật; không giao việc OpenCode mới." });
  // Giới hạn đồng thời cấu hình ở DB chỉ là đầu vào: ép về 1–3 ở server để giá
  // trị hỏng/lớn bất thường (vd 999) không vô hiệu hóa quota agent.
  const rawMaxConcurrent = Number(settings.max_concurrent_opencode_runs);
  const maxConcurrent = Number.isFinite(rawMaxConcurrent)
    ? Math.min(3, Math.max(1, Math.trunc(rawMaxConcurrent)))
    : 1;

  // 2) Danh tính token phải là owner (giữ nguyên ràng buộc cũ).
  const identity = await deps.verifyIdentity();
  if (!identity.ok) return response(identity.status, { error: identity.error });

  // 3) Fail-closed khi GitHub không cho biết số run đang chạy (lớp bảo vệ thứ hai;
  //    slot trong DB là lớp bảo vệ chính chống race).
  const activeRuns = await deps.countActiveRuns();
  if (activeRuns === null) return response(502, { error: "Không đọc được trạng thái workflow OpenCode; từ chối giao việc (fail-closed)." });

  // 4) Claim slot NGUYÊN TỬ trước khi tạo Issue/dispatch. Race hai request đồng thời
  //    được xử lý bằng khóa hàng settings FOR UPDATE trong SQL: request thua bị từ chối
  //    rõ ràng (duplicate/at_capacity/stopped), không bao giờ vượt hạn mức.
  const scope = await normalizeOpenCodeTaskScope(module, input.prompt);
  const claim = await deps.claimSlot(scope, maxConcurrent);
  if (claim === "stopped") return response(409, { error: "Emergency Stop đang bật; không giao việc OpenCode mới." });
  if (claim === "at_capacity") {
    return response(409, { error: `Đã đạt giới hạn ${maxConcurrent} nhiệm vụ OpenCode đồng thời; chờ hoàn tất trước khi giao việc mới.` });
  }
  if (claim === "duplicate") {
    return response(409, { error: "Nhiệm vụ trùng: đã có một nhiệm vụ OpenCode cùng nội dung đang chạy; không tạo nhiệm vụ trùng." });
  }
  if (claim !== "claimed") {
    return response(503, { error: "Không đặt chỗ được slot nhiệm vụ (fail-closed); thử lại sau." });
  }

  // 5) Tạo Issue sau khi đã giữ slot; mọi nhánh thất bại từ đây phải đóng Issue + giải phóng slot.
  const taskId = crypto.randomUUID();
  const issueDraft = buildOpenCodeTaskIssue(taskId, input.prompt);
  const issue = await deps.createIssue(issueDraft);
  if (!issue.ok) {
    await deps.releaseSlot(scope, "issue_create_failed");
    return response(502, { error: `Không tạo được task Issue cho OpenCode (HTTP ${issue.status}).`, detail: issue.detail.slice(0, 500) });
  }
  if (!isValidIssueNumber(issue.number)) {
    await deps.closeIssue(issue.number, "invalid_issue_number");
    await deps.releaseSlot(scope, "issue_invalid");
    return response(502, { error: "Task Issue không được xác nhận hợp lệ; đã từ chối dispatch." });
  }

  // Persist issue identity before dispatch so cron can close an orphan if the
  // Edge Function is interrupted between issue creation and GitHub workflow start.
  try {
    await deps.attachSlotDispatchInfo(scope, issue.number);
  } catch {
    await deps.closeIssue(issue.number, "slot_issue_link_failed");
    await deps.releaseSlot(scope, "slot_issue_link_failed");
    return response(502, { error: "Không liên kết được Task Issue với slot; đã từ chối dispatch.", issue_number: issue.number });
  }

  // 6) Re-check Emergency Stop NGAY TRƯỚC dispatch (Stop có thể chen sau khi claim).
  // Fail-closed cả khi không đọc được settings (null): không xác minh được trạng
  // thái dừng thì tuyệt đối không dispatch — trước đây null bị bỏ qua như "không dừng".
  const preDispatchSettings = await deps.getSettings();
  if (preDispatchSettings?.stop_requested !== false) {
    await deps.closeIssue(issue.number, "emergency_stop_before_dispatch");
    await deps.releaseSlot(scope, "stopped_before_dispatch");
    return response(409, {
      error: preDispatchSettings
        ? "Emergency Stop được kích hoạt trong lúc chuẩn bị giao việc; đã đóng Issue và giải phóng slot."
        : "Không xác minh được Emergency Stop trước khi dispatch (fail-closed); đã đóng Issue và giải phóng slot.",
      issue_number: issue.number,
    });
  }

  const dispatch = await deps.dispatchWorkflow(issue.number);
  if (!dispatch.ok) {
    // Không để Issue mồ côi: dispatch thất bại → đóng Issue + giải phóng slot.
    await deps.closeIssue(issue.number, "dispatch_failed");
    await deps.releaseSlot(scope, "dispatch_failed");
    return response(502, {
      error: `Chưa kích hoạt được workflow OpenCode (HTTP ${dispatch.status}); Issue #${issue.number} đã được đóng.`,
      detail: dispatch.detail.slice(0, 500),
    });
  }
  // 7) Stop chen NGAY SAU khi GitHub nhận dispatch: hủy run vừa kích hoạt (best-effort),
  //    đóng Issue, giải phóng slot và báo cáo 409 — không để nhiệm vụ chạy tiếp "lậu".
  const postDispatchSettings = await deps.getSettings();
  if (postDispatchSettings?.stop_requested !== false) {
    const run = await deps.findRunForIssue(issue.number);
    if (run) await deps.cancelRun(run.id);
    await deps.closeIssue(issue.number, "emergency_stop_after_dispatch");
    await deps.releaseSlot(scope, "stopped_after_dispatch");
    return response(409, {
      error: postDispatchSettings
        ? "Emergency Stop được kích hoạt ngay sau khi dispatch; đã hủy run và đóng Issue."
        : "Không xác minh được Emergency Stop ngay sau dispatch (fail-closed); đã cố hủy run và đóng Issue.",
      issue_number: issue.number,
      cancelled_run_id: run?.id ?? null,
    });
  }

  return response(202, { accepted: true, status: "queued", task_id: taskId, issue_number: issue.number, issue_url: issue.url });
}
