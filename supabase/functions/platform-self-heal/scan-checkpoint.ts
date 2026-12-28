// SA05 — Checkpoint cho quét sâu (Deep Scan) để tiếp tục sau timeout/rate-limit mà
// không quét lại tệp đã hoàn thành. Logic thuần, không import thư viện ngoài.
// Trạng thái lưu trong bảng platform_self_heal_scan_checkpoints (migration 20270115000000):
// mỗi lượt quét ghi tiến độ (tệp đã quét thành công, phát hiện, tệp đọc lỗi) sau mỗi
// SCAN_PERSIST_EVERY tệp; lượt quét sau (cùng commit + depth, trong cửa sổ adopt) tiếp tục
// từ checkpoint thay vì quét lại từ đầu. `complete` chỉ được xác lập khi MỌI tệp đủ điều
// kiện đều đã được đọc thành công — không tuyên bố hoàn tất khi còn thiếu phạm vi.

export type ScanCheckpointStatus = "running" | "complete" | "partial" | "failed" | "cancelled";

export type ScanCheckpointRow = {
  run_id: string;
  commit_sha: string;
  depth: string;
  status: ScanCheckpointStatus;
  planned_files: number;
  processed_paths: string[];
  failed_paths: string[];
  findings: Array<{ id: string; [key: string]: unknown }>;
  error: string | null;
  updated_at: string;
};

// Cửa sổ cho phép một lượt quét mới nhận (adopt) checkpoint của lượt khác cùng commit:
// đủ để vượt timeout, không "hồi sinh" tiến độ quá cũ sau khi mã đã đổi.
export const SCAN_CHECKPOINT_ADOPT_WINDOW_MS = 24 * 60 * 60 * 1000;
// Nhịp lưu tiến độ: mỗi N tệp quét xong ghi checkpoint một lần (tránh ghi DB từng tệp).
export const SCAN_PERSIST_EVERY = 25;
// Ngân sách thời gian quét trong MỘT lần gọi Edge Function (giới hạn mềm trước gateway).
export const SCAN_DEADLINE_MS = 45_000;

export function canAdoptCheckpoint(
  checkpoint: Pick<ScanCheckpointRow, "commit_sha" | "depth" | "status" | "updated_at">,
  commitSha: string,
  depth: string,
  nowMs: number,
): boolean {
  if (checkpoint.commit_sha !== commitSha || checkpoint.depth !== depth) return false;
  // "failed" vẫn giữ tiến độ đã lưu (lỗi cứng giữa chừng) nên được resume; "complete" và
  // "cancelled" là trạng thái cuối của checkpoint, không adopt lại.
  if (checkpoint.status !== "partial" && checkpoint.status !== "running" && checkpoint.status !== "failed") return false;
  const updated = Date.parse(checkpoint.updated_at);
  if (!Number.isFinite(updated)) return false;
  return nowMs - updated <= SCAN_CHECKPOINT_ADOPT_WINDOW_MS;
}

export function filterRemainingFiles<T extends { path: string }>(files: T[], processedPaths: Iterable<string>): T[] {
  const processed = processedPaths instanceof Set ? processedPaths : new Set(processedPaths);
  return files.filter(file => !processed.has(file.path));
}

export function shouldPersistProgress(successfulProcessedTotal: number): boolean {
  return successfulProcessedTotal > 0 && successfulProcessedTotal % SCAN_PERSIST_EVERY === 0;
}

// Hợp nhất tiến độ cũ + mới: tệp thành công bỏ khỏi danh sách lỗi (retry thành công),
// phát hiện khử trùng lặp theo id ổn định (cùng tệp quét lại ra cùng id).
export function mergeCheckpointProgress(input: {
  previousProcessed: string[];
  previousFailed: string[];
  previousFindings: Array<{ id: string }>;
  newlyProcessed: string[];
  newlyFailed: string[];
  newFindings: Array<{ id: string }>;
}): { processed: string[]; failed: string[]; findings: Array<{ id: string }> } {
  const processed = [...new Set([...input.previousProcessed, ...input.newlyProcessed])];
  const processedSet = new Set(processed);
  const failed = [...new Set([...input.previousFailed, ...input.newlyFailed])].filter(path => !processedSet.has(path));
  const findingsById = new Map<string, { id: string }>();
  for (const finding of [...input.previousFindings, ...input.newFindings]) findingsById.set(finding.id, finding);
  return { processed, failed, findings: [...findingsById.values()] };
}

