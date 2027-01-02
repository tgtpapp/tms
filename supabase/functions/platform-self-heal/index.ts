import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";
import { compareScanFindings, parseScanAllowlist, partitionScanFindings, scanFileLimit, scanTextFile, selectScanFiles, summarizeFindings, type ScanAllowlistEntry, type ScanDepth, type ScanFinding, type OwnershipRule } from "./scanner.ts";
import { isLockfilePath, isPackageJsonPath, scanLockfile, scanPackageJson } from "./dependency-scan.ts";
import { scanTreeUploadRisks } from "./upload-scan.ts";
import { findLatestOpenCodeRun, isValidIssueNumber, mapOpenCodeRunStatus, OPENCODE_STATUS_PAGE_SIZE, type WorkflowRunLite } from "./opencode-task.ts";
import { buildModuleTaskIssue, decideModuleTaskDedup, findOpenDraftModuleTaskPullRequest, isWorkflowScopeEnforced, mapOpenCodeTaskStatus as mapModuleTaskStatus, MODULE_TASK_KIND, needsLiveModuleTaskReverification, validateModuleTaskInput } from "./module-task.ts";
import { dispatchOpenCodeTaskCore, type OpenCodeDeps } from "./dispatch-core.ts";
import { decideSlotReleases, normalizeOpenCodeTaskScope, SA05_WORKFLOW_FILES, SLOT_TTL_MINUTES, summarizeStopEvidence, type SlotClaimOutcome, type WorkflowActiveState } from "./slots.ts";
import { isDayAllowed, isScheduleModeKnown, isWithinWindow, localScheduleParts, type ScheduleSettings } from "./schedule.ts";
import { evaluateCronHealth, type CronHealth } from "./reconcile.ts";
import { canAdoptCheckpoint, collectIncompleteReasons, decideScanContinuation, finalizeScanOutcome, filterRemainingFiles, hasPermanentCoverageBlocker, mergeCheckpointProgress, shouldPersistProgress, MAX_CONSECUTIVE_SCAN_ERRORS, MAX_SCAN_INVOCATIONS, SCAN_DEADLINE_MS, SCAN_HISTORY_LIMIT, SCAN_LEASE_MS, type ScanCheckpointRow, type ScanCheckpointStatus } from "./scan-checkpoint.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_PROJECT_REF = (() => {
  try {
    return new URL(SUPABASE_URL).hostname.split(".")[0] ?? "";
  } catch {
    return "";
  }
})();
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GITHUB_TOKEN = Deno.env.get("GITHUB_AGENT_TOKEN") ?? Deno.env.get("GITHUB_TOKEN") ?? "";
const REPO = "tgtpapp/tms";
const WORKFLOW = "tms-self-heal-worker.yml";
const TIME_ZONE = "Asia/Ho_Chi_Minh"; // dùng cho scheduled_slot; logic lịch ở ./schedule.ts
const GITHUB_OIDC_JWKS = createRemoteJWKSet(
  new URL("https://token.actions.githubusercontent.com/.well-known/jwks"),
);
// GitHub migrates OIDC `sub` claims to the immutable subject format that embeds
// owner/repo IDs (`repo:OWNER@ID/REPO@ID:ref:...`). This is automatic for
// repositories created, renamed or transferred after 2026-07-15, and was
// observed for tgtpapp/tms on 2026-12-27. Repositories that have not been
// migrated keep the legacy name-based format (`repo:OWNER/REPO:ref:...`).
// Accept both: each candidate pairs the exact repository names with values only
// GitHub can sign, and every caller still checks `repository`, `ref`, the
// workflow ref and the event name exactly, so trust stays fail-closed.
function acceptableSelfHealSubs(payload: Record<string, unknown>): string[] {
  const repository = String(payload.repository ?? "");
  const ref = String(payload.ref ?? "");
  const owner = String(payload.repository_owner ?? "");
  const ownerId = String(payload.repository_owner_id ?? "");
  const repoId = String(payload.repository_id ?? "");
  const legacy = `repo:${repository}:ref:${ref}`;
  const immutable = owner && ownerId && repoId
    ? `repo:${owner}@${ownerId}/${repository.slice(owner.length + 1)}@${repoId}:ref:${ref}`
    : "";
  return immutable && immutable !== legacy ? [legacy, immutable] : [legacy];
}
async function isTrustedSelfHealWorker(token: string): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, GITHUB_OIDC_JWKS, {
      issuer: "https://token.actions.githubusercontent.com",
      audience: "urn:tms:self-heal:worker",
    });
    // GitHub OIDC tokens stopped carrying `workflow_ref` (observed 2026-12-26);
    // `job_workflow_ref` now carries the same value. Accept either, fail closed
    // when both are missing.
    const workflowRef = String(payload.workflow_ref ?? payload.job_workflow_ref ?? "");
    return payload.repository === REPO
      && payload.ref === "refs/heads/main"
      && acceptableSelfHealSubs(payload).includes(String(payload.sub))
      && payload.event_name === "workflow_dispatch"
      && workflowRef === "tgtpapp/tms/.github/workflows/tms-self-heal-worker.yml@refs/heads/main";
  } catch {
    return false;
  }
}
async function isTrustedMainSelfHealWorker(token: string): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, GITHUB_OIDC_JWKS, {
      issuer: "https://token.actions.githubusercontent.com",
      audience: "urn:tms:self-heal:worker",
    });
    const workflowRef = String(payload.workflow_ref ?? payload.job_workflow_ref ?? "");
    return payload.repository === REPO
      && payload.ref === "refs/heads/main"
      && acceptableSelfHealSubs(payload).includes(String(payload.sub))
      && payload.event_name === "workflow_dispatch"
      && workflowRef === "tgtpapp/tms/.github/workflows/tms-main-self-heal.yml@refs/heads/main";
  } catch {
    return false;
  }
}
async function isTrustedCiAutoRepairWorker(token: string): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, GITHUB_OIDC_JWKS, {
      issuer: "https://token.actions.githubusercontent.com",
      audience: "urn:tms:self-heal:worker",
    });
    const workflowRef = String(payload.workflow_ref ?? payload.job_workflow_ref ?? "");
    return payload.repository === REPO
      && payload.ref === "refs/heads/main"
      && acceptableSelfHealSubs(payload).includes(String(payload.sub))
      && (payload.event_name === "workflow_run" || payload.event_name === "workflow_dispatch")
      && workflowRef === "tgtpapp/tms/.github/workflows/tms-ai-auto-repair.yml@refs/heads/main";
  } catch {
    return false;
  }
}

const PRODUCTION_ADMIN_ORIGIN = "https://tmsadmin.pages.dev";
const isAllowedAdminOrigin = (origin: string | null) =>
  origin === PRODUCTION_ADMIN_ORIGIN ||
  /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.tmsadmin\.pages\.dev$/i.test(origin ?? "");
const CORS = {
  "Access-Control-Allow-Origin": PRODUCTION_ADMIN_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Vary": "Origin",
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
});
const ghHeaders = {
  Authorization: `Bearer ${GITHUB_TOKEN}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "TMS-AI-Self-Healing",
};

// Mọi lời gọi GitHub API đều có timeout (§40): fetch không timeout có thể treo
// tới khi nền tảng giết invocation, giữ slot/lease và treo lượt quét/giao việc.
// AbortError/TimeoutError lan truyền như lỗi mạng hiện có — các điểm gọi đã có
// .catch hoặc đường lỗi fail-closed tương ứng.
const GH_FETCH_TIMEOUT_MS = 20_000;
function ghFetch(input: string, init?: RequestInit): Promise<Response> {
  return fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(GH_FETCH_TIMEOUT_MS) });
}
type ScanContext = {
  runId: string;
  service: ReturnType<typeof createClient<any>>;
  isStopped: () => Promise<boolean>;
  isPaused?: () => Promise<boolean>;
  forceFresh?: boolean;
};

async function persistScanCheckpoint(
  service: ReturnType<typeof createClient<any>>,
  runId: string,
  commitSha: string,
  depth: ScanDepth,
  status: "running" | "complete" | "partial" | "failed" | "cancelled",
  planned: number,
  processed: string[],
  failed: string[],
  findings: ScanFinding[],
  error: string | null = null,
) {
  const { error: upsertError } = await service.rpc("platform_self_heal_scan_checkpoint_upsert", {
    p_run_id: runId, p_commit_sha: commitSha, p_depth: depth, p_status: status,
    p_planned_files: planned, p_processed: processed, p_failed: failed,
    p_findings: findings, p_error: error,
  });
  // Ghi checkpoint lỗi phải lộ ra để caller đánh dấu tệp lỗi/partial trung thực,
  // thay vì tin rằng tiến độ đã lưu (§37). Các đường lỗi cứng đã có sẵn try/catch
  // best-effort giữ tiến độ quanh lời gọi này.
  if (upsertError) throw new Error(`Không ghi được checkpoint lượt quét: ${upsertError.message}`);
}

// Ghi checkpoint "cancelled" nhưng giữ nguyên tiến độ đã lưu (tệp đã quét/phát hiện).
async function persistCancelledCheckpoint(
  service: ReturnType<typeof createClient<any>>,
  runId: string,
  commitSha: string,
  depth: ScanDepth,
) {
  try {
    if (!/^[0-9a-f]{40}$/i.test(commitSha)) return;
    const { data: existing } = await service.from("platform_self_heal_scan_checkpoints")
      .select("planned_files,processed_paths,failed_paths,findings").eq("run_id", runId).maybeSingle();
    await persistScanCheckpoint(
      service, runId, commitSha, depth, "cancelled",
      existing?.planned_files ?? 0, existing?.processed_paths ?? [],
      existing?.failed_paths ?? [], existing?.findings ?? [], "cancelled_by_admin",
    );
  } catch { /* best-effort */ }
}

async function runRepositoryScan(depth: ScanDepth, ctx: ScanContext) {
  const refResponse = await ghFetch(`https://api.github.com/repos/${REPO}/git/ref/heads/main`, { headers: ghHeaders });
  if (!refResponse.ok) throw new Error(`Không đọc được commit main để quét (HTTP ${refResponse.status}).`);
  const refPayload = await refResponse.json() as { object?: { sha?: string } };
  const commitSha = refPayload.object?.sha ?? "";
  if (!/^[0-9a-f]{40}$/i.test(commitSha)) throw new Error("GitHub trả commit SHA không hợp lệ.");

  try {
  const [treeResponse, ownershipResponse, dependencyResponse, ciResponse, allowlistResponse] = await Promise.all([
    ghFetch(`https://api.github.com/repos/${REPO}/git/trees/${commitSha}?recursive=1`, { headers: ghHeaders }),
    ghFetch(`https://api.github.com/repos/${REPO}/contents/.github/module-ownership.json?ref=${commitSha}`, { headers: ghHeaders }),
    ghFetch(`https://api.github.com/repos/${REPO}/dependabot/alerts?state=open&per_page=100`, { headers: ghHeaders }),
    ghFetch(`https://api.github.com/repos/${REPO}/actions/workflows/ci.yml/runs?branch=main&per_page=1`, { headers: ghHeaders }),
    ghFetch(`https://api.github.com/repos/${REPO}/contents/supabase/functions/platform-self-heal/scan-allowlist.json?ref=${commitSha}`, { headers: ghHeaders }),
  ]);
  if (!treeResponse.ok) throw new Error(`Không đọc được Git tree (HTTP ${treeResponse.status}).`);
  if (!ownershipResponse.ok) throw new Error(`Không đọc được ownership manifest (HTTP ${ownershipResponse.status}); từ chối quét khi chưa thể loại trừ M07.`);
  const treePayload = await treeResponse.json() as { truncated?: boolean; tree?: Array<{ path: string; sha: string; size?: number; type: string }> };
  const ownershipPayload = await ownershipResponse.json() as { content?: string; encoding?: string };
  if (ownershipPayload.encoding !== "base64" || !ownershipPayload.content) throw new Error("Ownership manifest không có nội dung base64 hợp lệ.");
  const manifestBytes = Uint8Array.from(atob(ownershipPayload.content.replace(/\s/g, "")), char => char.charCodeAt(0));
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as { rules?: OwnershipRule[] };
  if (!Array.isArray(manifest.rules) || !manifest.rules.some(rule => rule.scope === "M07")) {
    throw new Error("Không xác minh được quy tắc loại trừ M07; dừng quét fail-closed.");
  }

  // Allowlist false-positive của SA05 (tùy chọn; thiếu/hỏng → rỗng = không suppress gì).
  let scanAllowlist: ScanAllowlistEntry[] = [];
  if (allowlistResponse.ok) {
    try {
      const allowlistPayload = await allowlistResponse.json() as { content?: string; encoding?: string };
      if (allowlistPayload.encoding === "base64" && allowlistPayload.content) {
        const allowlistBytes = Uint8Array.from(atob(allowlistPayload.content.replace(/\s/g, "")), char => char.charCodeAt(0));
        scanAllowlist = parseScanAllowlist(new TextDecoder().decode(allowlistBytes));
      }
    } catch { scanAllowlist = []; }
  }

  const treeFiles = (treePayload.tree ?? []).filter(item => item.type === "blob")
    .map(item => ({ path: item.path, sha: item.sha, size: item.size }));
  const limit = scanFileLimit(depth);
  const selection = selectScanFiles(treeFiles, manifest.rules, limit);

  // ---- Checkpoint: resume tiến độ cũ (cùng run, hoặc adopt từ lượt khác cùng commit+depth).
  let resumed = false;
  let adoptedFrom: string | null = null;
  let processedPaths: string[] = [];
  let failedPaths: string[] = [];
  let checkpointFindings: ScanFinding[] = [];
  const sameRun = await ctx.service.from("platform_self_heal_scan_checkpoints")
    .select("run_id,commit_sha,depth,status,planned_files,processed_paths,failed_paths,findings,error,updated_at")
    .eq("run_id", ctx.runId).maybeSingle();
  const sameRunRow = sameRun.data as ScanCheckpointRow | null;
  if (!ctx.forceFresh && sameRunRow && canAdoptCheckpoint(sameRunRow, commitSha, depth, Date.now())) {
    processedPaths = (sameRunRow.processed_paths ?? []) as string[];
    failedPaths = (sameRunRow.failed_paths ?? []) as string[];
    checkpointFindings = (sameRunRow.findings ?? []) as ScanFinding[];
    resumed = true;
  } else if (!ctx.forceFresh) {
    const { data: adopted } = await ctx.service.rpc("platform_self_heal_scan_checkpoint_adopt", {
      p_run_id: ctx.runId, p_commit_sha: commitSha, p_depth: depth,
    });
    const adoptedRow = adopted as { adopted_from?: string; processed_paths?: string[]; failed_paths?: string[]; findings?: ScanFinding[] } | null;
    if (adoptedRow?.adopted_from) {
      adoptedFrom = adoptedRow.adopted_from;
      processedPaths = adoptedRow.processed_paths ?? [];
      failedPaths = adoptedRow.failed_paths ?? [];
      checkpointFindings = adoptedRow.findings ?? [];
      resumed = true;
    }
  }
  const eligiblePathSet = new Set(selection.files.map(file => file.path));
  processedPaths = processedPaths.filter(path => eligiblePathSet.has(path));
  const processedSet = new Set(processedPaths);
  const remaining = filterRemainingFiles(selection.files, processedSet);

  const findings: ScanFinding[] = [...checkpointFindings];
  let newlyFailed: string[] = [];
  let deadlineReached = false;
  let pauseRequested = false;
  let cursor = 0;
  const deadlineAt = Date.now() + SCAN_DEADLINE_MS;
  const persistProgress = () => persistScanCheckpoint(
    ctx.service, ctx.runId, commitSha, depth, "running",
    selection.totalEligible, [...processedSet], failedPaths, findings,
  );
  const workers = Array.from({ length: 6 }, async () => {
    while (cursor < remaining.length) {
      if (pauseRequested) return;
      if (Date.now() > deadlineAt) { deadlineReached = true; return; }
      const file = remaining[cursor++];
      try {
        const response = await ghFetch(`https://api.github.com/repos/${REPO}/git/blobs/${file.sha}`, { headers: ghHeaders });
        if (!response.ok) { newlyFailed.push(file.path); continue; }
        const blob = await response.json() as { content?: string; encoding?: string };
        if (blob.encoding !== "base64" || !blob.content) { newlyFailed.push(file.path); continue; }
        const bytes = Uint8Array.from(atob(blob.content.replace(/\s/g, "")), char => char.charCodeAt(0));
        const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        findings.push(...scanTextFile(file.path, source, depth));
        if (isPackageJsonPath(file.path)) findings.push(...scanPackageJson(file.path, source));
        processedSet.add(file.path);
        if (shouldPersistProgress(processedSet.size)) {
          await persistProgress();
          if (!pauseRequested && ctx.isPaused && await ctx.isPaused()) pauseRequested = true;
        }
      } catch {
        newlyFailed.push(file.path);
      }
    }
  });
  await Promise.all(workers);
  const pausedNow = pauseRequested || Boolean(ctx.isPaused && await ctx.isPaused());

  // Dependency lockfiles (ngoài coverage mã nguồn) + rủi ro tệp trong cây (archive/executable).
  let dependencyFilesScanned = 0;
  // Lockfile vượt hạn mức đọc cũng tính là chưa quét được (không âm thầm loại
  // khỏi candidates): còn lockfile chưa quét thì lượt quét không bao giờ complete.
  let lockfileReadFailures = treeFiles.filter(file => isLockfilePath(file.path) && (file.size ?? 0) > 5_000_000).length;
  const lockfileCandidates = treeFiles
    .filter(file => isLockfilePath(file.path) && (file.size ?? 0) <= 5_000_000)
    .sort((a, b) => a.path.localeCompare(b.path));
  for (const lockfile of lockfileCandidates) {
    try {
      const lockResponse = await ghFetch(`https://api.github.com/repos/${REPO}/git/blobs/${lockfile.sha}`, { headers: ghHeaders });
      if (!lockResponse.ok) { lockfileReadFailures++; continue; }
      const lockBlob = await lockResponse.json() as { content?: string; encoding?: string };
      if (lockBlob.encoding !== "base64" || !lockBlob.content) { lockfileReadFailures++; continue; }
      const lockBytes = Uint8Array.from(atob(lockBlob.content.replace(/\s/g, "")), char => char.charCodeAt(0));
      findings.push(...scanLockfile(lockfile.path, new TextDecoder("utf-8").decode(lockBytes)));
      dependencyFilesScanned++;
    } catch { lockfileReadFailures++; }
  }
  findings.push(...scanTreeUploadRisks(treeFiles));

  // Hợp nhất tiến độ cũ + mới (retry thành công rời danh sách lỗi; khử trùng lặp theo id).
  failedPaths = [...new Set([...failedPaths, ...newlyFailed])].filter(path => !processedSet.has(path));
  const merged = mergeCheckpointProgress({
    previousProcessed: [...processedSet],
    previousFailed: failedPaths,
    previousFindings: findings,
    newlyProcessed: [],
    newlyFailed: [],
    newFindings: [],
  });
  processedPaths = merged.processed;
  failedPaths = merged.failed;
  const finalFindings = merged.findings as ScanFinding[];
  // Áp allowlist SA05 (false positive có lý do); critical không bao giờ bị suppress.
  const partitioned = partitionScanFindings(finalFindings, scanAllowlist, new Date().toISOString());
  const keptFindings = partitioned.kept;

  let dependencyAdvisories: { status: string; total: number; critical: number; high: number; url?: string } = {
    status: "unavailable", total: 0, critical: 0, high: 0,
  };
  if (dependencyResponse.ok) {
    const alerts = await dependencyResponse.json() as Array<{ html_url?: string; security_advisory?: { severity?: string } }>;
    const severe = alerts.filter(alert => ["critical", "high"].includes(alert.security_advisory?.severity ?? ""));
    dependencyAdvisories = {
      status: "available",
      total: alerts.length,
      critical: severe.filter(alert => alert.security_advisory?.severity === "critical").length,
      high: severe.filter(alert => alert.security_advisory?.severity === "high").length,
      url: "https://github.com/tgtpapp/tms/security/dependabot",
    };
  }
  let latestCi: { status: string; conclusion: string | null; runId?: number; url?: string } = { status: "unavailable", conclusion: null };
  if (ciResponse.ok) {
    const ciPayload = await ciResponse.json() as { workflow_runs?: Array<{ id: number; status: string; conclusion: string | null; html_url: string }> };
    const latest = ciPayload.workflow_runs?.[0];
    if (latest) latestCi = { status: latest.status, conclusion: latest.conclusion, runId: latest.id, url: latest.html_url };
  }

  const severityOrder: Record<ScanFinding["severity"], number> = { critical: 0, high: 1, medium: 2, low: 3 };
  keptFindings.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity] || a.path.localeCompare(b.path) || a.line - b.line);
  const summary = summarizeFindings(keptFindings);
  const ciResultVerified = latestCi.status === "completed" && ["success", "failure"].includes(latestCi.conclusion ?? "");
  const dependencyBlocking = dependencyAdvisories.status === "available" && (dependencyAdvisories.critical + dependencyAdvisories.high) > 0;
  const ciBlocking = latestCi.status === "completed" && latestCi.conclusion === "failure";
  const blockingFindings = summary.critical > 0 || summary.high > 0 || dependencyBlocking || ciBlocking;
  const stopRequested = Boolean(await ctx.isStopped());
  // `complete` phản ánh độ phủ quét: chỉ xác lập khi MỌI tệp đủ điều kiện được đọc thành
  // công. Checkpoint giúp lượt sau hoàn tất nốt — không bao giờ "hoàn tất ảo".
  const outcome = finalizeScanOutcome({
    eligibleFiles: selection.totalEligible,
    processedSuccessful: processedPaths.length,
    // Lỗi đọc lockfile tính như lỗi đọc tệp: chưa quét được lockfile thì lượt quét
    // là partial (checkpoint cho lượt sau thử lại), không bao giờ complete ảo.
    failedPaths: failedPaths.length + lockfileReadFailures,
    selectionTruncated: selection.truncated,
    treeTruncated: Boolean(treePayload.truncated),
    unownedSourceFiles: selection.unownedSourceFiles,
    oversizedSourceFiles: selection.oversizedSourceFiles,
    blockingFindings,
    stopRequested,
    deadlineReached,
    hardError: false,
  });
  const complete = outcome.complete;
  const checkpointStatus = outcome.checkpointStatus;
  await persistScanCheckpoint(
    ctx.service, ctx.runId, commitSha, depth, checkpointStatus,
    selection.totalEligible, processedPaths, failedPaths, keptFindings,
  );

  const resultValue = outcome.scanState;
  return {
    version: 1,
    depth,
    scanned_at: new Date().toISOString(),
    commit_sha: commitSha,
    source_ref: "main",
    scope: "repository-source-excluding-M07",
    coverage: {
      source_files_scanned: processedPaths.length,
      source_files_eligible: selection.totalEligible,
      unowned_source_files: selection.unownedSourceFiles,
      oversized_source_files: selection.oversizedSourceFiles,
      source_files_limit: limit,
      tree_truncated: Boolean(treePayload.truncated),
      selection_truncated: selection.truncated,
      failed_file_reads: failedPaths.length,
      dependency_files_scanned: dependencyFilesScanned,
      dependency_lockfile_failures: lockfileReadFailures,
      suppressed_findings: partitioned.suppressed.length,
      dependency_advisories: dependencyAdvisories.status,
      ci_result_verified: ciResultVerified,
      runtime_health: "not_scanned_production_boundary",
    },
    checkpoint: {
      resumed,
      adopted_from: adoptedFrom,
      processed_total: processedPaths.length,
      failed_total: failedPaths.length,
      deadline_reached: deadlineReached,
      paused: pausedNow,
      status: checkpointStatus,
    },
    dependency_advisories: dependencyAdvisories,
    latest_main_ci: latestCi,
    findings: keptFindings,
    summary,
    complete,
    incomplete_reasons: collectIncompleteReasons({
      deadlineReached, failedPaths: failedPaths.length + lockfileReadFailures,
      selectionTruncated: selection.truncated, treeTruncated: Boolean(treePayload.truncated),
      unownedSourceFiles: selection.unownedSourceFiles, oversizedSourceFiles: selection.oversizedSourceFiles,
      paused: pausedNow, attemptsExhausted: false, stopRequested,
    }),
    blocking: blockingFindings,
    result: resultValue,
  };
  } catch (error) {
    // Lỗi cứng giữa chừng: đánh dấu checkpoint failed NHƯNG giữ nguyên tiến độ đã lưu
    // (tệp đã quét/phát hiện không bị xóa) để lượt sau resume tiếp thay vì làm lại từ đầu.
    try {
      if (/^[0-9a-f]{40}$/i.test(commitSha)) {
        const { data: existing } = await ctx.service.from("platform_self_heal_scan_checkpoints")
          .select("planned_files,processed_paths,failed_paths,findings").eq("run_id", ctx.runId).maybeSingle();
        await persistScanCheckpoint(
          ctx.service, ctx.runId, commitSha, depth, "failed",
          existing?.planned_files ?? 0, existing?.processed_paths ?? [],
          existing?.failed_paths ?? [], existing?.findings ?? [],
          error instanceof Error ? error.message : "unknown",
        );
      }
    } catch { /* best-effort */ }
    throw error;
  }
}

