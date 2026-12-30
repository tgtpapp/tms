// SA05 — Đặt chỗ (slot reservation) nguyên tử cho agent OpenCode và worker nhánh.
// Logic thuần, không import thư viện ngoài (trừ opencode-task.ts cùng module) để
// `deno test supabase/tests/unit/` chạy được mà không cần mạng. Phần nguyên tử thật
// nằm ở SQL: platform_self_heal_slot_claim (migration 20270115000000) khóa hàng
// settings FOR UPDATE — cùng ổ khóa với platform_self_heal_stop/worker_claim — nên
// Stop khẩn cấp và claim không thể chen nhau; unique partial index (kind, scope)
// chặn trùng nhiệm vụ; đếm slot hoạt động chặn vượt hạn mức đồng thời.

import { OPENCODE_RUN_TITLE_PREFIX, type WorkflowRunLite } from "./opencode-task.ts";

export type SlotKind = "opencode" | "branch";
export type SlotClaimOutcome = "claimed" | "duplicate" | "at_capacity" | "stopped" | "unavailable";

// TTL chỉ là fallback sau khi GitHub đã đọc đầy đủ và xác nhận không còn worker active;
// concurrency group có thể giữ workflow queued lâu hơn timeout job.
export const SLOT_TTL_MINUTES = 75;
// Độ trễ chấp nhận được giữa lúc claim và khi GitHub hiển thị run tương ứng.
export const SLOT_NO_RUN_GRACE_MINUTES = 15;

export type ActiveSlotView = {
  kind: SlotKind;
  scope: string;
  run_id?: string | null;
  issue_number?: number | null;
  claimed_at: string; // ISO timestamp
};

export type SlotReleaseDecision = {
  kind: SlotKind;
  scope: string;
  reason:
    | "stale_ttl"
    | "no_run_materialized"
    | "worker_not_active"
    | "run_success"
    | "run_failure"
    | "run_cancelled";
};

export function isStaleSlot(claimedAtIso: string, nowMs: number, ttlMinutes: number = SLOT_TTL_MINUTES): boolean {
  const claimed = Date.parse(claimedAtIso);
  if (!Number.isFinite(claimed)) return true;
  return nowMs - claimed > ttlMinutes * 60_000;
}

function ageMinutes(claimedAtIso: string, nowMs: number): number {
  const claimed = Date.parse(claimedAtIso);
  if (!Number.isFinite(claimed)) return Number.POSITIVE_INFINITY;
  return (nowMs - claimed) / 60_000;
}