export type ScanFinalizeInput = {
  eligibleFiles: number;
  processedSuccessful: number;
  failedPaths: number;
  selectionTruncated: boolean;
  treeTruncated: boolean;
  unownedSourceFiles: number;
  oversizedSourceFiles: number;
  blockingFindings: boolean;
  stopRequested: boolean;
  deadlineReached: boolean;
  hardError: boolean;
};

export type ScanFinalizeOutcome = {
  complete: boolean;
  checkpointStatus: ScanCheckpointStatus;
  scanState: "issues_found" | "no_blocking_findings" | "partial" | "failed" | "cancelled";
  runStatus: "success" | "failure" | "cancelled";
};

// Phân loại kết quả: hoàn tất / một phần / thất bại / bị hủy. `complete` chỉ khi mọi
// tệp đủ điều kiện đã được đọc thành công và không có nguyên nhân thiếu phạm vi nào.
export function finalizeScanOutcome(input: ScanFinalizeInput): ScanFinalizeOutcome {
  const coverageFullyRead = input.processedSuccessful + input.failedPaths >= input.eligibleFiles
    && input.failedPaths === 0
    && !input.selectionTruncated && !input.treeTruncated
    && input.unownedSourceFiles === 0 && input.oversizedSourceFiles === 0;
  const complete = coverageFullyRead && input.processedSuccessful === input.eligibleFiles;
  if (input.stopRequested) {
    return { complete: false, checkpointStatus: "cancelled", scanState: "cancelled", runStatus: "cancelled" };
  }
  if (input.hardError) {
    return { complete: false, checkpointStatus: "failed", scanState: "failed", runStatus: "failure" };
  }
  if (!complete) {
    // Hết ngân sách thời gian hoặc thiếu phạm vi (lỗi đọc tệp, tree cắt cụt, tệp không sở hữu):
    // kết quả là "một phần" có tiến độ lưu, tuyệt đối không xác nhận hoàn tất.
    return { complete: false, checkpointStatus: "partial", scanState: "partial", runStatus: "failure" };
  }
  return {
    complete: true,
    checkpointStatus: "complete",
    // scan_state giữ nguyên ngữ nghĩa hiện có cho UI (blocking findings vẫn là "issues_found").
    scanState: completeScanState(input.blockingFindings),
    runStatus: "success",
  };
}

// Khi complete, scan_state phân biệt có phát hiện chặn hay không (giữ hành vi cũ cho UI).
export function completeScanState(blockingFindings: boolean): "issues_found" | "no_blocking_findings" {
  return blockingFindings ? "issues_found" : "no_blocking_findings";
}

// ---- Tự tiếp tục theo checkpoint (mô hình quét antivirus) ------------------------------
// Một lần gọi Edge Function chỉ quét trong ngân sách SCAN_DEADLINE_MS. Khi hết ngân sách
// mà chưa đủ coverage, lượt quét kết thúc ở "partial" kèm checkpoint còn hiệu lực; client
// (hoặc cron khi trình duyệt đã đóng) tự gọi bước tiếp theo trên CÙNG run cho đến khi đủ
// coverage, chạm giới hạn bảo vệ, bị tạm dừng/hủy, hoặc gặp rào cản cố định không thể hoàn
// tất bằng cách quét tiếp (file ngoài ownership, file quá lớn, tree/selection bị cắt cụt).
// `complete` vẫn chỉ được xác lập qua finalizeScanOutcome — bước tiếp tục không tự tuyên bố PASS.
export const MAX_SCAN_INVOCATIONS = 40;
export const MAX_CONSECUTIVE_SCAN_ERRORS = 3;
export const SCAN_LEASE_MS = 90_000;
export const SCAN_HISTORY_LIMIT = 60;