const excluded = (name: string) =>
  name === "main" || /^(release|production|prod|hotfix)(\/|-|$)/i.test(name) ||
  /^(dependabot|renovate)\//i.test(name) || name.startsWith("ai/self-heal-");
const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

// Ủy quyền cho bản thuần đã kiểm thử trong schedule.ts — bản sao tại chỗ trước
// đây trùng logic và rơi xuống nhánh date_range khi mode lạ (xem §30).
function isScheduleDayAllowed(settings: ScheduleSettings, local: ReturnType<typeof localScheduleParts>): boolean {
  return isDayAllowed(settings, local);
}

// Dọn slot: nhả slot OpenCode có run kết thúc/không materialize, slot nhánh không còn
// worker, và slot quá TTL (crash). Best-effort — lỗi sweep không được làm hỏng cron.
async function sweepSelfHealSlots(service: ReturnType<typeof createClient<any>>): Promise<{ released: number; error?: string }> {
  try {
    const { data: activeSlots, error } = await service.from("platform_self_heal_slots")
      .select("kind,scope,run_id,issue_number,claimed_at").is("released_at", null).limit(200);
    if (error) return { released: 0, error: "slot_read_failed" };
    const slots = (activeSlots ?? []) as Array<{ kind: string; scope: string; run_id: string | null; issue_number: number | null; claimed_at: string }>;

    // Run OpenCode gần đây (một lượt đọc dùng cho mọi slot).
    let opencodeRuns: WorkflowRunLite[] = [];
    // Đọc tối đa 3 trang như đường tra cứu trạng thái: chỉ nhìn trang mới nhất
    // khiến run của slot cũ hơn 100 run gần nhất bị coi là "không materialize".
    let opencodeRunsReadable = true;
    for (let page = 1; page <= 3 && opencodeRunsReadable; page++) {
      const pageResponse = await ghFetch(`https://api.github.com/repos/${REPO}/actions/workflows/${OPENCODE_WORKFLOW_FILE}/runs?per_page=${OPENCODE_STATUS_PAGE_SIZE}&page=${page}`, { headers: ghHeaders });
      if (!pageResponse.ok) { opencodeRunsReadable = false; opencodeRuns = []; break; }
      const pageRuns = ((await pageResponse.json()) as { workflow_runs?: WorkflowRunLite[] }).workflow_runs ?? [];
      opencodeRuns.push(...pageRuns);
      if (pageRuns.length < OPENCODE_STATUS_PAGE_SIZE) break;
    }

    // Nhánh đang có worker hoạt động (từ display_title "Self-heal <branch> · <run_id>").
    const activeWorkerRuns = await readActiveWorkflowRuns(WORKFLOW);
    const activeBranchNames = new Set(activeWorkerRuns === null ? [] : activeWorkerRuns
      .map(workerRun => /^Self-heal (.+) · \d+$/.exec(workerRun.display_title ?? "")?.[1])
      .filter((branch): branch is string => Boolean(branch)));
    const githubReadable = opencodeRunsReadable && activeWorkerRuns !== null;

    const decisions = decideSlotReleases({
      slots: slots.map(slot => ({
        kind: slot.kind === "opencode" ? "opencode" : "branch",
        scope: slot.scope,
        run_id: slot.run_id,
        issue_number: slot.issue_number,
        claimed_at: slot.claimed_at,
      })),
      // Không đọc được GitHub → không đưa quyết định dựa trên run; chỉ TTL sweep còn hiệu lực.
      opencodeRuns: githubReadable ? opencodeRuns : [],
      activeBranchNames: githubReadable ? activeBranchNames : new Set([...slots.filter(s => s.kind === "branch").map(s => s.scope)]),
      opencodeRunsReadable,
      nowMs: Date.now(),
    });
    let released = 0;
    for (const decision of decisions) {
      const { error: releaseError } = await service.rpc("platform_self_heal_slot_release", {
        p_kind: decision.kind, p_scope: decision.scope, p_reason: decision.reason,
      });
      if (!releaseError) released++;
    }
    const { data: ttlReleased, error: ttlError } = await service.rpc("platform_self_heal_slot_sweep", { p_ttl_minutes: SLOT_TTL_MINUTES });
    if (!ttlError) released += Number(ttlReleased ?? 0);
    return { released };
  } catch {
    return { released: 0, error: "sweep_exception" };
  }
}

async function stopReason(service: ReturnType<typeof createClient<any>>, runId: string) {
  const [{ data: settings, error: settingsError }, { data: currentRun, error: runError }] = await Promise.all([
    service.from("platform_self_heal_settings").select("stop_requested").eq("id", true).maybeSingle(),
    service.from("platform_self_heal_runs").select("status").eq("id", runId).maybeSingle(),
  ]);
  if (settingsError || runError || !settings || !currentRun) return "Không xác minh được trạng thái dừng; từ chối dispatch an toàn.";
  if (settings?.stop_requested || currentRun.status === "cancelled") return "Dừng khẩn cấp đã được yêu cầu.";
  if (!["queued", "dispatching", "running"].includes(currentRun.status)) return "Yêu cầu không còn ở trạng thái hoạt động.";
  return null;
}

// ---- Quét tự tiếp tục (antivirus model) ----------------------------------------------
// Mỗi lần gọi chỉ chạy MỘT bước quét trong ngân sách SCAN_DEADLINE_MS. Chưa đủ coverage
// mà còn checkpoint hợp lệ → trả `resumable: true` để client/cron tự gọi bước tiếp theo
// trên CÙNG run đến khi đủ coverage. Lease CAS trên details chống hai tiến trình cùng
// quét một run; Pause/Cancel của admin được đọc lại trạng thái mới trước khi chốt.
type ScanStepResult = { status: number; payload: Record<string, unknown> };

function readScanLease(details: Record<string, unknown> | null | undefined): { token: string; expiresAtMs: number } | null {
  const token = typeof details?.scan_lease_token === "string" ? details.scan_lease_token : "";
  if (!token) return null;
  const parsed = Date.parse(String(details?.scan_lease_expires_at ?? ""));
  return { token, expiresAtMs: Number.isFinite(parsed) ? parsed : 0 };
}

// Nhận lease quét cho run bằng CAS trên token cũ (compare-and-swap qua filter lồng jsonb):
// hai tiến trình cùng gọi một lúc chỉ MỘT tiến trình thắng; kẻ thua nhận `busy` + thời gian chờ.
async function claimScanLease(
  service: ReturnType<typeof createClient<any>>,
  runId: string,
  freshDetails: Record<string, unknown>,
): Promise<{ token: string } | { busy: true; retryAfterMs: number } | { error: string }> {
  const now = Date.now();
  const existing = readScanLease(freshDetails);
  if (existing && existing.expiresAtMs > now) {
    return { busy: true, retryAfterMs: Math.max(1000, existing.expiresAtMs - now) };
  }
  const token = crypto.randomUUID();
  const updatedDetails: Record<string, unknown> = {
    ...freshDetails,
    scan_lease_token: token,
    scan_lease_expires_at: new Date(now + SCAN_LEASE_MS).toISOString(),
  };
  if (typeof updatedDetails.scan_started_at !== "string") {
    updatedDetails.scan_started_at = new Date(now).toISOString();
  }
  let query = service.from("platform_self_heal_runs")
    .update({ status: "running", details: updatedDetails })
    .eq("id", runId).in("status", ["queued", "running"]);
  query = existing?.token
    ? query.eq("details->>scan_lease_token", existing.token)
    : query.is("details->>scan_lease_token", null);
  const { data, error } = await query.select("id");
  if (error) return { error: "Không xác minh được lease quét; từ chối fail-closed." };
  if (!data?.length) return { busy: true, retryAfterMs: 5000 };
  return { token };
}

async function releaseScanLease(
  service: ReturnType<typeof createClient<any>>,
  runId: string,
  token: string,
) {
  try {
    const { data } = await service.from("platform_self_heal_runs").select("details").eq("id", runId).maybeSingle();
    const details = ((data?.details ?? {}) as Record<string, unknown>);
    if (details.scan_lease_token !== token) return;
    await service.from("platform_self_heal_runs")
      .update({ details: { ...details, scan_lease_token: null, scan_lease_expires_at: null } })
      .eq("id", runId).eq("details->>scan_lease_token", token);
  } catch { /* best-effort: lease tự hết hạn sau SCAN_LEASE_MS */ }
}