// Băm phạm vi nhiệm vụ OpenCode để chặn nhiệm vụ trùng: cùng module + cùng nội dung
// prompt (đã chuẩn hóa khoảng trắng) đang còn slot hoạt động → bị từ chối là "duplicate".
export async function normalizeOpenCodeTaskScope(module: string, prompt: string): Promise<string> {
  const canonical = `${module}\u0000${prompt.replace(/\s+/g, " ").trim()}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest).slice(0, 16)).map(b => b.toString(16).padStart(2, "0")).join("");
}

export function normalizeBranchScope(branch: string): string {
  return branch.trim();
}

function openCodeRunForIssue(runs: WorkflowRunLite[], issueNumber: number | null | undefined): WorkflowRunLite | undefined {
  if (!Number.isSafeInteger(issueNumber) || (issueNumber as number) < 1) return undefined;
  const expected = `${OPENCODE_RUN_TITLE_PREFIX}${issueNumber}`;
  return runs
    .filter(run => run.display_title === expected)
    // Ngày thiếu/không hợp lệ tính là 0 (xếp cuối) thay vì NaN phá vỡ thứ tự (§33/§35).
    .sort((a, b) => (Date.parse(b.created_at ?? "") || 0) - (Date.parse(a.created_at ?? "") || 0))[0];
}

// Quyết định giải phóng slot cho một lượt dọn (sweep). Thuần tính toán để kiểm thử:
// - slot OpenCode: run tương ứng đã kết thúc → giải phóng theo kết luận; không thấy run
//   nào sau hạn trễ > SLOT_NO_RUN_GRACE_MINUTES → dispatch không materialize → giải phóng;
// - slot nhánh: nhánh không còn worker nào đang chạy và đã quá hạn trễ → giải phóng;
// - TTL chỉ là fallback sau khi GitHub đã đọc đầy đủ và không còn worker tương ứng.
export function decideSlotReleases(input: {
  slots: ActiveSlotView[];
  opencodeRuns: WorkflowRunLite[];
  activeBranchNames: ReadonlySet<string>;
  // Chỉ giải phóng khi hai nguồn GitHub đều được đọc đầy đủ; undefined/false là unknown.
  opencodeRunsReadable?: boolean;
  branchRunsReadable?: boolean;
  nowMs: number;
}): SlotReleaseDecision[] {
  const decisions: SlotReleaseDecision[] = [];
  for (const slot of input.slots) {
    const stale = isStaleSlot(slot.claimed_at, input.nowMs);
    const gracePassed = ageMinutes(slot.claimed_at, input.nowMs) > SLOT_NO_RUN_GRACE_MINUTES;
    const run = slot.kind === "opencode" ? openCodeRunForIssue(input.opencodeRuns, slot.issue_number) : undefined;

    // Live GitHub evidence outranks TTL. A workflow can remain queued behind a
    // concurrency group longer than its job timeout; TTL alone never proves death.
    if (slot.kind === "branch" && (input.branchRunsReadable !== true || input.activeBranchNames.has(slot.scope))) continue;
    if (slot.kind === "opencode") {
      if (input.opencodeRunsReadable !== true) continue;
      if (!Number.isSafeInteger(slot.issue_number) || (slot.issue_number as number) < 1) continue;
      if (run && run.status !== "completed") continue;
      if (run?.status === "completed") {
        const reason = run.conclusion === "success" ? "run_success"
          : run.conclusion === "cancelled" ? "run_cancelled"
          : "run_failure";
        decisions.push({ kind: "opencode", scope: slot.scope, reason });
        continue;
      }
    }

    // Only after GitHub is readable and no matching worker is active may TTL
    // release a slot. This also handles malformed claimed_at conservatively.
    if (stale) {
      decisions.push({ kind: slot.kind, scope: slot.scope, reason: "stale_ttl" });
      continue;
    }
    if (slot.kind === "opencode") {
      if (!run && gracePassed) {
        decisions.push({ kind: "opencode", scope: slot.scope, reason: "no_run_materialized" });
        continue;
      }
      continue;
    }
    if (gracePassed) {
      decisions.push({ kind: "branch", scope: slot.scope, reason: "worker_not_active" });
      continue;
    }
  }
  return decisions;
}

// Bằng chứng dừng khẩn cấp: chỉ gọi là "đã dừng xác nhận" khi không còn run hoạt động
// của BẤT KỲ workflow SA05 nào và không còn slot hoạt động.
export const SA05_WORKFLOW_FILES = [
  "tms-self-heal-worker.yml",
  "tms-main-self-heal.yml",
  "tms-ai-auto-repair.yml",
  "opencode-issue-agent.yml",
] as const;

export type WorkflowActiveState = {
  workflow: string;
  activeRunIds: number[];
  cancelledRunIds: number[];
  cancelFailedRunIds: number[];
};

export type StopEvidence = {
  stop_requested: boolean;
  verified_clear: boolean;
  remaining_active_runs: Array<{ workflow: string; run_id: number }>;
  cancelled_runs: number[];
  cancel_failed_runs: number[];
  active_slots: { branch: number; opencode: number };
};

export function summarizeStopEvidence(input: {
  stopRequested: boolean;
  workflowStates: WorkflowActiveState[];
  activeSlotCount: { branch: number; opencode: number };
}): StopEvidence {
  const remaining = input.workflowStates.flatMap(state =>
    state.activeRunIds.map(run_id => ({ workflow: state.workflow, run_id })));
  return {
    stop_requested: input.stopRequested,
    verified_clear: remaining.length === 0
      && input.activeSlotCount.branch === 0 && input.activeSlotCount.opencode === 0,
    remaining_active_runs: remaining,
    cancelled_runs: input.workflowStates.flatMap(state => state.cancelledRunIds),
    cancel_failed_runs: input.workflowStates.flatMap(state => state.cancelFailedRunIds),
    active_slots: input.activeSlotCount,
  };
}