export type ScanIncompleteReason =
  | "deadline_reached"
  | "file_read_failures"
  | "selection_truncated"
  | "tree_truncated"
  | "unowned_source_files"
  | "oversized_source_files"
  | "paused"
  | "attempts_exhausted"
  | "stopped";

export function collectIncompleteReasons(input: {
  deadlineReached: boolean;
  failedPaths: number;
  selectionTruncated: boolean;
  treeTruncated: boolean;
  unownedSourceFiles: number;
  oversizedSourceFiles: number;
  paused: boolean;
  attemptsExhausted: boolean;
  stopRequested: boolean;
}): ScanIncompleteReason[] {
  const reasons: ScanIncompleteReason[] = [];
  if (input.deadlineReached) reasons.push("deadline_reached");
  if (input.failedPaths > 0) reasons.push("file_read_failures");
  if (input.selectionTruncated) reasons.push("selection_truncated");
  if (input.treeTruncated) reasons.push("tree_truncated");
  if (input.unownedSourceFiles > 0) reasons.push("unowned_source_files");
  if (input.oversizedSourceFiles > 0) reasons.push("oversized_source_files");
  if (input.paused) reasons.push("paused");
  if (input.attemptsExhausted) reasons.push("attempts_exhausted");
  if (input.stopRequested) reasons.push("stopped");
  return reasons;
}

// Rào cản cố định: quét tiếp không bao giờ đủ coverage vì thiếu phạm vi vĩnh viễn.
export function hasPermanentCoverageBlocker(input: {
  selectionTruncated: boolean;
  treeTruncated: boolean;
  unownedSourceFiles: number;
  oversizedSourceFiles: number;
}): boolean {
  return input.selectionTruncated || input.treeTruncated
    || input.unownedSourceFiles > 0 || input.oversizedSourceFiles > 0;
}

export type ScanContinuationAction = "continue" | "complete" | "paused" | "terminal_partial" | "failed" | "cancelled";

// Quyết định sau MỘT bước quét: tiếp tục tự động, đã hoàn tất, tạm dừng, kết thúc một phần
// không thể tiếp tục, thất bại cứng, hay đã hủy. Giới hạn lượt chống lặp vô hạn.
export function decideScanContinuation(input: {
  complete: boolean;
  checkpointStatus: ScanCheckpointStatus;
  paused: boolean;
  stopped: boolean;
  permanentBlocker: boolean;
  invocationsUsed: number;
  maxInvocations?: number;
}): { resumable: boolean; action: ScanContinuationAction } {
  const maxInvocations = input.maxInvocations ?? MAX_SCAN_INVOCATIONS;
  if (input.stopped || input.checkpointStatus === "cancelled") return { resumable: false, action: "cancelled" };
  if (input.complete) return { resumable: false, action: "complete" };
  if (input.checkpointStatus === "failed") return { resumable: false, action: "failed" };
  if (input.paused) return { resumable: false, action: "paused" };
  if (input.permanentBlocker) return { resumable: false, action: "terminal_partial" };
  if (input.invocationsUsed >= maxInvocations) return { resumable: false, action: "terminal_partial" };
  return { resumable: true, action: "continue" };
}

// Lease một tiến trình quét cho mỗi run: chỉ tiến trình giữ lease mới được ghi tiến độ.
// Lease tự hết hạn nếu tiến trình chết giữa chừng để lượt sau nhận quyền tiếp tục.
export function scanLeaseActive(lease: { expiresAtMs: number } | null | undefined, nowMs: number): boolean {
  return Boolean(lease && lease.expiresAtMs > nowMs);
}

export function scanLeaseRetryAfterMs(lease: { expiresAtMs: number } | null | undefined, nowMs: number): number {
  if (!lease) return 0;
  return Math.max(0, lease.expiresAtMs - nowMs);
}