async function executeScanStep(
  service: ReturnType<typeof createClient<any>>,
  runId: string,
  depth: ScanDepth,
  opts: { forceFresh?: boolean } = {},
): Promise<ScanStepResult> {
  const { data: runRow, error: runError } = await service
    .from("platform_self_heal_runs").select("id,status,details").eq("id", runId).maybeSingle();
  if (runError || !runRow) return { status: 404, payload: { error: "Không tìm thấy yêu cầu quét." } };
  const details = ((runRow.details ?? {}) as Record<string, unknown>);
  const beforeStop = await stopReason(service, runId);
  if (beforeStop) return { status: 409, payload: { error: beforeStop } };
  if (["success", "failure", "cancelled"].includes(String(runRow.status))) {
    return { status: 409, payload: { error: "Lượt quét đã kết thúc; hãy tạo lượt quét mới (Rescan)." } };
  }
  if (details.scan_paused === true && !opts.forceFresh) {
    return { status: 200, payload: { status: "running", scan_state: "paused", resumable: false, run_id: runId } };
  }
  const claim = await claimScanLease(service, runId, details);
  if ("error" in claim) return { status: 500, payload: { error: claim.error } };
  if ("busy" in claim) {
    const { data: latest } = await service.from("platform_self_heal_runs").select("status").eq("id", runId).maybeSingle();
    if (latest?.status === "cancelled") {
      return { status: 200, payload: { status: "cancelled", scan_state: "cancelled", resumable: false, run_id: runId } };
    }
    return { status: 200, payload: { status: "scan_busy", retry_after_ms: claim.retryAfterMs, run_id: runId } };
  }
  const leaseToken = claim.token;
  const startedAt = Date.now();
  const invocationsUsed = Number(details.scan_invocations ?? 0) || 0;
  const appendHistory = (current: Record<string, unknown>, entry: Record<string, unknown>) => {
    const prev = Array.isArray(current.scan_history) ? current.scan_history as Array<Record<string, unknown>> : [];
    return [...prev, entry].slice(-SCAN_HISTORY_LIMIT);
  };
  try {
    const scan = await runRepositoryScan(depth, {
      runId,
      service,
      forceFresh: opts.forceFresh === true,
      isStopped: async () => Boolean(await stopReason(service, runId)),
      isPaused: async () => {
        const { data, error } = await service.from("platform_self_heal_runs").select("details").eq("id", runId).maybeSingle();
        // Không đọc được trạng thái tạm dừng → coi như đang tạm dừng (fail-closed):
        // lệnh Pause của admin không được bị bỏ qua chỉ vì DB lỗi đọc thoáng qua (§31).
        if (error) return true;
        return ((data?.details ?? {}) as Record<string, unknown>).scan_paused === true;
      },
    });
    const durationMs = Date.now() - startedAt;
    // Đọc lại trạng thái mới nhất: Cancel/Pause của admin trong lúc quét phải thắng kết quả bước.
    const { data: freshRow, error: freshReadError } = await service
      .from("platform_self_heal_runs").select("status,details").eq("id", runId).maybeSingle();
    const freshDetails = ((freshRow?.details ?? {}) as Record<string, unknown>);
    // Không đọc lại được trạng thái mới nhất → không ghi kết quả terminal dựa trên
    // details rỗng (sẽ xóa cờ pause/hủy và bằng chứng); ném vào nhánh lỗi để
    // lượt sau tiếp tục từ checkpoint thay vì chốt oan (§31).
    if (freshReadError) throw new Error("Không đọc lại được trạng thái lượt quét sau khi quét.");
    if (freshRow?.status === "cancelled" || freshDetails.emergency_stop === true) {
      await persistCancelledCheckpoint(service, runId, scan.commit_sha, depth);
      return { status: 200, payload: { status: "cancelled", scan_state: "cancelled", resumable: false, run_id: runId } };
    }
    const coverage = scan.coverage;
    const pausedNow = scan.checkpoint.paused === true || freshDetails.scan_paused === true;
    const permanentBlocker = hasPermanentCoverageBlocker({
      selectionTruncated: Boolean(coverage.selection_truncated),
      treeTruncated: Boolean(coverage.tree_truncated),
      unownedSourceFiles: Number(coverage.unowned_source_files ?? 0),
      oversizedSourceFiles: Number(coverage.oversized_source_files ?? 0),
    });
    const decision = decideScanContinuation({
      complete: scan.complete,
      checkpointStatus: scan.checkpoint.status as ScanCheckpointStatus,
      paused: pausedNow,
      stopped: scan.result === "cancelled",
      permanentBlocker,
      invocationsUsed: invocationsUsed + 1,
    });
    const reasons = [...scan.incomplete_reasons];
    if (pausedNow && !reasons.includes("paused")) reasons.push("paused");
    if (decision.action === "terminal_partial" && invocationsUsed + 1 >= MAX_SCAN_INVOCATIONS && !reasons.includes("attempts_exhausted")) {
      reasons.push("attempts_exhausted");
    }
    const historyEntry = {
      at: new Date().toISOString(), invocation: invocationsUsed + 1,
      outcome: decision.action, processed: scan.checkpoint.processed_total,
      eligible: coverage.source_files_eligible, failed: scan.checkpoint.failed_total,
      duration_ms: durationMs,
    };
    if (decision.action === "continue" || decision.action === "paused") {
      const scanState = decision.action === "paused" ? "paused" : "partial";
      const progress = {
        depth, commit_sha: scan.commit_sha, complete: false,
        coverage, checkpoint: scan.checkpoint, summary: scan.summary,
        incomplete_reasons: reasons, resumable: decision.action === "continue",
        invocations_used: invocationsUsed + 1,
      };
      const { error: progressWriteError } = await service.from("platform_self_heal_runs").update({
        status: "running",
        details: {
          ...freshDetails,
          scan_state: scanState, scan_depth: depth,
          ...(decision.action === "paused" ? { scan_paused: true } : {}),
          scan_invocations: invocationsUsed + 1, scan_consecutive_errors: 0,
          scan_updated_at: new Date().toISOString(),
          scan_checkpoint: scan.checkpoint, scan_progress: progress,
          scan_history: appendHistory(freshDetails, historyEntry),
        },
      }).eq("id", runId);
      // Ghi tiến độ lỗi → ném vào nhánh lỗi (partial/resumable) thay vì báo chạy tiếp giả (§33).
      if (progressWriteError) throw new Error("Không ghi được tiến độ lượt quét.");
      return { status: 200, payload: { status: "running", scan_state: scanState, resumable: decision.action === "continue", run_id: runId, scan: progress } };
    }
    // Terminal (đủ coverage / bị hủy / partial không thể tiếp tục): đối chiếu + acceptance như trước.
    const { data: previousRuns, error: previousRunsError } = await service
      .from("platform_self_heal_runs")
      .select("id,requested_at,details")
      .neq("id", runId)
      .order("requested_at", { ascending: false })
      .limit(100);
    const previousRun = (previousRuns ?? []).find(candidate => {
      const candidateDetails = candidate.details as Record<string, unknown> | null;
      const previousScan = candidateDetails?.scan as {
        depth?: ScanDepth; source_ref?: string; complete?: boolean; findings?: ScanFinding[];
      } | undefined;
      return previousScan?.depth === depth && previousScan.source_ref === scan.source_ref
        && previousScan.complete === true && Array.isArray(previousScan.findings);
    });
    const previousDetails = previousRun?.details as Record<string, unknown> | null;
    const previousScan = previousDetails?.scan as {
      commit_sha?: string; scanned_at?: string; findings?: ScanFinding[];
    } | undefined;
    const comparison = previousRunsError
      ? { status: "unavailable" as const }
      : !scan.complete
      ? { status: "incomplete_current_scan" as const }
      : previousRun && previousScan
      ? {
          status: "compared" as const,
          baseline_scan_id: previousRun.id,
          baseline_commit_sha: previousScan.commit_sha ?? null,
          baseline_scanned_at: previousScan.scanned_at ?? null,
          ...compareScanFindings(previousScan.findings ?? [], scan.findings),
        }
      : { status: "first_complete_scan" as const };
    // Structured, per-gate acceptance record (CLAUDE.md §20.6.7).
    const mainCiBlocking = scan.latest_main_ci.status === "completed" && scan.latest_main_ci.conclusion === "failure";
    const dependencyBlocking = scan.dependency_advisories.status === "available" && (scan.dependency_advisories.critical + scan.dependency_advisories.high) > 0;
    const scanFindingsBlocking = scan.summary.critical + scan.summary.high > 0;
    // Gate chưa xác minh được (CI chưa completed / Dependabot unavailable) là
    // FAIL chứ không phải PASS: "không đọc được" không bao giờ là bằng chứng sạch.
    const mainCiVerified = scan.latest_main_ci.status === "completed"
      && ["success", "failure"].includes(scan.latest_main_ci.conclusion ?? "");
    const dependencyFindingsBlocking = scan.findings.some(f => f.rule.startsWith("dep-") && (f.severity === "critical" || f.severity === "high"));
    const uploadFindingsBlocking = scan.findings.some(f => (f.rule.startsWith("upload-") || f.rule.startsWith("repo-")) && (f.severity === "critical" || f.severity === "high"));
    const acceptanceGates = {
      m07_excluded: "PASS" as const,
      secrets_redacted: "PASS" as const,
      coverage_complete: scan.complete ? ("PASS" as const) : ("FAIL" as const),
      main_ci_healthy: mainCiVerified && !mainCiBlocking ? ("PASS" as const) : ("FAIL" as const),
      dependency_advisories_clean: scan.dependency_advisories.status === "available" && !dependencyBlocking ? ("PASS" as const) : ("FAIL" as const),
      blocking_findings: !scanFindingsBlocking ? ("PASS" as const) : ("FAIL" as const),
      dependency_scan: !dependencyFindingsBlocking ? ("PASS" as const) : ("FAIL" as const),
      upload_scan: !uploadFindingsBlocking ? ("PASS" as const) : ("FAIL" as const),
    };
    const acceptance = {
      scope: "source_scan_read_only" as const,
      gates: acceptanceGates,
      overall: scan.complete && !scan.blocking && Object.values(acceptanceGates).every((gate) => gate === "PASS") ? ("PASS" as const) : ("FAIL" as const),
    };
    const scanResult = {
      ...scan, scan_id: runId, comparison, acceptance,
      incomplete_reasons: reasons, invocations_used: invocationsUsed + 1, resumable: false,
    };
    const afterScanStop = await stopReason(service, runId);
    const cancelledNow = Boolean(afterScanStop) || scan.result === "cancelled";
    const finalStatus = cancelledNow ? "cancelled" : scan.complete ? "success" : "failure";
    const scanState = cancelledNow ? "cancelled" : scan.complete ? scan.result : decision.action === "failed" ? "failed" : "partial";
    const { error: terminalWriteError } = await service.from("platform_self_heal_runs").update({
      status: finalStatus,
      details: {
        ...freshDetails,
        scan: scanResult, acceptance,
        scan_state: scanState, scan_depth: depth,
        scan_invocations: invocationsUsed + 1, scan_consecutive_errors: 0,
        scan_updated_at: new Date().toISOString(), scan_finished_at: new Date().toISOString(),
        scan_checkpoint: scan.checkpoint,
        scan_history: appendHistory(freshDetails, { ...historyEntry, outcome: scanState }),
        ...(afterScanStop ? { cancel_message: afterScanStop } : {}),
      },
    }).eq("id", runId);
    // Ghi kết quả terminal lỗi → ném vào nhánh lỗi; không báo thành công trên DB chưa ghi (§33).
    if (terminalWriteError) throw new Error("Không ghi được kết quả lượt quét.");
    return { status: afterScanStop ? 409 : 200, payload: { status: finalStatus, scan_state: scanState, resumable: false, run_id: runId, scan: scanResult } };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Không thể hoàn tất lượt quét.";
    const catchStopReason = await stopReason(service, runId);
    const { data: freshRow } = await service
      .from("platform_self_heal_runs").select("status,details").eq("id", runId).maybeSingle();
    const freshDetails = ((freshRow?.details ?? {}) as Record<string, unknown>);
    const consecutiveErrors = (Number(freshDetails.scan_consecutive_errors ?? 0) || 0) + 1;
    const history = appendHistory(freshDetails, {
      at: new Date().toISOString(), invocation: invocationsUsed + 1,
      outcome: "error", error: message, duration_ms: Date.now() - startedAt,
    });
    const basePatch = {
      scan_depth: depth, scan_invocations: invocationsUsed + 1,
      scan_consecutive_errors: consecutiveErrors, scan_history: history,
      scan_updated_at: new Date().toISOString(),
    };
    if (catchStopReason || freshRow?.status === "cancelled") {
      const { error: catchWriteError } = await service.from("platform_self_heal_runs").update({
        status: "cancelled",
        details: {
          ...freshDetails, ...basePatch,
          scan_state: "cancelled", scan_paused: false, scan_finished_at: new Date().toISOString(),
          cancel_reason: "emergency_stop", cancel_message: catchStopReason ?? "Đã hủy lượt quét.",
        },
      }).eq("id", runId);
      if (catchWriteError) return { status: 502, payload: { error: `Không ghi được trạng thái hủy lượt quét vào DB; lỗi gốc: ${message}`, resumable: false } };
      return { status: 409, payload: { error: catchStopReason ?? "Đã hủy lượt quét.", status: "cancelled", scan_state: "cancelled", resumable: false } };
    }
    if (consecutiveErrors < MAX_CONSECUTIVE_SCAN_ERRORS && invocationsUsed + 1 < MAX_SCAN_INVOCATIONS) {
      // Lỗi tạm thời: giữ run ở "running" + partial để lượt sau tiếp tục từ checkpoint.
      const { error: catchWriteError } = await service.from("platform_self_heal_runs").update({
        status: "running",
        details: { ...freshDetails, ...basePatch, scan_state: "partial", scan_error: message },
      }).eq("id", runId);
      if (catchWriteError) return { status: 502, payload: { error: `Không ghi được tiến độ lượt quét vào DB; lỗi gốc: ${message}`, resumable: false } };
      return { status: 200, payload: { status: "running", scan_state: "partial", resumable: true, error: message, run_id: runId } };
    }
    const { error: catchWriteError } = await service.from("platform_self_heal_runs").update({
      status: "failure",
      details: {
        ...freshDetails, ...basePatch,
        scan_state: "failure", scan_error: message, scan_finished_at: new Date().toISOString(),
      },
    }).eq("id", runId);
    if (catchWriteError) return { status: 502, payload: { error: `Không ghi được trạng thái thất bại của lượt quét vào DB; lỗi gốc: ${message}`, resumable: false } };
    return { status: 502, payload: { error: message } };
  } finally {
    await releaseScanLease(service, runId, leaseToken);
  }
}

async function scanAndDispatch(service: ReturnType<typeof createClient<any>>, runId: string, run: Record<string, unknown>) {
  const initialStopReason = await stopReason(service, runId);
  if (initialStopReason) {
    await service.from("platform_self_heal_runs").update({
      status: "cancelled",
      details: { ...((run.details ?? {}) as Record<string, unknown>), cancel_reason: "emergency_stop", cancel_message: initialStopReason },
    }).eq("id", runId).in("status", ["queued", "dispatching"]);
    return json(409, { error: initialStopReason });
  }

  // Read configurable safety limits and the repair scope chosen by the Super Admin.
  const { data: cfg } = await service
    .from("platform_self_heal_settings")
    .select("max_repair_rounds,max_run_minutes,max_concurrent_branches,repair_scope")
    .eq("id", true).maybeSingle();
  // Ép giới hạn an toàn ở server (UI chỉ kiểm tra sớm): giá trị DB hỏng/lớn bất
  // thường không được nới vòng sửa, thời gian hay số nhánh đồng thời.
  const clampLimit = (value: unknown, fallback: number, min: number, max: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.trunc(parsed))) : fallback;
  };
  const maxRepairRounds = clampLimit(cfg?.max_repair_rounds ?? 3, 3, 1, 5);
  const maxRunMinutes = clampLimit(cfg?.max_run_minutes ?? 30, 30, 5, 35);
  const maxConcurrentBranches = clampLimit(cfg?.max_concurrent_branches ?? 3, 3, 1, 5);
  const rawRepairScope = String(cfg?.repair_scope ?? "source_ci");
  const repairScope = ["source_ci", "source_only", "ci_only"].includes(rawRepairScope) ? rawRepairScope : "source_only";

  // Scope gate: source_only means diagnostic-only, never dispatch a code-repair worker.
  if (repairScope === "source_only") {
    const { error: scopeOnlyWriteError } = await service.from("platform_self_heal_runs").update({
      status: "success",
      details: {
        ...((run.details ?? {}) as Record<string, unknown>),
        result: "source_only_scope_no_dispatch",
        scanned_at: new Date().toISOString(),
        note: "Phạm vi chỉ quét mã nguồn (source_only); không giao sửa CI.",
      },
    }).eq("id", runId).in("status", ["queued", "dispatching"]);
    if (scopeOnlyWriteError) return json(500, { error: "Không ghi được trạng thái lượt bảo trì vào DB; hãy thử lại." });
    return json(200, { accepted: true, dispatched: 0, message: "Phạm vi hiện tại chỉ cho quét mã nguồn (source_only); không giao sửa CI." });
  }

  const candidates: Array<{ name: string; sha: string; ciRunId: string }> = [];
  for (let page = 1; page <= 5 && candidates.length < maxConcurrentBranches; page++) {
    const branchesResponse = await ghFetch(`https://api.github.com/repos/${REPO}/branches?per_page=100&page=${page}`, { headers: ghHeaders });
    if (!branchesResponse.ok) return json(502, { error: `Không đọc được danh sách nhánh GitHub (HTTP ${branchesResponse.status}).` });
    const branches = await branchesResponse.json() as Array<{ name: string; protected: boolean; commit: { sha: string } }>;
    for (const branch of branches) {
      if (excluded(branch.name) || branch.protected) continue;
      const runsResponse = await ghFetch(
        `https://api.github.com/repos/${REPO}/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(branch.name)}&per_page=1`,
        { headers: ghHeaders },
      );
      // Fail-closed khi không đọc được CI của một nhánh (vd quota/rate-limit của
      // GitHub): trước đây nhánh bị bỏ qua âm thầm rồi toàn lượt báo "không có
      // nhánh nào lỗi" thành công — agent không nhận việc mà không có bằng chứng.
      if (!runsResponse.ok) return json(502, { error: `Không đọc được trạng thái CI của nhánh ${branch.name} (HTTP ${runsResponse.status}); từ chối kết luận không có việc (fail-closed).` });
      const payload = await runsResponse.json() as { workflow_runs?: Array<{ id: number; status: string; conclusion: string | null; head_sha: string }> };
      const latest = payload.workflow_runs?.[0];
      if (latest?.status === "completed" && latest.conclusion === "failure" && latest.head_sha === branch.commit.sha) {
        candidates.push({ name: branch.name, sha: branch.commit.sha, ciRunId: String(latest.id) });
        if (candidates.length >= maxConcurrentBranches) break;
      }
    }
    if (branches.length < 100) break;
  }

  if (!candidates.length) {
    const beforeFinishStopReason = await stopReason(service, runId);
    if (beforeFinishStopReason) {
      await service.from("platform_self_heal_runs").update({
        status: "cancelled",
        details: { ...((run.details ?? {}) as Record<string, unknown>), cancel_reason: "emergency_stop", cancel_message: beforeFinishStopReason },
      }).eq("id", runId).in("status", ["queued", "dispatching"]);
      return json(409, { error: beforeFinishStopReason });
    }
    const { error: noCandidatesWriteError } = await service.from("platform_self_heal_runs").update({
      status: "success",
      details: { ...((run.details ?? {}) as Record<string, unknown>), result: "no_failed_branch_ci", scanned_at: new Date().toISOString() },
    }).eq("id", runId).in("status", ["queued", "dispatching"]);
    if (noCandidatesWriteError) return json(500, { error: "Không ghi được trạng thái lượt bảo trì vào DB; hãy thử lại." });
    return json(200, { accepted: true, dispatched: 0, message: "Không tìm thấy nhánh độc lập nào có CI thất bại ở commit mới nhất." });
  }

  const { data: dispatchClaimed, error: dispatchClaimError } = await service
    .rpc("platform_self_heal_dispatch_claim", { p_run_id: runId });
  if (dispatchClaimError || dispatchClaimed !== true) {
    return json(409, { error: "Không giành được quyền dispatch nguyên tử; yêu cầu đã dừng hoặc không còn ở trạng thái chờ." });
  }

  // Global concurrency cap + per-branch dedupe, from ONE read of active worker runs:
  // - max_concurrent_branches limits ALL active branch-repair workers repo-wide, not
  //   just this request's candidates (two concurrent dispatches could exceed the cap);
  // - branches already owned by an active worker are skipped so a double dispatch does
  //   not queue duplicate repair workers (and duplicate Draft PRs) for the same branch;
  // - fail closed when worker state cannot be read.
  const [activeWorkerRuns, activePrRepairRuns, activePrQueueLocks] = await Promise.all([
    readActiveWorkflowRuns(WORKFLOW),
    readActiveWorkflowRuns("tms-ai-auto-repair.yml"),
    readActivePrQueueLocks(),
  ]);
  if (activeWorkerRuns === null || activePrRepairRuns === null || activePrQueueLocks === null) {
    await service.from("platform_self_heal_runs").update({
      status: "failure",
      details: { ...((run.details ?? {}) as Record<string, unknown>), error: "Không đọc được trạng thái đầy đủ của worker nhánh/PR; từ chối dispatch (fail-closed)." },
    }).eq("id", runId).eq("status", "dispatching");
    return json(502, { error: "Không đọc được trạng thái đầy đủ của worker nhánh/PR; từ chối dispatch (fail-closed)." });
  }
  const activeBranches = new Set(activeWorkerRuns
    .map(workerRun => /^Self-heal (.+) · \d+$/.exec(workerRun.display_title ?? "")?.[1])
    .filter((branch): branch is string => Boolean(branch)));
  // Strict PR sequencing: do not start another branch worker while any branch
  // worker is queued/running. The workflow also shares the global Actions
  // concurrency group with tms-ai-auto-repair.yml.
  if (activeWorkerRuns.length > 0 || activePrRepairRuns.length > 0 || activePrQueueLocks.length > 0) {
    const { error: activeWorkerWriteError } = await service.from("platform_self_heal_runs").update({
      status: "skipped",
      details: {
        ...((run.details ?? {}) as Record<string, unknown>),
        result: "global_repair_worker_already_active",
        active_branch_workers: activeWorkerRuns.length,
        active_pr_repair_workers: activePrRepairRuns.length,
        active_pr_queue_locks: activePrQueueLocks,
        max_concurrent_branches: maxConcurrentBranches,
        note: "Đã có worker nhánh/PR hoặc PR đang giữ khóa chờ CI, review, mergeability; không dispatch worker khác.",
      },
    }).eq("id", runId).eq("status", "dispatching");
    if (activeWorkerWriteError) return json(500, { error: "Không ghi được trạng thái lượt bảo trì vào DB; hãy thử lại." });
    return json(200, { accepted: true, dispatched: 0, message: "Đã có worker Self-Healing khác đang hoạt động; giữ tuần tự." });
  }
  const availableSlots = Math.max(0, maxConcurrentBranches - activeWorkerRuns.length);
  if (availableSlots === 0) {
    const { error: capWriteError } = await service.from("platform_self_heal_runs").update({
      status: "success",
      details: {
        ...((run.details ?? {}) as Record<string, unknown>),
        result: "branch_worker_concurrency_cap",
        active_branch_workers: activeWorkerRuns.length,
        max_concurrent_branches: maxConcurrentBranches,
        note: "Đã đạt giới hạn số nhánh sửa đồng thời; thử lại sau khi worker hiện tại hoàn tất.",
      },
    }).eq("id", runId).eq("status", "dispatching");
    if (capWriteError) return json(500, { error: "Không ghi được trạng thái lượt bảo trì vào DB; hãy thử lại." });
    return json(200, { accepted: true, dispatched: 0, message: `Đã đạt giới hạn ${maxConcurrentBranches} nhánh sửa đồng thời (${activeWorkerRuns.length} worker đang chạy).` });
  }
  const candidatesToDispatch = candidates.filter(candidate => !activeBranches.has(candidate.name)).slice(0, Math.min(1, availableSlots));
  if (!candidatesToDispatch.length) {
    const { error: alreadyRepairedWriteError } = await service.from("platform_self_heal_runs").update({
      status: "success",
      details: {
        ...((run.details ?? {}) as Record<string, unknown>),
        result: "branches_already_being_repaired",
        active_branch_workers: activeWorkerRuns.length,
        note: "Các nhánh lỗi đã có worker tự sửa đang chạy; không dispatch trùng.",
      },
    }).eq("id", runId).eq("status", "dispatching");
    if (alreadyRepairedWriteError) return json(500, { error: "Không ghi được trạng thái lượt bảo trì vào DB; hãy thử lại." });
    return json(200, { accepted: true, dispatched: 0, message: "Các nhánh lỗi đã có worker tự sửa đang chạy; không dispatch trùng." });
  }

  const dispatched: Array<{ branch: string; ci_run_id: string }> = [];
  const claimedBranches: string[] = [];
  const releaseBranchSlot = async (branch: string, reason: string) => {
    await service.rpc("platform_self_heal_slot_release", { p_kind: "branch", p_scope: branch, p_reason: reason });
  };
  const abortClaimedBranches = async (reason: string) => {
    for (const branch of claimedBranches) await releaseBranchSlot(branch, reason);
  };
  for (const candidate of candidatesToDispatch) {
    // Re-read the durable emergency-stop flag and run state immediately before EVERY dispatch.
    // The stop RPC marks queued requests cancelled before it attempts to cancel existing workers.
    const dispatchStopReason = await stopReason(service, runId);
    if (dispatchStopReason) {
      await service.from("platform_self_heal_runs").update({
        status: "cancelled",
        details: {
          ...((run.details ?? {}) as Record<string, unknown>),
          cancel_reason: "emergency_stop",
          cancel_message: dispatchStopReason,
          dispatched,
        },
      }).eq("id", runId).in("status", ["queued", "dispatching"]);
      await abortClaimedBranches("emergency_stop_before_dispatch");
      return json(409, { error: dispatchStopReason, dispatched });
    }
    // Đặt chỗ nguyên tử cho nhánh TRƯỚC khi dispatch: hai run row dispatch đồng thời
    // không thể vượt max_concurrent_branches (khóa hàng settings FOR UPDATE), và unique
    // index (kind, scope) chặn hai agent cùng sửa một nhánh.
    const { data: branchClaim, error: branchClaimError } = await service.rpc("platform_self_heal_slot_claim", {
      p_kind: "branch", p_scope: candidate.name, p_max: maxConcurrentBranches, p_run_id: runId, p_ttl_minutes: SLOT_TTL_MINUTES,
    });
    const claimOutcome = branchClaimError ? "unavailable" : String(branchClaim);
    if (claimOutcome === "stopped") {
      await service.from("platform_self_heal_runs").update({
        status: "cancelled",
        details: {
          ...((run.details ?? {}) as Record<string, unknown>),
          cancel_reason: "emergency_stop",
          cancel_message: "Emergency Stop đang bật; không dispatch worker mới.",
          dispatched,
        },
      }).eq("id", runId).in("status", ["queued", "dispatching"]);
      await abortClaimedBranches("emergency_stop_before_dispatch");
      return json(409, { error: "Emergency Stop đang bật; không dispatch worker mới.", dispatched });
    }
    if (claimOutcome === "at_capacity") {
      await abortClaimedBranches("dispatch_aborted_capacity");
      const { error: slotCapWriteError } = await service.from("platform_self_heal_runs").update({
        status: "success",
        details: {
          ...((run.details ?? {}) as Record<string, unknown>),
          result: "branch_worker_concurrency_cap",
          dispatched,
          note: "Slot nhánh đã hết (nguyên tử ở tầng DB); các nhánh còn lại không được dispatch.",
        },
      }).eq("id", runId).eq("status", "dispatching");
      if (slotCapWriteError) return json(500, { error: "Worker đã được giao một phần nhưng không ghi được trạng thái lượt bảo trì; kiểm tra run trước khi thử lại để tránh dispatch trùng.", dispatched });
      return json(200, { accepted: true, dispatched: dispatched.length, branches: dispatched, message: `Đã đạt giới hạn ${maxConcurrentBranches} nhánh sửa đồng thời.` });
    }
    if (claimOutcome === "duplicate") {
      continue; // nhánh đã có agent khác giữ slot — bỏ qua, không dispatch trùng.
    }
    if (claimOutcome !== "claimed") {
      await abortClaimedBranches("slot_claim_unavailable");
      await service.from("platform_self_heal_runs").update({
        status: "failure",
        details: { ...((run.details ?? {}) as Record<string, unknown>), error: "Không đặt chỗ được slot nhánh (fail-closed); không dispatch.", dispatched },
      }).eq("id", runId).in("status", ["dispatching", "running"]);
      return json(502, { error: "Không đặt chỗ được slot nhánh (fail-closed); không dispatch.", dispatched });
    }
    claimedBranches.push(candidate.name);
    const response = await ghFetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: "POST",
      headers: { ...ghHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        ref: "main",
        inputs: {
          run_id: runId,
          supabase_project_ref: SUPABASE_PROJECT_REF,
          source_branch: candidate.name,
          source_sha: candidate.sha,
          ci_run_id: candidate.ciRunId,
          max_rounds: String(maxRepairRounds),
          max_minutes: String(maxRunMinutes),
          scope: repairScope,
        },
      }),
    });
    if (response.status !== 204) {
      const detail = (await response.text()).slice(0, 300);
      await releaseBranchSlot(candidate.name, `dispatch_http_${response.status}`);
      claimedBranches.splice(claimedBranches.indexOf(candidate.name), 1);
      await abortClaimedBranches("dispatch_failed_rollback");
      await service.from("platform_self_heal_runs").update({
        status: "failure",
        details: { error: `GitHub dispatch HTTP ${response.status}`, detail, dispatched },
      }).eq("id", runId).in("status", ["dispatching", "running"]);
      return json(502, { error: "GitHub không nhận được lệnh bảo trì.", detail, dispatched });
    }
    dispatched.push({ branch: candidate.name, ci_run_id: candidate.ciRunId });
    claimedBranches.splice(claimedBranches.indexOf(candidate.name), 1);
  }
  const finalStopReason = await stopReason(service, runId);
  if (finalStopReason) {
    await service.from("platform_self_heal_runs").update({
      status: "cancelled",
      details: { ...((run.details ?? {}) as Record<string, unknown>), cancel_reason: "emergency_stop", cancel_message: finalStopReason, branches: dispatched },
    }).eq("id", runId).in("status", ["queued", "dispatching"]);
    return json(409, { error: finalStopReason, dispatched });
  }
  // A duplicate slot claim can skip every candidate after the run has entered
  // dispatching. Never mark such a run "running": no worker was accepted by GitHub.
  if (dispatched.length === 0) {
    const { error: noWorkerWriteError } = await service.from("platform_self_heal_runs").update({
      status: "skipped",
      details: {
        ...((run.details ?? {}) as Record<string, unknown>),
        branches: [],
        result: "no_worker_dispatched",
        dispatch_outcome: "all_candidate_slots_already_claimed",
        scanned_at: new Date().toISOString(),
        note: "Không dispatch worker nào; các slot nhánh đều đã được worker khác giữ. Không có worker mới đang chạy.",
      },
    }).eq("id", runId).eq("status", "dispatching");
    if (noWorkerWriteError) return json(500, { error: "Không ghi được trạng thái không có worker được dispatch; cần đối soát run trước khi thử lại.", dispatched: 0 });
    return json(200, { accepted: false, dispatched: 0, message: "Không dispatch worker mới; các slot nhánh đã được giữ bởi worker khác." });
  }

  const { error: finalDispatchWriteError } = await service.from("platform_self_heal_runs").update({
    status: "running",
    details: { ...((run.details ?? {}) as Record<string, unknown>), branches: dispatched, dispatched_at: new Date().toISOString(), note: "Worker tạo Draft PR; không tự merge." },
  }).eq("id", runId).in("status", ["dispatching", "running"]);
  if (finalDispatchWriteError) return json(500, { error: "Worker đã được giao nhưng không ghi được trạng thái đang chạy vào DB; kiểm tra run trước khi thử lại để tránh dispatch trùng.", dispatched });
  return json(202, { accepted: true, dispatched: dispatched.length, branches: dispatched });
}

const OPENCODE_WORKFLOW_FILE = "opencode-issue-agent.yml";
const OPENCODE_OWNER_LOGIN = "tgtpapp";

// Đọc các run đang hoạt động (pre-queue → in_progress) của một workflow; null nếu không đọc được (fail-closed).
async function readActiveWorkflowRuns(workflowFile: string): Promise<Array<{ id: number; status: string; display_title?: string }> | null> {
  const runs: Array<{ id: number; status: string; display_title?: string }> = [];
  // "requested"/"waiting" are pre-queue states GitHub reports while a run holds a
  // concurrency slot or awaits approval — counting only queued/in_progress would
  // under-count active runs and let the cap be exceeded.
  for (const status of ["requested", "waiting", "queued", "in_progress"]) {
    const response = await ghFetch(`https://api.github.com/repos/${REPO}/actions/workflows/${workflowFile}/runs?status=${status}&per_page=100`, { headers: ghHeaders });
    if (!response.ok) return null;
    const payload = await response.json() as { workflow_runs?: Array<{ id: number; status: string; display_title?: string }> };
    runs.push(...(payload.workflow_runs ?? []));
  }
  return runs;
}

// The PR queue lock outlives its worker run: it remains held through CI,
// review and mergeability. Branch dispatch must honor the durable PR label,
// not merely the transient Actions run state.
async function readActivePrQueueLocks(): Promise<number[] | null> {
  const response = await ghFetch(
    `https://api.github.com/repos/${REPO}/issues?state=open&labels=self-healing-active&per_page=100`,
    { headers: ghHeaders },
  );
  if (!response.ok) return null;
  const payload = await response.json() as Array<{ number: number; pull_request?: unknown }>;
  return payload
    .filter((item) => Boolean(item.pull_request) && Number.isInteger(item.number))
    .map((item) => item.number);
}

async function countActiveOpenCodeRuns(): Promise<number | null> {
  const runs = await readActiveWorkflowRuns(OPENCODE_WORKFLOW_FILE);
  return runs === null ? null : runs.length;
}

function openCodeDeps(service: ReturnType<typeof createClient<any>>): OpenCodeDeps {
  return {
    async getSettings() {
      const { data, error } = await service
        .from("platform_self_heal_settings").select("stop_requested,max_concurrent_opencode_runs").eq("id", true).maybeSingle();
      if (error || !data) return null;
      return { stop_requested: Boolean(data.stop_requested), max_concurrent_opencode_runs: Number(data.max_concurrent_opencode_runs ?? 1) };
    },
    async verifyIdentity() {
      const identityResponse = await ghFetch("https://api.github.com/user", { headers: ghHeaders });
      if (!identityResponse.ok) return { ok: false as const, status: 502, error: "Không xác minh được danh tính GitHub của token giao việc." };
      const identity = await identityResponse.json() as { login?: string };
      if (identity.login !== OPENCODE_OWNER_LOGIN) return { ok: false as const, status: 403, error: "Token GitHub không thuộc owner tgtpapp; từ chối giao việc." };
      return { ok: true as const };
    },
    async countActiveRuns() { return await countActiveOpenCodeRuns(); },
    async claimSlot(scope, maxConcurrent) {
      const { data, error } = await service.rpc("platform_self_heal_slot_claim", {
        p_kind: "opencode", p_scope: scope, p_max: maxConcurrent, p_ttl_minutes: SLOT_TTL_MINUTES,
      });
      if (error) return "unavailable";
      const outcome = String(data) as SlotClaimOutcome;
      return ["claimed", "duplicate", "at_capacity", "stopped"].includes(outcome) ? outcome : "unavailable";
    },
    async attachSlotDispatchInfo(scope, issueNumber) {
      await service.from("platform_self_heal_slots")
        .update({ issue_number: issueNumber })
        .eq("kind", "opencode").eq("scope", scope).is("released_at", null);
    },
    async releaseSlot(scope, reason) {
      await service.rpc("platform_self_heal_slot_release", { p_kind: "opencode", p_scope: scope, p_reason: reason });
    },
    async createIssue(draft) {
      const issueResponse = await ghFetch(`https://api.github.com/repos/${REPO}/issues`, {
        method: "POST",
        headers: { ...ghHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ title: draft.title, body: draft.body }),
      });
      if (!issueResponse.ok) {
        const detail = await issueResponse.text();
        return { ok: false as const, status: issueResponse.status, detail };
      }
      const issue = await issueResponse.json() as { number?: number; html_url?: string; user?: { login?: string } };
      if (!isValidIssueNumber(issue.number) || issue.user?.login !== OPENCODE_OWNER_LOGIN) {
        return { ok: false as const, status: 502, detail: "Task Issue không được xác nhận là do owner tgtpapp tạo; đã từ chối dispatch.", ownerMismatch: true };
      }
      return { ok: true as const, number: issue.number, url: issue.html_url };
    },
    async dispatchWorkflow(issueNumber) {
      const dispatchResponse = await ghFetch(`https://api.github.com/repos/${REPO}/actions/workflows/${OPENCODE_WORKFLOW_FILE}/dispatches`, {
        method: "POST",
        headers: { ...ghHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ ref: "main", inputs: { issue_number: String(issueNumber), task_scope: "SA05" } }),
      });
      if (dispatchResponse.status !== 204) {
        const detail = await dispatchResponse.text();
        return { ok: false as const, status: dispatchResponse.status, detail };
      }
      return { ok: true as const };
    },
    async closeIssue(issueNumber) {
      await ghFetch(`https://api.github.com/repos/${REPO}/issues/${issueNumber}`, {
        method: "PATCH",
        headers: { ...ghHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ state: "closed", state_reason: "not_planned" }),
      }).catch(() => undefined);
    },
    async findRunForIssue(issueNumber) {
      const lookup = await findLatestOpenCodeRun<WorkflowRunLite>(async (page) => {
        const response = await ghFetch(`https://api.github.com/repos/${REPO}/actions/workflows/${OPENCODE_WORKFLOW_FILE}/runs?event=workflow_dispatch&per_page=${OPENCODE_STATUS_PAGE_SIZE}&page=${page}`, { headers: ghHeaders });
        if (!response.ok) return { ok: false as const };
        const payload = await response.json() as { workflow_runs?: WorkflowRunLite[] };
        return { ok: true as const, runs: payload.workflow_runs ?? [] };
      }, issueNumber);
      return lookup.ok ? lookup.run : undefined;
    },
    async cancelRun(runId) {
      await ghFetch(`https://api.github.com/repos/${REPO}/actions/runs/${runId}/cancel`, { method: "POST", headers: ghHeaders }).catch(() => undefined);
    },
  };
}

async function dispatchOpenCodeTask(body: { module?: unknown; prompt?: unknown } | null, service: ReturnType<typeof createClient<any>>) {
  // Luồng giao việc đã tách thành dispatch-core để kiểm thử hồi quy đầy đủ:
  // slot claim nguyên tử trước Issue/dispatch, chặn nhiệm vụ trùng, không để Issue
  // mồ côi, Emergency Stop chen giữa chừng luôn thắng ở mọi điểm kiểm tra.
  return await dispatchOpenCodeTaskCore(body, openCodeDeps(service)).then((core) => json(core.status, core.body));
}

async function readOpenCodeTaskStatus(body: { issue_number?: unknown } | null) {
  const issueNumber = typeof body?.issue_number === "number" ? body.issue_number : Number(body?.issue_number);
  if (!isValidIssueNumber(issueNumber)) return json(400, { error: "Issue number không hợp lệ." });
  let lookupFailedStatus: number | null = null;
  const lookup = await findLatestOpenCodeRun<WorkflowRunLite>(async (page) => {
    const response = await ghFetch(`https://api.github.com/repos/${REPO}/actions/workflows/${OPENCODE_WORKFLOW_FILE}/runs?event=workflow_dispatch&per_page=${OPENCODE_STATUS_PAGE_SIZE}&page=${page}`, { headers: ghHeaders });
    if (!response.ok) { lookupFailedStatus = response.status; return { ok: false }; }
    const payload = await response.json() as { workflow_runs?: WorkflowRunLite[] };
    return { ok: true, runs: payload.workflow_runs ?? [] };
  }, issueNumber);
  if (!lookup.ok) return json(502, { error: `Không đọc được trạng thái OpenCode (HTTP ${lookupFailedStatus ?? "lỗi mạng"}).` });
  const latest = lookup.run;
  // Không thấy run trong ngân sách tra cứu (3 trang × 100) không chứng minh run
  // đang chờ: báo "unknown" trung thực thay vì nhãn đoán "queued" (§31). UI vẫn
  // poll khi unknown nên run mới dispatch vẫn được phát hiện ở lượt kế tiếp.
  if (!latest) return json(200, { found: false, status: "unknown", issue_number: issueNumber });
  return json(200, {
    found: true,
    status: mapOpenCodeRunStatus(latest),
    issue_number: issueNumber,
    workflow_run_id: latest.id,
    workflow_url: latest.html_url,
    conclusion: latest.conclusion ?? null,
  });
}


// Giao việc OpenCode theo module M01–M10/SYSTEM từ SA05 (Issue #571, port thích ứng từ PR #574).
// Cùng kỷ luật với dispatch-core: slot claim nguyên tử trước Issue, Emergency Stop
// recheck trước/sau dispatch, mọi nhánh lỗi sau khi tạo Issue đều đóng Issue + giải
// phóng slot. Issue mang marker SA05 dispatch + TMS_TASK_SCOPE=<module>; workflow
// (shared-ci #634) enforce ownership đúng scope đó. Không báo đã giao khi chưa giao được.
async function dispatchModuleTask(
  service: ReturnType<typeof createClient<any>>,
  requesterId: string,
  body: { task_id?: unknown; module_code?: unknown; prompt?: unknown; depth?: unknown; branch_strategy?: unknown },
) {
  const validation = validateModuleTaskInput(body);
  if (!validation.ok) return json(400, { error: validation.error, code: "VALIDATION_FAILED" });
  const task = validation.value;

  const { data: settingsRow, error: settingsError } = await service
    .from("platform_self_heal_settings").select("stop_requested,max_concurrent_opencode_runs").eq("id", true).maybeSingle();
  if (settingsError || !settingsRow) {
    return json(503, { error: "Không xác minh được trạng thái dừng khẩn cấp; từ chối giao việc fail-closed.", code: "BLOCKED" });
  }
  if (settingsRow.stop_requested) {
    return json(409, { error: "Đang bật dừng khẩn cấp; không giao được việc cho OpenCode.", code: "BLOCKED" });
  }
  const rawMaxConcurrent = Number(settingsRow.max_concurrent_opencode_runs ?? 1);
  const maxConcurrent = Number.isFinite(rawMaxConcurrent) ? Math.min(3, Math.max(1, Math.trunc(rawMaxConcurrent))) : 1;

  const { data: existingRuns, error: existingError } = await service
    .from("platform_self_heal_runs")
    .select("id,status,details")
    .contains("details", { kind: MODULE_TASK_KIND, opencode_task_id: task.taskId })
    .order("requested_at", { ascending: false })
    .limit(1);
  if (existingError) return json(500, { error: "Không kiểm tra được task trùng; từ chối giao việc.", code: "BLOCKED" });
  const existing = (existingRuns ?? [])[0] as { id: string; status: string; details?: Record<string, unknown> } | undefined;
  const decision = decideModuleTaskDedup(existing?.details ?? null);
  if (decision === "reuse" && existing) {
    const details = (existing.details ?? {}) as Record<string, unknown>;
    return json(200, {
      deduplicated: true,
      task_id: task.taskId,
      run_id: existing.id,
      issue_number: typeof details.issue_number === "number" ? details.issue_number : null,
      issue_url: typeof details.issue_url === "string" ? details.issue_url : null,
      status: mapModuleTaskStatus(existing.status, details),
    });
  }
  if (decision === "in_progress" && existing) {
    return json(409, {
      error: "Task này đang được gửi; vui lòng chờ kết quả thay vì gửi lại để tránh giao việc trùng.",
      code: "DUPLICATE",
      run_id: existing.id,
      task_id: task.taskId,
    });
  }

  const baseDetails: Record<string, unknown> = {
    kind: MODULE_TASK_KIND,
    opencode_task_id: task.taskId,
    module_code: task.moduleCode,
    module_name: task.moduleName,
    depth: task.depth,
    branch_strategy: task.branchStrategy,
    prompt: task.prompt,
    requested_by: requesterId,
    module_task_status: "queued",
  };
  // Record the task before touching GitHub so retries/double-clicks dedupe
  // and failed attempts stay visible in SA05 history.
  const { data: createdRun, error: insertError } = await service
    .from("platform_self_heal_runs")
    .insert({ requested_by: requesterId, mode: "manual", status: "queued", details: baseDetails })
    .select("id")
    .single();
  if (insertError || !createdRun) {
    return json(500, { error: "Không tạo được bản ghi task; chưa giao việc cho OpenCode.", code: "BLOCKED" });
  }
  const runId = createdRun.id as string;

  const markTerminal = async (moduleTaskStatus: "failed" | "blocked", message: string, extra: Record<string, unknown> = {}, runStatus: string = "failure") => {
    await service.from("platform_self_heal_runs").update({
      status: runStatus,
      details: { ...baseDetails, ...extra, module_task_status: moduleTaskStatus, error: message },
    }).eq("id", runId);
  };

  // Scope mà workflow chưa enforce ownership → fail-closed, không giao việc (guard cho
  // các scope tương lai; allowlist hiện tại đều đã được shared-ci #634 enforce).
  if (!isWorkflowScopeEnforced(task.moduleCode)) {
    const message = `Workflow OpenCode chưa enforce ownership cho scope ${task.moduleCode}; task bị chặn fail-closed và CHƯA được giao việc.`;
    await markTerminal("blocked", message);
    return json(409, { error: message, code: "BLOCKED_SCOPE_UNSUPPORTED", run_id: runId, task_id: task.taskId, status: "blocked" });
  }

  // Token GitHub phải thuộc owner như đường dispatch SA05 hiện có.
  const identityResponse = await ghFetch("https://api.github.com/user", { headers: ghHeaders }).catch(() => null);
  const tokenLogin = identityResponse?.ok
    ? ((await identityResponse.json().catch(() => null)) as { login?: string } | null)?.login
    : undefined;
  if (tokenLogin !== OPENCODE_OWNER_LOGIN) {
    const message = "Token GitHub phía máy chủ không phải tài khoản chủ sở hữu nên workflow OpenCode theo issue sẽ không kích hoạt; task bị chặn và chưa được giao.";
    await markTerminal("blocked", message);
    return json(409, { error: message, code: "BLOCKED", run_id: runId, task_id: task.taskId, status: "blocked" });
  }

  const activeRuns = await countActiveOpenCodeRuns();
  if (activeRuns === null) {
    const message = "Không đọc được trạng thái workflow OpenCode; từ chối giao việc (fail-closed).";
    await markTerminal("failed", message);
    return json(502, { error: message, code: "GITHUB_STATUS_FAILED", run_id: runId, task_id: task.taskId, status: "failed" });
  }

  // Claim slot nguyên tử TRƯỚC khi tạo Issue (cùng cơ chế với dispatch SA05 ở dispatch-core).
  const slotScope = await normalizeOpenCodeTaskScope(task.moduleCode, task.prompt);
  const releaseSlot = async (reason: string) => {
    await service.rpc("platform_self_heal_slot_release", { p_kind: "opencode", p_scope: slotScope, p_reason: reason });
  };
  const { data: claimData, error: claimError } = await service.rpc("platform_self_heal_slot_claim", {
    p_kind: "opencode", p_scope: slotScope, p_max: maxConcurrent, p_ttl_minutes: SLOT_TTL_MINUTES,
  });
  const claim = String(claimData ?? "") as SlotClaimOutcome;
  if (claimError || !["claimed", "duplicate", "at_capacity", "stopped"].includes(claim)) {
    const message = "Không đặt chỗ được slot nhiệm vụ (fail-closed); thử lại sau.";
    await markTerminal("failed", message);
    return json(503, { error: message, code: "SLOT_UNAVAILABLE", run_id: runId, task_id: task.taskId, status: "failed" });
  }
  if (claim !== "claimed") {
    const message = claim === "stopped"
      ? "Emergency Stop đang bật; không giao việc OpenCode mới."
      : claim === "duplicate"
        ? "Nhiệm vụ trùng: đã có một nhiệm vụ OpenCode cùng nội dung đang chạy; không tạo nhiệm vụ trùng."
        : `Đã đạt giới hạn ${maxConcurrent} nhiệm vụ OpenCode đồng thời; chờ hoàn tất trước khi giao việc mới.`;
    await markTerminal("blocked", message);
    return json(409, { error: message, code: "SLOT_" + claim.toUpperCase(), run_id: runId, task_id: task.taskId, status: "blocked" });
  }

  const closeIssue = async (issueNumber: number) => {
    await ghFetch(`https://api.github.com/repos/${REPO}/issues/${issueNumber}`, {
      method: "PATCH",
      headers: { ...ghHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ state: "closed", state_reason: "not_planned" }),
    }).catch(() => undefined);
  };

  const issue = buildModuleTaskIssue(task, requesterId, new Date().toISOString());
  const issueResponse = await ghFetch(`https://api.github.com/repos/${REPO}/issues`, {
    method: "POST",
    headers: { ...ghHeaders, "Content-Type": "application/json" },
    body: JSON.stringify(issue),
  }).catch(() => null);
  if (!issueResponse?.ok) {
    await releaseSlot("issue_create_failed");
    const detail = issueResponse ? (await issueResponse.text().catch(() => "")).slice(0, 300) : "network_error";
    const message = `GitHub không tạo được issue giao việc${issueResponse ? ` (HTTP ${issueResponse.status})` : ""}.`;
    await markTerminal("failed", message);
    return json(502, { error: message, detail, code: "GITHUB_CREATE_FAILED", run_id: runId, task_id: task.taskId, status: "failed" });
  }
  const issuePayload = await issueResponse.json().catch(() => null) as { number?: number; html_url?: string; user?: { login?: string } } | null;
  if (!isValidIssueNumber(issuePayload?.number) || issuePayload?.user?.login !== OPENCODE_OWNER_LOGIN) {
    if (isValidIssueNumber(issuePayload?.number)) await closeIssue(issuePayload.number);
    await releaseSlot("issue_invalid");
    const message = "Task Issue không được xác nhận là do owner tgtpapp tạo; đã từ chối dispatch.";
    await markTerminal("failed", message);
    return json(502, { error: message, code: "GITHUB_CREATE_FAILED", run_id: runId, task_id: task.taskId, status: "failed" });
  }
  const issueNumber = issuePayload.number;
  const issueExtra = { issue_number: issueNumber, issue_url: issuePayload.html_url ?? null };

  // Re-check Emergency Stop NGAY TRƯỚC workflow_dispatch (fail-closed khi không xác minh được).
  const { data: preSettings, error: preSettingsError } = await service
    .from("platform_self_heal_settings").select("stop_requested").eq("id", true).maybeSingle();
  if (preSettingsError || !preSettings || preSettings.stop_requested) {
    await closeIssue(issueNumber);
    await releaseSlot("stopped_before_dispatch");
    const message = preSettingsError || !preSettings
      ? "Không xác minh được trạng thái dừng khẩn cấp trước khi giao việc; đã đóng Issue và giải phóng slot."
      : "Dừng khẩn cấp đã bật trước khi giao việc; đã đóng Issue và giải phóng slot.";
    await markTerminal("blocked", message, issueExtra);
    return json(409, { error: message, code: "BLOCKED", run_id: runId, task_id: task.taskId, status: "blocked", issue_number: issueNumber });
  }

  const dispatchResponse = await ghFetch(`https://api.github.com/repos/${REPO}/actions/workflows/${OPENCODE_WORKFLOW_FILE}/dispatches`, {
    method: "POST",
    headers: { ...ghHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ ref: "main", inputs: { issue_number: String(issueNumber), task_scope: task.moduleCode } }),
  }).catch(() => null);
  if (dispatchResponse?.status !== 204) {
    await closeIssue(issueNumber);
    await releaseSlot("dispatch_failed");
    const detail = dispatchResponse ? (await dispatchResponse.text().catch(() => "")).slice(0, 300) : "network_error";
    const message = `Chưa kích hoạt được workflow OpenCode${dispatchResponse ? ` (HTTP ${dispatchResponse.status})` : ""}; Issue #${issueNumber} đã được đóng.`;
    await markTerminal("failed", message, issueExtra);
    return json(502, { error: message, detail, code: "GITHUB_DISPATCH_FAILED", run_id: runId, task_id: task.taskId, status: "failed", issue_number: issueNumber });
  }
  await service.from("platform_self_heal_slots")
    .update({ issue_number: issueNumber })
    .eq("kind", "opencode").eq("scope", slotScope).is("released_at", null);

  // Stop chen NGAY SAU dispatch: hủy run vừa kích hoạt thay vì để chạy lậu.
  // Fail-closed cả khi không đọc được settings (lỗi đọc trước đây bị bỏ qua và
  // task vẫn được xác nhận "queued" dù không xác minh được trạng thái dừng).
  const { data: postSettings, error: postSettingsError } = await service
    .from("platform_self_heal_settings").select("stop_requested").eq("id", true).maybeSingle();
  if (postSettingsError || !postSettings || postSettings.stop_requested) {
    const deps = openCodeDeps(service);
    const triggeredRun = await deps.findRunForIssue(issueNumber).catch(() => undefined);
    if (triggeredRun) await deps.cancelRun(triggeredRun.id).catch(() => undefined);
    await closeIssue(issueNumber);
    await releaseSlot("stopped_after_dispatch");
    const message = postSettingsError || !postSettings
      ? "Không xác minh được trạng thái dừng khẩn cấp ngay sau khi dispatch (fail-closed); đã cố hủy run, đóng Issue và giải phóng slot."
      : "Dừng khẩn cấp đã bật ngay sau khi dispatch; đã hủy run, đóng Issue và giải phóng slot.";
    await markTerminal("blocked", message, issueExtra, "cancelled");
    return json(409, { error: message, code: "BLOCKED", run_id: runId, task_id: task.taskId, status: "blocked", issue_number: issueNumber });
  }

  const { error: updateError } = await service.from("platform_self_heal_runs").update({
    details: { ...baseDetails, ...issueExtra, module_task_status: "queued" },
  }).eq("id", runId);
  if (updateError) {
    return json(502, {
      error: "Issue giao việc đã được tạo và workflow đã nhận nhưng chưa ghi được liên kết vào SA05; hãy dùng liên kết trong phản hồi này để theo dõi.",
      code: "RECORDED_PARTIAL",
      run_id: runId,
      task_id: task.taskId,
      issue_number: issueNumber,
      issue_url: issuePayload.html_url ?? null,
    });
  }
  return json(202, {
    accepted: true,
    task_id: task.taskId,
    run_id: runId,
    issue_number: issueNumber,
    issue_url: issuePayload.html_url ?? null,
    status: "queued",
  });
}

// Evidence-based refresh for module tasks: Draft PR branch
// opencode/task-<issue> and the issue-agent workflow run are read from
// GitHub; nothing is inferred as running/done without that evidence.
async function refreshModuleTaskStatus(
  service: ReturnType<typeof createClient<any>>,
  body: { run_id?: unknown; task_id?: unknown },
) {
  const runId = typeof body?.run_id === "string" ? body.run_id : "";
  let run: { id: string; status: string; details?: Record<string, unknown> } | null = null;
  if (isUuid(runId)) {
    const { data, error: runError } = await service
      .from("platform_self_heal_runs").select("id,status,details").eq("id", runId).maybeSingle();
    if (runError) return json(502, { error: "Không đọc được task OpenCode theo module." });
    run = data as typeof run;
  } else if (typeof body?.task_id === "string" && body.task_id.trim()) {
    const { data, error: runError } = await service
      .from("platform_self_heal_runs").select("id,status,details")
      .contains("details", { kind: MODULE_TASK_KIND, opencode_task_id: body.task_id.trim() })
      .order("requested_at", { ascending: false }).limit(1);
    if (runError) return json(502, { error: "Không đọc được task OpenCode theo module." });
    run = (data ?? [])[0] ?? null;
  } else {
    return json(400, { error: "Cần run_id hoặc task_id hợp lệ." });
  }
  if (!run) return json(404, { error: "Không tìm thấy task OpenCode theo module." });
  const details = ((run.details ?? {}) as Record<string, unknown>);
  if (details.kind !== MODULE_TASK_KIND) return json(404, { error: "Không tìm thấy task OpenCode theo module." });
  const currentStatus = mapModuleTaskStatus(run.status, details);
  // Run "success" + draft_pr_ready đã được xác minh live trước đó nhưng map
  // thành "blocked" (không tin URL lưu trữ): phải xác minh live lại bên dưới
  // thay vì early-return thành blocked — nếu không Draft PR bị lật trạng thái
  // oan ở lần làm mới kế tiếp.
  if ((currentStatus === "failed" || currentStatus === "blocked") && !needsLiveModuleTaskReverification(run.status, details)) {
    return json(200, { status: currentStatus, run_id: run.id, found: true });
  }
  const issueNumber = typeof details.issue_number === "number" ? details.issue_number : null;
  if (!issueNumber) return json(200, { status: currentStatus, run_id: run.id, found: false });

  // Slot đã claim ở dispatchModuleTask (scope = hash(module+prompt)): giải phóng ở
  // mọi chuyển trạng thái cuối để không giữ chỗ quá hạn mức OpenCode đồng thời.
  const releaseModuleSlot = async (reason: string) => {
    const moduleCode = typeof details.module_code === "string" ? details.module_code : "";
    const prompt = typeof details.prompt === "string" ? details.prompt : "";
    if (!moduleCode || !prompt) return;
    const scope = await normalizeOpenCodeTaskScope(moduleCode, prompt);
    await service.rpc("platform_self_heal_slot_release", { p_kind: "opencode", p_scope: scope, p_reason: reason });
  };

  let sawGitHubEvidence = false;
  const prResponse = await ghFetch(
    `https://api.github.com/repos/${REPO}/pulls?state=all&head=${encodeURIComponent(`tgtpapp:opencode/task-${issueNumber}`)}&per_page=5`,
    { headers: ghHeaders },
  ).catch(() => null);
  if (prResponse?.ok) {
    sawGitHubEvidence = true;
    const pulls = await prResponse.json().catch(() => []) as Array<{ html_url?: unknown; state?: unknown; draft?: unknown }>;
    const draftPull = findOpenDraftModuleTaskPullRequest(pulls, issueNumber);
    if (draftPull) {
      await releaseModuleSlot("draft_pr_ready");
      const nextDetails = { ...details, draft_pr_url: draftPull.html_url, module_task_status: "draft_pr_ready", error: null };
      await service.from("platform_self_heal_runs").update({ status: "success", details: nextDetails }).eq("id", run.id);
      return json(200, { status: "draft_pr_ready", run_id: run.id, draft_pr_url: draftPull.html_url, found: true });
    }
    if (pulls.some((item) => typeof item.html_url === "string")) {
      await releaseModuleSlot("blocked_not_draft");
      const message = "PR task đã tồn tại nhưng không còn ở trạng thái Open + Draft; cần kiểm tra thủ công trước khi tiếp tục.";
      const nextDetails = { ...details, draft_pr_url: null, module_task_status: "blocked", error: message };
      await service.from("platform_self_heal_runs").update({ status: "failure", details: nextDetails }).eq("id", run.id);
      return json(200, { status: "blocked", run_id: run.id, found: true, error: message });
    }
  }

  const lookup = await findLatestOpenCodeRun<WorkflowRunLite>(async (page) => {
    const response = await ghFetch(`https://api.github.com/repos/${REPO}/actions/workflows/${OPENCODE_WORKFLOW_FILE}/runs?event=workflow_dispatch&per_page=${OPENCODE_STATUS_PAGE_SIZE}&page=${page}`, { headers: ghHeaders }).catch(() => null);
    if (!response?.ok) return { ok: false as const };
    const payload = await response.json().catch(() => null) as { workflow_runs?: WorkflowRunLite[] } | null;
    return { ok: true as const, runs: payload?.workflow_runs ?? [] };
  }, issueNumber);
  if (lookup.ok && lookup.run) {
    sawGitHubEvidence = true;
    const latest = lookup.run;
    const runStatus = mapOpenCodeRunStatus(latest);
    if (runStatus === "running" || runStatus === "queued") {
      const nextDetails = { ...details, draft_pr_url: null, module_task_status: "running", workflow_run_url: latest.html_url ?? null };
      await service.from("platform_self_heal_runs").update({ status: "running", details: nextDetails }).eq("id", run.id);
      return json(200, { status: "running", run_id: run.id, workflow_run_url: latest.html_url ?? null, found: true });
    }
    if (runStatus === "completed") {
      await releaseModuleSlot("blocked_no_draft_pr");
      const message = "Workflow OpenCode đã hoàn tất nhưng chưa tìm thấy Draft PR; task bị chặn vì thiếu bằng chứng kết quả.";
      const nextDetails = { ...details, module_task_status: "blocked", error: message, workflow_run_url: latest.html_url ?? null };
      await service.from("platform_self_heal_runs").update({ status: "failure", details: nextDetails }).eq("id", run.id);
      return json(200, { status: "blocked", run_id: run.id, workflow_run_url: latest.html_url ?? null, found: true });
    }
    await releaseModuleSlot("failed_workflow");
    const nextDetails = { ...details, module_task_status: "failed", workflow_run_url: latest.html_url ?? null };
    await service.from("platform_self_heal_runs").update({ status: "failure", details: nextDetails }).eq("id", run.id);
    return json(200, { status: "failed", run_id: run.id, workflow_run_url: latest.html_url ?? null, found: true });
  }
  if (!sawGitHubEvidence) {
    return json(502, { error: "Không đọc được trạng thái GitHub để cập nhật task OpenCode.", run_id: run.id });
  }
  return json(200, { status: currentStatus, run_id: run.id, found: false });
}

async function handleRequest(req: Request) {
  if (req.method === "OPTIONS") {
    const origin = req.headers.get("origin");
    const requestedMethod = req.headers.get("access-control-request-method");
    const requestedHeaders = req.headers.get("access-control-request-headers");
    const allowedOrigin = isAllowedAdminOrigin(origin);
    const allowedMethods = (CORS["Access-Control-Allow-Methods"] ?? "").split(",").map(value => value.trim().toUpperCase());
    const methodAllowed = !requestedMethod || allowedMethods.includes(requestedMethod.toUpperCase());
    const allowedHeaders = new Set((CORS["Access-Control-Allow-Headers"] ?? "").split(",").map(value => value.trim().toLowerCase()));
    const rejectedHeaders = (requestedHeaders ?? "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean).filter(value => !allowedHeaders.has(value));
    console.info("[platform-self-heal:cors-preflight]", JSON.stringify({
      origin,
      requested_method: requestedMethod,
      requested_headers: requestedHeaders,
      allowed_origin: allowedOrigin,
      method_allowed: methodAllowed,
      rejected_headers: rejectedHeaders,
      decision: allowedOrigin && methodAllowed && rejectedHeaders.length === 0 ? "expected_allowed" : "mismatch",
    }));
    return new Response(null, { status: 204, headers: CORS });
  }
  if (req.method !== "POST") return json(405, { error: "Chỉ cho phép POST." });
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY || !GITHUB_TOKEN) {
    return json(503, { error: "Thiếu cấu hình Supabase hoặc GITHUB_AGENT_TOKEN trong Edge Function Secrets." });
  }

  const body = await req.json().catch(() => null) as { run_id?: unknown; action?: unknown; depth?: unknown; force_fresh?: unknown; module?: unknown; prompt?: unknown; issue_number?: unknown; task_id?: unknown; module_code?: unknown; branch_strategy?: unknown; detail_offset?: unknown } | null;
  const action = body?.action === "cron" ? "cron" : body?.action === "main_worker_claim_v2" ? "main_worker_claim_v2" : body?.action === "main_worker_claim" ? "main_worker_claim" : body?.action === "ci_worker_claim" ? "ci_worker_claim" : body?.action === "worker_claim" ? "worker_claim" : body?.action === "stop" ? "stop" : body?.action === "stop_status" ? "stop_status" : body?.action === "status" ? "status" : body?.action === "worker_activity" ? "worker_activity" : body?.action === "scan" ? "scan" : body?.action === "opencode_dispatch" ? "opencode_dispatch" : body?.action === "opencode_status" ? "opencode_status" : body?.action === "module_task_dispatch" ? "module_task_dispatch" : body?.action === "module_task_status" ? "module_task_status" : body?.action === "scan_pause" ? "scan_pause" : body?.action === "scan_resume" ? "scan_resume" : body?.action === "scan_cancel" ? "scan_cancel" : "dispatch";
  const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

  if (action === "main_worker_claim" || action === "main_worker_claim_v2") {
    const authorization = req.headers.get("Authorization") ?? "";
    const oidcToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
    if (!oidcToken || !await isTrustedMainSelfHealWorker(oidcToken)) {
      return json(401, { error: "GitHub Actions main self-heal OIDC identity không hợp lệ; từ chối worker." });
    }
    const { data: settings, error: settingsError } = await service
      .from("platform_self_heal_settings").select("enabled,stop_requested").eq("id", true).maybeSingle();
    if (settingsError || !settings) {
      return json(503, { error: "Không xác minh được trạng thái Self-Healing; từ chối fail-closed." });
    }
    if (!settings.enabled || settings.stop_requested) {
      return json(409, { error: "Self-Healing đang tắt hoặc Emergency Stop đang bật; từ chối main worker." });
    }
    return json(200, { claimed: true, enabled: true, emergency_stop: false });
  }

  if (action === "ci_worker_claim") {
    const authorization = req.headers.get("Authorization") ?? "";
    const oidcToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
    if (!oidcToken || !await isTrustedCiAutoRepairWorker(oidcToken)) {
      return json(401, { error: "GitHub Actions CI auto-repair OIDC identity không hợp lệ; từ chối worker." });
    }
    const { data: settings, error: settingsError } = await service
      .from("platform_self_heal_settings").select("enabled,stop_requested").eq("id", true).maybeSingle();
    if (settingsError || !settings) {
      return json(503, { error: "Không xác minh được trạng thái Self-Healing; từ chối fail-closed." });
    }
    if (!settings.enabled || settings.stop_requested) {
      return json(409, { error: "Self-Healing đang tắt hoặc Emergency Stop đang bật; từ chối CI auto-repair." });
    }
    return json(200, { claimed: true, enabled: true, emergency_stop: false });
  }

  if (action === "worker_claim") {
    const runId = typeof body?.run_id === "string" ? body.run_id : "";
    if (!isUuid(runId)) return json(400, { error: "Mã yêu cầu không hợp lệ." });
    const authorization = req.headers.get("Authorization") ?? "";
    const oidcToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
    if (!oidcToken || !await isTrustedSelfHealWorker(oidcToken)) {
      return json(401, { error: "GitHub Actions OIDC identity không hợp lệ; từ chối worker." });
    }
    const { data: claimed, error: claimError } = await service.rpc("platform_self_heal_worker_claim", { p_run_id: runId });
    if (claimError) return json(500, { error: "Không xác minh được quyền chạy worker; từ chối fail-closed." });
    if (claimed !== true) return json(409, { error: "Yêu cầu đã dừng hoặc không còn quyền chạy worker." });
    return json(200, { claimed: true, run_id: runId });
  }

  if (action === "cron") {
    const suppliedSecret = req.headers.get("x-self-heal-cron") ?? "";
    const { data: secretRow, error: secretError } = await service
      .from("platform_self_heal_secret").select("cron_secret").eq("id", true).maybeSingle();
    if (secretError || !secretRow?.cron_secret || suppliedSecret.length < 32 || suppliedSecret !== secretRow.cron_secret) {
      return json(401, { error: "Cron secret không hợp lệ." });
    }
    // Bằng chứng Edge Function đã được đánh thức (cron health = staleness của mốc này;
    // nếu pg_net không wake được function thì last_tick_at sẽ stale → unhealthy).
    await service.rpc("platform_self_heal_cron_heartbeat_record", { p_result: "ticked" });

    // Mọi lỗi sau mốc heartbeat phải được ghi lại thành `error:...` — nếu không,
    // evaluateCronHealth sẽ báo xanh giả trong khi tick thực chất đang hỏng (§30).
    try {
    // Đối soát run tồn đọng chạy ở MỌI tick (idempotent): run pending quá hạn hoặc
    // running mất tim đập worker → `failure` kèm bằng chứng; không bao giờ tự đặt success.
    const { data: reconciled } = await service.rpc("platform_self_heal_runs_reconcile_stale");

    // Dọn slot chạy ở MỌI tick (trước các nhánh return theo lịch) để slot không bị kẹt
    // khi worker thất bại/hủy/kết thúc, và để Stop khẩn cấp được phản ánh tức thời.
    await sweepSelfHealSlots(service);
    const { data: settings, error: settingsError } = await service
      .from("platform_self_heal_settings")
      .select("enabled,stop_requested,schedule_mode,start_time,end_time,weekdays,date_from,date_to,selected_dates")
      .eq("id", true).maybeSingle();
    if (settingsError) throw new Error("Không đọc được lịch bảo trì.");
    if (!settings?.enabled || settings.stop_requested) return json(200, { skipped: true, reason: "disabled_or_stopped", reconciled: (reconciled ?? []).length });

    // Mode lạ → fail-closed (không rơi vào nhánh date_range vô chủ như logic cũ).
    if (!isScheduleModeKnown(String(settings.schedule_mode))) {
      return json(200, { skipped: true, reason: "unknown_schedule_mode", reconciled: (reconciled ?? []).length });
    }

    // Tự tiếp tục lượt quét dở khi trình duyệt đã đóng: mỗi tick đúng MỘT bước của MỘT
    // run chưa tạm dừng/hủy — gồm cả run còn kẹt ở "running" do tiến trình bị gateway kill
    // giữa bước (lease đã hết hạn). Tiếp tục bị chặn bởi lease + giới hạn số lượt.
    const { data: partialRuns } = await service.from("platform_self_heal_runs")
      .select("id,details").eq("status", "running").in("details->>scan_state", ["partial", "running"]).limit(5);
    const resumableRun = (partialRuns ?? []).find((row) => {
      const rowDetails = ((row.details ?? {}) as Record<string, unknown>);
      if (rowDetails.scan_paused === true) return false;
      if (rowDetails.scan_state === "partial") return true;
      const lease = readScanLease(rowDetails);
      return lease === null || lease.expiresAtMs <= Date.now();
    });
    if (resumableRun) {
      const resumeDetails = ((resumableRun.details ?? {}) as Record<string, unknown>);
      const resumeDepth: ScanDepth = resumeDetails.scan_depth === "deep" ? "deep" : "quick";
      const stepResult = await executeScanStep(service, String(resumableRun.id), resumeDepth);
      return json(200, {
        skipped: true,
        reason: stepResult.payload.status === "scan_busy" ? "scan_busy" : "resumed_partial_scan",
        run_id: resumableRun.id,
        reconciled: (reconciled ?? []).length,
      });
    }

    const local = localScheduleParts();
    const dayAllowed = isScheduleDayAllowed(settings as unknown as ScheduleSettings, local);
    if (!dayAllowed || !isWithinWindow(settings.start_time, settings.end_time, local.minutes)) {
      return json(200, { skipped: true, reason: "outside_schedule", local_date: local.date, reconciled: (reconciled ?? []).length });
    }

    // One scan per scheduler slot (5-minute cadence), not one scan per calendar day.
    // This prevents overlapping cron invocations while allowing recurring scans all night.
    const slotMinute = Math.floor(local.minutes / 5) * 5;
    const scheduledSlot = `${local.date}T${String(Math.floor(slotMinute / 60)).padStart(2, "0")}:${String(slotMinute % 60).padStart(2, "0")}:00+07:00`;
    const { data: existing, error: existingError } = await service.from("platform_self_heal_runs")
      .select("id,status").eq("mode", "scheduled").contains("details", { scheduled_slot: scheduledSlot })
      .limit(1);
    if (existingError) throw new Error("Không kiểm tra được chu kỳ bảo trì hiện tại.");
    if (existing?.length) return json(200, { skipped: true, reason: "already_ran_this_slot", run_id: existing[0].id });

    const { data: created, error: createError } = await service.from("platform_self_heal_runs")
      .insert({ mode: "scheduled", status: "queued", details: { scheduled_date: local.date, scheduled_slot: scheduledSlot, timezone: TIME_ZONE } })
      .select("id,status,mode,details").single();
    if (createError?.code === "23505") {
      return json(200, { skipped: true, reason: "already_ran_this_slot" });
    }
    if (createError || !created) throw new Error("Không tạo được yêu cầu bảo trì theo lịch.");
    return await scanAndDispatch(service, created.id, created as Record<string, unknown>);
    } catch (error) {
      const message = String((error as Error)?.message ?? error).slice(0, 200);
      await service.rpc("platform_self_heal_cron_heartbeat_record", { p_result: `error:${message}` })
        .then(() => undefined, () => undefined);
      return json(500, { error: `Cron tick lỗi: ${message}` });
    }
  }

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json(401, { error: "Cần đăng nhập Super Admin." });
  const user = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await user.auth.getUser();
  if (userError || !userData.user) return json(401, { error: "Phiên đăng nhập không hợp lệ." });
  const { data: account, error: accountError } = await user.rpc("my_account_context").maybeSingle();
  if (accountError || (account as { is_platform_admin?: boolean } | null)?.is_platform_admin !== true) {
    return json(403, { error: "Chỉ Super Admin được chạy bảo trì." });
  }

  if (action === "worker_activity") {
    // Read real PR auto-repair runs (PR #739), not only the legacy SA05 worker.
    type ActionRun = { id: number; name?: string; display_title?: string; path?: string; event?: string; status?: string; conclusion?: string | null; head_branch?: string; head_sha?: string; html_url?: string; created_at?: string; updated_at?: string; run_number?: number; pull_requests?: Array<{ number?: number; head?: { ref?: string } }> };
    type ActionStep = { name?: string; status?: string; conclusion?: string | null; started_at?: string; completed_at?: string };
    type ActionJob = { name?: string; status?: string; conclusion?: string | null; steps?: ActionStep[] };
    const describeGitHubError = async (response: Response) => {
      let upstreamMessage = "unavailable";
      try {
        const payload = await response.clone().json() as { message?: unknown };
        if (typeof payload.message === "string") upstreamMessage = payload.message.slice(0, 160);
      } catch { /* HTTP status and rate-limit headers remain available when body is not JSON */ }
      return {
        status: response.status,
        message: upstreamMessage,
        rateLimitRemaining: response.headers.get("x-ratelimit-remaining") ?? "unknown",
        rateLimitReset: response.headers.get("x-ratelimit-reset") ?? "unknown",
        retryAfter: response.headers.get("retry-after") ?? "none",
      };
    };
    const listRuns = async (query: string) => {
      const response = await ghFetch("https://api.github.com/repos/" + REPO + "/actions/runs?" + query, { headers: ghHeaders });
      if (!response.ok) {
        const upstream = await describeGitHubError(response);
        throw new Error(
          "GitHub Actions runs API HTTP " + upstream.status
          + "; upstream_message=" + upstream.message
          + "; rate_limit_remaining=" + upstream.rateLimitRemaining
          + "; rate_limit_reset=" + upstream.rateLimitReset
          + "; retry_after=" + upstream.retryAfter
        );
      }
      const payload = await response.json() as { workflow_runs?: ActionRun[] };
      return payload.workflow_runs ?? [];
    };
    try {
      // Active queues are queried independently so recent completed runs cannot hide them.
      const [queuedRuns, activeRuns, recentRuns] = await Promise.all([
        listRuns("status=queued&per_page=100"),
        listRuns("status=in_progress&per_page=100"),
        listRuns("per_page=40"),
      ]);
      const byId = new Map<number, ActionRun>();
      const workflowFileForRun = (run: ActionRun) =>
        String(run.path ?? "").split("@", 1)[0].replace(/^\.github\/workflows\//, "");
      for (const run of [...recentRuns, ...queuedRuns, ...activeRuns]) {
        // GitHub's workflow-run API returns path as
        // ".github/workflows/name.yml@<ref>", not just the filename.
        const workflowFile = workflowFileForRun(run);
        if (SA05_WORKFLOW_FILES.includes(workflowFile as typeof SA05_WORKFLOW_FILES[number])) byId.set(run.id, run);
      }
      const ordered = [...byId.values()].sort((a, b) =>
        Date.parse(b.updated_at ?? b.created_at ?? "") - Date.parse(a.updated_at ?? a.created_at ?? "")
      ).slice(0, 60);
      // Fetch job/step and target PR details for at most five active workers per poll.
      // Rotate the bounded window so long-running workers beyond the first five are not starved.
      const activeCandidates = ordered.filter(run => run.status === "queued" || run.status === "in_progress");
      const requestedDetailOffset = Number(body?.detail_offset);
      const detailOffset = activeCandidates.length && Number.isInteger(requestedDetailOffset)
        ? ((requestedDetailOffset % activeCandidates.length) + activeCandidates.length) % activeCandidates.length
        : 0;
      const active = Array.from(
        { length: Math.min(5, activeCandidates.length) },
        (_, index) => activeCandidates[(detailOffset + index) % activeCandidates.length],
      );
      const jobsByRun = new Map<number, { jobs: ActionJob[]; error?: string }>();
      await Promise.all(active.map(async run => {
        try {
          const response = await ghFetch("https://api.github.com/repos/" + REPO + "/actions/runs/" + run.id + "/jobs?per_page=100", { headers: ghHeaders });
          if (!response.ok) {
            const upstream = await describeGitHubError(response);
            jobsByRun.set(run.id, {
              jobs: [],
              error: "Không đọc được job từ GitHub (HTTP " + upstream.status
                + "; upstream_message=" + upstream.message
                + "; rate_limit_remaining=" + upstream.rateLimitRemaining
                + "; retry_after=" + upstream.retryAfter + ")",
            });
            return;
          }
          const payload = await response.json() as { jobs?: ActionJob[] };
          jobsByRun.set(run.id, { jobs: payload.jobs ?? [] });
        } catch (error) {
          jobsByRun.set(run.id, { jobs: [], error: String((error as Error)?.message ?? error).slice(0, 180) });
        }
      }));
      // workflow_dispatch runs execute from main; resolve the actual target PR branch
      // for active PR workers instead of falsely showing the workflow's main branch.
      const branchFromRunTitle = (run: ActionRun) => {
        const title = run.display_title ?? run.name ?? "";
        const workflowFile = workflowFileForRun(run);
        if (workflowFile === "tms-self-heal-worker.yml") {
          // Branch workers run from main; their run-name carries the actual source branch.
          const match = title.match(/^Self-heal (.+) · [0-9a-f-]{36}$/i);
          return match?.[1]?.trim() || undefined;
        }
        if (workflowFile === "tms-ai-auto-repair.yml") {
          // workflow_run executes from main; the target PR branch is encoded in
          // "TMS AI Auto Repair CI · <branch> · <sha>" instead of run.head_branch.
          const match = title.match(/^TMS AI Auto Repair CI · (.+) · [0-9a-f]{7,40}$/i);
          return match?.[1]?.trim() || undefined;
        }
        return undefined;
      };
      const activePrNumbers = [...new Set(active.map(run => {
        const match = (run.display_title ?? "").match(/PR\s*#(\d+)/i);
        return match ? Number(match[1]) : run.pull_requests?.[0]?.number;
      }).filter((value): value is number => value !== undefined && Number.isInteger(value) && value > 0))];
      const activeBranches = [...new Set(active.map(branchFromRunTitle).filter((value): value is string => Boolean(value)))];
      const targetBranches = new Map<number, string>();
      const branchPrNumbers = new Map<string, number>();
      await Promise.all([
        ...activePrNumbers.map(async prNumber => {
          try {
            const response = await ghFetch("https://api.github.com/repos/" + REPO + "/pulls/" + prNumber, { headers: ghHeaders });
            if (!response.ok) return;
            const payload = await response.json() as { head?: { ref?: string } };
            if (payload.head?.ref) targetBranches.set(prNumber, payload.head.ref);
          } catch { /* keep branch unknown; never substitute workflow branch */ }
        }),
        ...activeBranches.map(async branchName => {
          try {
            const query = new URLSearchParams({ head: "tgtpapp:" + branchName, state: "open", per_page: "5" });
            const response = await ghFetch("https://api.github.com/repos/" + REPO + "/pulls?" + query.toString(), { headers: ghHeaders });
            if (!response.ok) return;
            const payload = await response.json() as Array<{ number?: number; head?: { ref?: string } }>;
            const matchingPr = payload.find(item => item.head?.ref === branchName && Number.isInteger(item.number));
            if (matchingPr?.number) branchPrNumbers.set(branchName, matchingPr.number);
          } catch { /* PR association is optional; keep the real branch label */ }
        }),
      ]);
      const workers = ordered.map(run => {
        const isActive = run.status === "queued" || run.status === "in_progress";
        const wasScheduledForDetails = jobsByRun.has(run.id);
        const jobResult = jobsByRun.get(run.id);
        const jobs = jobResult?.jobs ?? [];
        const currentJob = jobs.find(job => job.status === "in_progress")
          ?? jobs.find(job => job.status === "queued")
          ?? [...jobs].reverse().find(job => job.status === "completed");
        const steps = currentJob?.steps ?? [];
        const currentStep = steps.find(step => step.status === "in_progress")
          ?? steps.find(step => step.status === "queued")
          ?? (run.status === "completed" ? [...steps].reverse().find(step => step.status === "completed") : undefined);
        const title = run.display_title ?? run.name ?? "TMS AI Auto Repair";
        const prMatch = title.match(/PR\s*#(\d+)/i);
        const titleBranch = branchFromRunTitle(run);
        const prNumber = prMatch ? Number(prMatch[1]) : run.pull_requests?.find(item => Number.isInteger(item.number))?.number ?? (titleBranch ? branchPrNumbers.get(titleBranch) : undefined);
        return {
          id: run.id, runId: String(run.id), title,
          workflow: workflowFileForRun(run) || "unknown", event: run.event ?? "unknown",
          prNumber,
          branch: (prNumber ? targetBranches.get(prNumber) : undefined) ?? run.pull_requests?.find(item => Number.isInteger(item.number))?.head?.ref ?? titleBranch,
          workflowBranch: run.head_branch, headSha: run.head_sha,
          status: run.status ?? "unknown", conclusion: run.conclusion ?? null,
          url: run.html_url, createdAt: run.created_at, updatedAt: run.updated_at,
          runNumber: run.run_number, jobName: currentJob?.name,
          stage: currentStep?.name
            ?? (run.status === "queued" ? "Đang chờ GitHub Actions runner"
              : run.status === "completed" ? "Workflow đã kết thúc"
              : jobResult?.error ? "Không tải được chi tiết job"
              : jobResult ? currentJob?.name ?? "Runner đang khởi tạo"
              : isActive ? "Đang chờ lượt đồng bộ chi tiết worker"
              : "Chưa có bước chạy"),
          detailsState: jobResult?.error ? "error"
            : wasScheduledForDetails ? (jobs.length ? "loaded" : "pending")
            : isActive ? "deferred" : "not_required",
          stageStatus: currentStep?.status ?? currentJob?.status ?? run.status ?? "unknown",
          stageConclusion: currentStep?.conclusion ?? currentJob?.conclusion ?? null,
          stageStartedAt: currentStep?.started_at, stageCompletedAt: currentStep?.completed_at,
          activityError: jobResult?.error,
        };
      });
      return json(200, {
        source: "github_actions", workflow: "multiple_sa05_workflows", fetched_at: new Date().toISOString(),
        active_count: activeCandidates.length,
        detail_offset: detailOffset,
        next_detail_offset: activeCandidates.length ? (detailOffset + active.length) % activeCandidates.length : 0,
        workers,
      });
    } catch (error) {
      const message = String((error as Error)?.message ?? error).slice(0, 220);
      return json(502, { error: "Không đồng bộ được trạng thái AI worker từ GitHub: " + message, source: "github_actions" });
    }
  }

  if (action === "opencode_dispatch") return await dispatchOpenCodeTask(body, service);
  if (action === "opencode_status") return await readOpenCodeTaskStatus(body);
  if (action === "module_task_dispatch") return await dispatchModuleTask(service, userData.user.id, body ?? {});
  if (action === "module_task_status") return await refreshModuleTaskStatus(service, body ?? {});

  const runId = typeof body?.run_id === "string" ? body.run_id : "";
  if (action !== "stop" && !isUuid(runId)) return json(400, { error: "Mã yêu cầu không hợp lệ." });

  if (action === "stop") {
    // 1) Nguyên tử ở tầng DB: bật stop_requested + hủy mọi run row queued/dispatching/running.
    //    RPC dùng cùng ổ khóa FOR UPDATE với slot_claim/worker_claim → dispatch vs stop không race.
    const { error: stopRpcError } = await service.rpc("platform_self_heal_stop");
    if (stopRpcError) return json(500, { error: "Không ghi nhận được Stop khẩn cấp ở tầng DB; từ chối xác nhận dừng (fail-closed)." });

    // 2) Hủy TẤT CẢ run chưa kết thúc của mọi workflow SA05 (worker nhánh, main worker,
    //    CI auto-repair, OpenCode) — không còn phụ thuộc display_title khớp run row.
    const workflowStates: WorkflowActiveState[] = [];
    for (const workflow of SA05_WORKFLOW_FILES) {
      const cancelledRunIds: number[] = [];
      const cancelFailedRunIds: number[] = [];
      let stillActive: number[] = [];
      // Chỉ đọc run theo trạng thái hoạt động (requested/waiting/queued/in_progress):
      // trang 100 run mới nhất không lọc có thể toàn run đã completed trong khi
      // một run cũ còn treo ngoài trang — bằng chứng "đã dừng" sẽ xanh giả.
      const active = await readActiveWorkflowRuns(workflow);
      if (active === null) {
        // Fail-closed: không đọc được trạng thái thì TUYỆT ĐỐI không xác nhận "đã dừng".
        workflowStates.push({ workflow, activeRunIds: [-workflow.length], cancelledRunIds, cancelFailedRunIds });
        continue;
      }
      for (const worker of active) {
        const response = await ghFetch(`https://api.github.com/repos/${REPO}/actions/runs/${worker.id}/cancel`, { method: "POST", headers: ghHeaders });
        if (response.status === 202 || response.status === 409) cancelledRunIds.push(worker.id);
        else cancelFailedRunIds.push(worker.id);
      }
      // 3) Bằng chứng thực trạng: đọc lại ngay sau khi hủy — run vẫn chưa completed là chưa dừng.
      const afterCancel = await readActiveWorkflowRuns(workflow);
      if (afterCancel !== null) {
        const verifiedStill = afterCancel
          .filter((item) => item.status !== "completed")
          .map((item) => item.id)
          .filter((id) => !cancelledRunIds.includes(id));
        stillActive = [...verifiedStill, ...cancelFailedRunIds];
      } else {
        // Không xác minh được sau hủy → mọi run đã gửi lệnh hủy được liệt kê vào "còn treo".
        stillActive = [...cancelledRunIds, ...cancelFailedRunIds];
      }
      workflowStates.push({ workflow, activeRunIds: stillActive, cancelledRunIds, cancelFailedRunIds });
    }

    // 4) Thu hồi toàn bộ slot hoạt động (lever tức thời, không chờ sweep TTL).
    const { data: releasedSlots, error: releaseError } = await service.rpc("platform_self_heal_slot_release_all", { p_reason: "emergency_stop" });
    const branchCount = await service.rpc("platform_self_heal_slot_active_count", { p_kind: "branch" });
    const opencodeCount = await service.rpc("platform_self_heal_slot_active_count", { p_kind: "opencode" });

    // 5) Chỉ xác nhận "đã dừng" khi có bằng chứng: 0 run hoạt động + 0 slot hoạt động.
    const evidence = summarizeStopEvidence({
      stopRequested: true,
      workflowStates,
      activeSlotCount: { branch: Number(branchCount.data ?? 0), opencode: Number(opencodeCount.data ?? 0) },
    });
    return json(200, {
      stopped: evidence.verified_clear,
      cancelled_workers: evidence.cancelled_runs.length,
      ...evidence,
      released_slots: releaseError ? null : Number(releasedSlots ?? 0),
      note: evidence.verified_clear
        ? "Đã dừng: không còn workflow SA05 hoạt động và không còn slot hoạt động."
        : "Đã gửi lệnh hủy nhưng vẫn còn run/slot hoạt động — kiểm tra lại bằng stop_status; worker sẽ tự dừng ở claim/kiểm tra kế tiếp.",
    });
  }

  if (action === "stop_status") {
    // Bằng chứng trạng thái Stop cho Super Admin: đếm run thực tế đang hoạt động của
    // từng workflow SA05 + số slot hoạt động trong DB.
    const { data: stopSettings, error: stopSettingsError } = await service.from("platform_self_heal_settings").select("stop_requested").eq("id", true).maybeSingle();
    // Không xác minh được trạng thái Stop → không được suy diễn kết luận đã dừng (fail-closed §32).
    if (stopSettingsError || !stopSettings) {
      return json(502, { error: "Không xác minh được trạng thái Emergency Stop; từ chối kết luận đã dừng (fail-closed)." });
    }
    const workflowStates: WorkflowActiveState[] = [];
    for (const workflow of SA05_WORKFLOW_FILES) {
      // Đọc theo trạng thái hoạt động thay vì 100 run mới nhất (xem nhánh stop ở trên).
      const activeRuns = await readActiveWorkflowRuns(workflow);
      // Fail-closed: không đọc được trạng thái → đánh dấu còn treo thay vì báo sạch.
      const activeRunIds = activeRuns === null ? [-workflow.length] : activeRuns.map((item) => item.id);
      workflowStates.push({ workflow, activeRunIds, cancelledRunIds: [], cancelFailedRunIds: activeRuns === null ? [-workflow.length] : [] });
    }
    const branchCount = await service.rpc("platform_self_heal_slot_active_count", { p_kind: "branch" });
    const opencodeCount = await service.rpc("platform_self_heal_slot_active_count", { p_kind: "opencode" });
    // Lỗi RPC đếm slot KHÔNG được ép thành 0: 0 slot giả sẽ tạo verified_clear giả
    // trong bằng chứng dừng khẩn cấp (cùng lớp "không đọc được ≠ rỗng", §30.3/§32).
    if (branchCount.error || opencodeCount.error
      || !Number.isFinite(Number(branchCount.data)) || !Number.isFinite(Number(opencodeCount.data))) {
      return json(502, { error: "Không xác minh được số slot đang hoạt động; từ chối kết luận đã dừng (fail-closed)." });
    }
    const evidence = summarizeStopEvidence({
      stopRequested: Boolean(stopSettings.stop_requested),
      workflowStates,
      activeSlotCount: { branch: Number(branchCount.data), opencode: Number(opencodeCount.data) },
    });
    // Sức khỏe cron: heartbeat stale (>15 phút) hoặc result lỗi = cron hỏng/không đánh thức được.
    const { data: heartbeat } = await service.rpc("platform_self_heal_cron_heartbeat_get");
    const cronHealth: CronHealth = evaluateCronHealth(
      (heartbeat ?? { last_tick_at: null, last_result: null, last_error: null }) as { last_tick_at: string | null; last_result: string | null; last_error: string | null },
      Date.now(),
    );
    return json(200, { ...evidence, workflows: workflowStates, cron_health: cronHealth });
  }

  if (action === "status") {
    const { data: existing, error: existingError } = await service
      .from("platform_self_heal_runs").select("id,status,details").eq("id", runId).maybeSingle();
    if (existingError || !existing) return json(404, { error: "Không tìm thấy yêu cầu bảo trì." });

    // Source scans execute inside this Edge Function, not the GitHub repair worker.
    // Keep their state independent and fail stale invocations closed after the gateway timeout.
    const sourceScanDetails = (existing.details ?? {}) as Record<string, unknown>;
    if (typeof sourceScanDetails.scan_depth === "string") {
      // Emergency Stop thắng mọi trạng thái quét, kể cả khi scan_state còn "running".
      if (existing.status === "cancelled" || sourceScanDetails.emergency_stop === true) {
        return json(200, { status: "cancelled", found: true, source_scan: true, scan_state: "cancelled" });
      }
      const scanState = String(sourceScanDetails.scan_state ?? existing.status);
      if (["success", "failure", "cancelled", "partial", "issues_found", "no_blocking_findings", "paused"].includes(scanState)) {
        return json(200, { status: existing.status, found: true, source_scan: true, scan_state: scanState });
      }
      const startedAt = Date.parse(String(sourceScanDetails.scan_started_at ?? ""));
      const staleAfterMs = 3 * 60 * 1000;
      const lease = readScanLease(sourceScanDetails);
      const leaseActive = lease !== null && lease.expiresAtMs > Date.now();
      if (scanState === "running" && !leaseActive && Number.isFinite(startedAt) && Date.now() - startedAt > staleAfterMs) {
        // Tiến trình quét bị gián đoạn (gateway kill) nhưng còn checkpoint có tiến độ:
        // chuyển sang "partial" để client/cron tiếp tục từ checkpoint, không đánh dấu thất bại.
        const { data: checkpointRow } = await service.from("platform_self_heal_scan_checkpoints")
          .select("processed_paths,status").eq("run_id", runId).maybeSingle();
        const hasProgress = Array.isArray(checkpointRow?.processed_paths)
          && (checkpointRow.processed_paths as unknown[]).length > 0;
        const finishedAt = new Date().toISOString();
        if (hasProgress) {
          const scanError = "Tiến trình quét bị gián đoạn; lượt quét ở trạng thái một phần và có thể tiếp tục từ checkpoint.";
          const details = { ...sourceScanDetails, scan_state: "partial", scan_updated_at: finishedAt, scan_error: scanError };
          const { data: updated, error: updateError } = await service.from("platform_self_heal_runs")
            .update({ details }).eq("id", runId).eq("status", "running").select("id,status").maybeSingle();
          if (updateError) return json(500, { error: "Không thể cập nhật trạng thái lượt quét quá hạn." });
          if (!updated) {
            const { data: latest, error: latestError } = await service.from("platform_self_heal_runs")
              .select("status,details").eq("id", runId).maybeSingle();
            if (latestError || !latest) return json(502, { error: "Không xác minh được trạng thái cuối của lượt quét." });
            const latestDetails = (latest.details ?? {}) as Record<string, unknown>;
            return json(200, { status: latest.status, found: true, source_scan: true,
              scan_state: String(latestDetails.scan_state ?? latest.status), terminal_state_preserved: true });
          }
          return json(200, { status: updated.status, found: true, source_scan: true, scan_state: "partial", error: scanError });
        }
        const scanError = "Quét mã nguồn vượt quá thời hạn xử lý; lượt quét được đánh dấu thất bại để tránh trạng thái running vô thời hạn.";
        const details = { ...sourceScanDetails, scan_state: "failure", scan_finished_at: finishedAt, scan_error: scanError };
        const { data: updated, error: updateError } = await service.from("platform_self_heal_runs")
          .update({ status: "failure", details }).eq("id", runId).eq("status", "running").select("id,status").maybeSingle();
        if (updateError) return json(500, { error: "Không thể cập nhật trạng thái lượt quét quá hạn." });
        if (!updated) {
          const { data: latest, error: latestError } = await service.from("platform_self_heal_runs")
            .select("status,details").eq("id", runId).maybeSingle();
          if (latestError || !latest) return json(502, { error: "Không xác minh được trạng thái cuối của lượt quét." });
          const latestDetails = (latest.details ?? {}) as Record<string, unknown>;
          return json(200, { status: latest.status, found: true, source_scan: true,
            scan_state: String(latestDetails.scan_state ?? latest.status), terminal_state_preserved: true });
        }
        return json(200, { status: updated.status, found: true, source_scan: true, scan_state: "failure", error: scanError });
      }
      return json(200, { status: existing.status, found: true, source_scan: true, scan_state: scanState });

    }

    // Tra tối đa 3 trang như đường OpenCode: chỉ trang đầu khiến run của lượt
    // cũ không bao giờ được cập nhật trạng thái (kẹt "running" tới reconcile).
    type WorkerRunLite = { id: number; display_title?: string; status?: string; conclusion?: string | null; html_url?: string };
    const matching: WorkerRunLite[] = [];
    for (let page = 1; page <= 3; page++) {
      const runsResponse = await ghFetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=${OPENCODE_STATUS_PAGE_SIZE}&page=${page}`, { headers: ghHeaders });
      if (!runsResponse.ok) return json(502, {
        error: `Không đọc được trạng thái worker từ GitHub Actions (HTTP ${runsResponse.status}).`,
        upstream: "github_actions",
        upstream_status: runsResponse.status,
        rate_limit_remaining: runsResponse.headers.get("x-ratelimit-remaining"),
        rate_limit_reset: runsResponse.headers.get("x-ratelimit-reset"),
        retry_after: runsResponse.headers.get("retry-after"),
      });
      const payload = await runsResponse.json() as { workflow_runs?: WorkerRunLite[] };
      const pageRuns = payload.workflow_runs ?? [];
      matching.push(...pageRuns.filter((item) => item.display_title?.includes(runId)));
      if (matching.length || pageRuns.length < OPENCODE_STATUS_PAGE_SIZE) break;
    }
    if (!matching.length) return json(200, { status: existing.status, found: false });
    const existingDetails = (existing.details ?? {}) as Record<string, unknown>;
    if (existing.status === "cancelled" || existingDetails.emergency_stop === true) {
      const activeWorkers = matching.filter((item) => item.status !== "completed");
      for (const worker of activeWorkers) {
        await ghFetch(`https://api.github.com/repos/${REPO}/actions/runs/${(worker as { id?: number }).id}/cancel`, { method: "POST", headers: ghHeaders });
      }
      return json(200, { status: "cancelled", found: true, emergency_stop: true });
    }
    const active = matching.some((item) => item.status !== "completed");
    const finalStatus = active ? "running" : matching.every((item) => item.conclusion === "success") ? "success" : "failure";
    const details = {
      ...((existing.details ?? {}) as Record<string, unknown>),
      worker_runs: matching.map((item) => {
        const title = item.display_title ?? "";
        const suffix = ` · ${runId}`;
        const branch = title.startsWith("Self-heal ") && title.endsWith(suffix)
          ? title.slice("Self-heal ".length, -suffix.length)
          : undefined;
        return {
          id: item.id,
          runId: String(item.id),
          title,
          branch,
          status: item.status,
          conclusion: item.conclusion,
          url: item.html_url,
        };
      }),
    };
    // Chỉ chốt run còn hoạt động. Emergency Stop/cancel có thể xảy ra sau
    // lần đọc existing ở đầu action; điều kiện status ngăn status poll ghi đè
    // trạng thái terminal đã được một luồng khác chốt.
    const { data: finalized, error: finalizeError } = await service
      .from("platform_self_heal_runs")
      .update({ status: finalStatus, details })
      .eq("id", runId)
      .in("status", ["queued", "dispatching", "running"])
      .select("id,status")
      .maybeSingle();
    if (finalizeError) {
      return json(500, { error: "Không ghi được kết quả worker vào hệ thống; hãy tải lại trạng thái." });
    }
    if (!finalized) {
      const { data: latest, error: latestError } = await service
        .from("platform_self_heal_runs")
        .select("status")
        .eq("id", runId)
        .maybeSingle();
      if (latestError || !latest) {
        return json(502, { error: "Không xác minh được trạng thái cuối của yêu cầu bảo trì." });
      }
      return json(200, { status: latest.status, found: true, terminal_state_preserved: true, worker_runs: details.worker_runs });
    }
    return json(200, { status: finalized.status, found: true, worker_runs: details.worker_runs });
  }

  if (action === "scan") {
    const depth: ScanDepth = body?.depth === "deep" ? "deep" : "quick";
    const step = await executeScanStep(service, runId, depth, { forceFresh: body?.force_fresh === true });
    return json(step.status, step.payload);
  }

  if (action === "scan_pause") {
    const { data: runRow, error: runErr } = await service
      .from("platform_self_heal_runs").select("id,status,details").eq("id", runId).maybeSingle();
    if (runErr || !runRow) return json(404, { error: "Không tìm thấy yêu cầu quét." });
    if (["success", "failure", "cancelled"].includes(String(runRow.status))) {
      return json(409, { error: "Lượt quét đã kết thúc; không thể tạm dừng." });
    }
    const pauseDetails = ((runRow.details ?? {}) as Record<string, unknown>);
    const { error: pauseWriteError } = await service.from("platform_self_heal_runs").update({
      details: {
        ...pauseDetails, scan_paused: true,
        ...(typeof pauseDetails.scan_depth === "string" ? { scan_state: "paused" } : {}),
        scan_updated_at: new Date().toISOString(),
      },
    }).eq("id", runId);
    // Không xác nhận đã tạm dừng khi chưa ghi được (xác nhận giả với admin, §33).
    if (pauseWriteError) return json(500, { error: "Không ghi được trạng thái tạm dừng; hãy thử lại." });
    return json(200, { status: runRow.status, scan_state: "paused", scan_paused: true, run_id: runId });
  }

  if (action === "scan_resume") {
    const { data: runRow, error: runErr } = await service
      .from("platform_self_heal_runs").select("id,status,details").eq("id", runId).maybeSingle();
    if (runErr || !runRow) return json(404, { error: "Không tìm thấy yêu cầu quét." });
    if (["success", "failure", "cancelled"].includes(String(runRow.status))) {
      return json(409, { error: "Lượt quét đã kết thúc; không có gì để tiếp tục. Hãy dùng Rescan." });
    }
    const resumeDetails = ((runRow.details ?? {}) as Record<string, unknown>);
    const { error: resumeWriteError } = await service.from("platform_self_heal_runs").update({
      details: {
        ...resumeDetails, scan_paused: false,
        ...(resumeDetails.scan_state === "paused" ? { scan_state: "partial" } : {}),
        scan_updated_at: new Date().toISOString(),
      },
    }).eq("id", runId);
    if (resumeWriteError) return json(500, { error: "Không ghi được trạng thái tiếp tục quét; hãy thử lại." });
    return json(200, { status: runRow.status, scan_state: "partial", scan_paused: false, run_id: runId });
  }

  if (action === "scan_cancel") {
    const { data: runRow, error: runErr } = await service
      .from("platform_self_heal_runs").select("id,status,details").eq("id", runId).maybeSingle();
    if (runErr || !runRow) return json(404, { error: "Không tìm thấy yêu cầu quét." });
    if (runRow.status === "cancelled") return json(200, { status: "cancelled", scan_state: "cancelled", run_id: runId });
    if (["success", "failure"].includes(String(runRow.status))) {
      return json(409, { error: "Lượt quét đã kết thúc." });
    }
    const cancelDetails = ((runRow.details ?? {}) as Record<string, unknown>);
    const cancelDepth: ScanDepth = cancelDetails.scan_depth === "deep" ? "deep" : "quick";
    const storedScan = (cancelDetails.scan ?? cancelDetails.scan_progress) as { commit_sha?: unknown } | undefined;
    const cancelCommitSha = typeof storedScan?.commit_sha === "string" ? storedScan.commit_sha : "";
    await persistCancelledCheckpoint(service, runId, cancelCommitSha, cancelDepth);
    const { error: cancelWriteError } = await service.from("platform_self_heal_runs").update({
      status: "cancelled",
      details: {
        ...cancelDetails,
        scan_state: "cancelled", scan_paused: false,
        scan_lease_token: null, scan_lease_expires_at: null,
        scan_updated_at: new Date().toISOString(), scan_finished_at: new Date().toISOString(),
        cancel_reason: "scan_cancel", cancel_message: "Lượt quét đã bị hủy bởi Super Admin.",
      },
    }).eq("id", runId);
    if (cancelWriteError) return json(500, { error: "Không ghi được trạng thái hủy lượt quét; hãy thử lại." });
    return json(200, { status: "cancelled", scan_state: "cancelled", run_id: runId });
  }

  const { data: run, error: runError } = await service
    .from("platform_self_heal_runs").select("id,status,mode,details").eq("id", runId).maybeSingle();
  if (runError || !run) return json(404, { error: "Không tìm thấy yêu cầu bảo trì." });
  return await scanAndDispatch(service, runId, run as Record<string, unknown>);
}

Deno.serve(async (req) => {
  const response = await handleRequest(req);
  const origin = req.headers.get("origin");
  if (!isAllowedAdminOrigin(origin)) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin!);
  headers.set("Vary", "Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
});
