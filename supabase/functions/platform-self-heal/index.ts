import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";
import { compareScanFindings, scanFileLimit, scanTextFile, selectScanFiles, summarizeFindings, type ScanDepth, type ScanFinding, type OwnershipRule } from "./scanner.ts";
import { buildOpenCodeTaskIssue, findLatestOpenCodeRun, isValidIssueNumber, mapOpenCodeRunStatus, OPENCODE_STATUS_PAGE_SIZE, validateOpenCodeDispatchInput, type WorkflowRunLite } from "./opencode-task.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GITHUB_TOKEN = Deno.env.get("GITHUB_AGENT_TOKEN") ?? Deno.env.get("GITHUB_TOKEN") ?? "";
const REPO = "tgtpapp/tms";
const WORKFLOW = "tms-self-heal-worker.yml";
const TIME_ZONE = "Asia/Ho_Chi_Minh";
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
      && payload.event_name === "workflow_run"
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
async function runRepositoryScan(depth: ScanDepth) {
  const refResponse = await fetch(`https://api.github.com/repos/${REPO}/git/ref/heads/main`, { headers: ghHeaders });
  if (!refResponse.ok) throw new Error(`Không đọc được commit main để quét (HTTP ${refResponse.status}).`);
  const refPayload = await refResponse.json() as { object?: { sha?: string } };
  const commitSha = refPayload.object?.sha ?? "";
  if (!/^[0-9a-f]{40}$/i.test(commitSha)) throw new Error("GitHub trả commit SHA không hợp lệ.");

  const [treeResponse, ownershipResponse, dependencyResponse, ciResponse] = await Promise.all([
    fetch(`https://api.github.com/repos/${REPO}/git/trees/${commitSha}?recursive=1`, { headers: ghHeaders }),
    fetch(`https://api.github.com/repos/${REPO}/contents/.github/module-ownership.json?ref=${commitSha}`, { headers: ghHeaders }),
    fetch(`https://api.github.com/repos/${REPO}/dependabot/alerts?state=open&per_page=100`, { headers: ghHeaders }),
    fetch(`https://api.github.com/repos/${REPO}/actions/workflows/ci.yml/runs?branch=main&per_page=1`, { headers: ghHeaders }),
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

  const treeFiles = (treePayload.tree ?? []).filter(item => item.type === "blob")
    .map(item => ({ path: item.path, sha: item.sha, size: item.size }));
  const limit = scanFileLimit(depth);
  const selection = selectScanFiles(treeFiles, manifest.rules, limit);
  const findings: ScanFinding[] = [];
  let scannedFiles = 0;
  let failedFiles = 0;
  let cursor = 0;
  const workers = Array.from({ length: 6 }, async () => {
    while (cursor < selection.files.length) {
      const file = selection.files[cursor++];
      const response = await fetch(`https://api.github.com/repos/${REPO}/git/blobs/${file.sha}`, { headers: ghHeaders });
      if (!response.ok) {
        failedFiles++;
        continue;
      }
      const blob = await response.json() as { content?: string; encoding?: string };
      if (blob.encoding !== "base64" || !blob.content) {
        failedFiles++;
        continue;
      }
      try {
        const bytes = Uint8Array.from(atob(blob.content.replace(/\s/g, "")), char => char.charCodeAt(0));
        const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        findings.push(...scanTextFile(file.path, source, depth));
        scannedFiles++;
      } catch {
        failedFiles++;
      }
    }
  });
  await Promise.all(workers);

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

  const severityOrder: Record<ScanFinding["severity"], number> = { critical: 0, high: 1, medium: 2 };
  findings.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity] || a.path.localeCompare(b.path) || a.line - b.line);
  const summary = summarizeFindings(findings);
  const ciResultVerified = latestCi.status === "completed" && ["success", "failure"].includes(latestCi.conclusion ?? "");
  // `complete` reflects scan *coverage* only: did we read every eligible source file?
  // It must NOT depend on main CI state or Dependabot readability (external token perms),
  // otherwise a healthy diagnostic scan is wrongly reported as partial/incomplete.
  // Those signals stay available in `coverage`/`latest_main_ci`/`dependency_advisories`.
  const complete = !treePayload.truncated && !selection.truncated && selection.unownedSourceFiles === 0 && selection.oversizedSourceFiles === 0 && failedFiles === 0;
  const dependencyBlocking = dependencyAdvisories.status === "available" && (dependencyAdvisories.critical + dependencyAdvisories.high) > 0;
  const ciBlocking = latestCi.status === "completed" && latestCi.conclusion === "failure";
  return {
    version: 1,
    depth,
    scanned_at: new Date().toISOString(),
    commit_sha: commitSha,
    source_ref: "main",
    scope: "repository-source-excluding-M07",
    coverage: {
      source_files_scanned: scannedFiles,
      source_files_eligible: selection.totalEligible,
      unowned_source_files: selection.unownedSourceFiles,
      oversized_source_files: selection.oversizedSourceFiles,
      source_files_limit: limit,
      tree_truncated: Boolean(treePayload.truncated),
      selection_truncated: selection.truncated,
      failed_file_reads: failedFiles,
      dependency_advisories: dependencyAdvisories.status,
      ci_result_verified: ciResultVerified,
      runtime_health: "not_scanned_production_boundary",
    },
    dependency_advisories: dependencyAdvisories,
    latest_main_ci: latestCi,
    findings,
    summary,
    complete,
    blocking: summary.critical > 0 || summary.high > 0 || dependencyBlocking || ciBlocking,
    result: !complete ? "partial" : summary.critical + summary.high > 0 || dependencyBlocking || ciBlocking ? "issues_found" : "no_blocking_findings",
  };
}

const excluded = (name: string) =>
  name === "main" || /^(release|production|prod|hotfix)(\/|-|$)/i.test(name) ||
  /^(dependabot|renovate)\//i.test(name) || name.startsWith("ai/self-heal-");
const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

function localScheduleParts(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
    weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map((part) => [part.type, part.value]));
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: weekdayMap[parts.weekday] ?? -1,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

function isWithinWindow(startValue: string, endValue: string, minutes: number) {
  const parse = (value: string) => {
    const [hours, mins] = value.slice(0, 5).split(":").map(Number);
    return hours * 60 + mins;
  };
  const start = parse(startValue);
  const end = parse(endValue);
  if (start === end) return true;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

async function stopReason(service: ReturnType<typeof createClient<any>>, runId: string) {
  const [{ data: settings, error: settingsError }, { data: currentRun, error: runError }] = await Promise.all([
    service.from("platform_self_heal_settings").select("stop_requested").eq("id", true).maybeSingle(),
    service.from("platform_self_heal_runs").select("status").eq("id", runId).maybeSingle(),
  ]);
  if (settingsError || runError || !currentRun) return "Không xác minh được trạng thái dừng; từ chối dispatch an toàn.";
  if (settings?.stop_requested || currentRun.status === "cancelled") return "Dừng khẩn cấp đã được yêu cầu.";
  if (!["queued", "dispatching", "running"].includes(currentRun.status)) return "Yêu cầu không còn ở trạng thái hoạt động.";
  return null;
}

async function scanAndDispatch(service: ReturnType<typeof createClient<any>>, runId: string, run: Record<string, unknown>) {
  const initialStopReason = await stopReason(service, runId);
  if (initialStopReason) {
    await service.from("platform_self_heal_runs").update({
      status: "cancelled",
      details: { ...((run.details ?? {}) as Record<string, unknown>), cancel_reason: "emergency_stop", cancel_message: initialStopReason },
    }).eq("id", runId).eq("status", "queued");
    return json(409, { error: initialStopReason });
  }

  // Read configurable safety limits and the repair scope chosen by the Super Admin.
  const { data: cfg } = await service
    .from("platform_self_heal_settings")
    .select("max_repair_rounds,max_run_minutes,max_concurrent_branches,repair_scope")
    .eq("id", true).maybeSingle();
  const maxRepairRounds = Number(cfg?.max_repair_rounds ?? 3);
  const maxRunMinutes = Number(cfg?.max_run_minutes ?? 30);
  const maxConcurrentBranches = Number(cfg?.max_concurrent_branches ?? 3);
  const repairScope = (cfg?.repair_scope as string) ?? "source_ci";

  // Scope gate: source_only means diagnostic-only, never dispatch a code-repair worker.
  if (repairScope === "source_only") {
    await service.from("platform_self_heal_runs").update({
      status: "success",
      details: {
        ...((run.details ?? {}) as Record<string, unknown>),
        result: "source_only_scope_no_dispatch",
        scanned_at: new Date().toISOString(),
        note: "Phạm vi chỉ quét mã nguồn (source_only); không giao sửa CI.",
      },
    }).eq("id", runId).eq("status", "queued");
    return json(200, { accepted: true, dispatched: 0, message: "Phạm vi hiện tại chỉ cho quét mã nguồn (source_only); không giao sửa CI." });
  }

  const candidates: Array<{ name: string; sha: string; ciRunId: string }> = [];
  for (let page = 1; page <= 5 && candidates.length < maxConcurrentBranches; page++) {
    const branchesResponse = await fetch(`https://api.github.com/repos/${REPO}/branches?per_page=100&page=${page}`, { headers: ghHeaders });
    if (!branchesResponse.ok) return json(502, { error: `Không đọc được danh sách nhánh GitHub (HTTP ${branchesResponse.status}).` });
    const branches = await branchesResponse.json() as Array<{ name: string; protected: boolean; commit: { sha: string } }>;
    for (const branch of branches) {
      if (excluded(branch.name) || branch.protected) continue;
      const runsResponse = await fetch(
        `https://api.github.com/repos/${REPO}/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(branch.name)}&per_page=1`,
        { headers: ghHeaders },
      );
      if (!runsResponse.ok) continue;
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
      }).eq("id", runId).eq("status", "queued");
      return json(409, { error: beforeFinishStopReason });
    }
    await service.from("platform_self_heal_runs").update({
      status: "success",
      details: { ...((run.details ?? {}) as Record<string, unknown>), result: "no_failed_branch_ci", scanned_at: new Date().toISOString() },
    }).eq("id", runId).eq("status", "queued");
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
  const activeWorkerRuns = await readActiveWorkflowRuns(WORKFLOW);
  if (activeWorkerRuns === null) {
    await service.from("platform_self_heal_runs").update({
      status: "failure",
      details: { ...((run.details ?? {}) as Record<string, unknown>), error: "Không đọc được trạng thái worker tự sửa; từ chối dispatch (fail-closed)." },
    }).eq("id", runId).eq("status", "dispatching");
    return json(502, { error: "Không đọc được trạng thái worker tự sửa; từ chối dispatch (fail-closed)." });
  }
  const activeBranches = new Set(activeWorkerRuns
    .map(workerRun => /^Self-heal (.+) · \d+$/.exec(workerRun.display_title ?? "")?.[1])
    .filter((branch): branch is string => Boolean(branch)));
  const availableSlots = Math.max(0, maxConcurrentBranches - activeWorkerRuns.length);
  if (availableSlots === 0) {
    await service.from("platform_self_heal_runs").update({
      status: "success",
      details: {
        ...((run.details ?? {}) as Record<string, unknown>),
        result: "branch_worker_concurrency_cap",
        active_branch_workers: activeWorkerRuns.length,
        max_concurrent_branches: maxConcurrentBranches,
        note: "Đã đạt giới hạn số nhánh sửa đồng thời; thử lại sau khi worker hiện tại hoàn tất.",
      },
    }).eq("id", runId).eq("status", "dispatching");
    return json(200, { accepted: true, dispatched: 0, message: `Đã đạt giới hạn ${maxConcurrentBranches} nhánh sửa đồng thời (${activeWorkerRuns.length} worker đang chạy).` });
  }
  const candidatesToDispatch = candidates.filter(candidate => !activeBranches.has(candidate.name)).slice(0, availableSlots);
  if (!candidatesToDispatch.length) {
    await service.from("platform_self_heal_runs").update({
      status: "success",
      details: {
        ...((run.details ?? {}) as Record<string, unknown>),
        result: "branches_already_being_repaired",
        active_branch_workers: activeWorkerRuns.length,
        note: "Các nhánh lỗi đã có worker tự sửa đang chạy; không dispatch trùng.",
      },
    }).eq("id", runId).eq("status", "dispatching");
    return json(200, { accepted: true, dispatched: 0, message: "Các nhánh lỗi đã có worker tự sửa đang chạy; không dispatch trùng." });
  }

  const dispatched: Array<{ branch: string; ci_run_id: string }> = [];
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
      }).eq("id", runId).eq("status", "queued");
      return json(409, { error: dispatchStopReason, dispatched });
    }
    const response = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: "POST",
      headers: { ...ghHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        ref: "main",
        inputs: {
          run_id: runId,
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
      await service.from("platform_self_heal_runs").update({
        status: "failure",
        details: { error: `GitHub dispatch HTTP ${response.status}`, detail, dispatched },
      }).eq("id", runId).in("status", ["dispatching", "running"]);
      return json(502, { error: "GitHub không nhận được lệnh bảo trì.", detail, dispatched });
    }
    dispatched.push({ branch: candidate.name, ci_run_id: candidate.ciRunId });
  }
  const finalStopReason = await stopReason(service, runId);
  if (finalStopReason) {
    await service.from("platform_self_heal_runs").update({
      status: "cancelled",
      details: { ...((run.details ?? {}) as Record<string, unknown>), cancel_reason: "emergency_stop", cancel_message: finalStopReason, branches: dispatched },
    }).eq("id", runId).eq("status", "queued");
    return json(409, { error: finalStopReason, dispatched });
  }
  await service.from("platform_self_heal_runs").update({
    status: "running",
    details: { ...((run.details ?? {}) as Record<string, unknown>), branches: dispatched, dispatched_at: new Date().toISOString(), note: "Worker tạo Draft PR; không tự merge." },
  }).eq("id", runId).in("status", ["dispatching", "running"]);
  return json(202, { accepted: true, dispatched: dispatched.length, branches: dispatched });
}

const OPENCODE_WORKFLOW_FILE = "opencode-issue-agent.yml";
const OPENCODE_OWNER_LOGIN = "tgtpapp";

// Đọc các run đang hoạt động (pre-queue → in_progress) của một workflow; null nếu không đọc được (fail-closed).
async function readActiveWorkflowRuns(workflowFile: string): Promise<Array<{ id: number; display_title?: string }> | null> {
  const runs: Array<{ id: number; display_title?: string }> = [];
  // "requested"/"waiting" are pre-queue states GitHub reports while a run holds a
  // concurrency slot or awaits approval — counting only queued/in_progress would
  // under-count active runs and let the cap be exceeded.
  for (const status of ["requested", "waiting", "queued", "in_progress"]) {
    const response = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${workflowFile}/runs?status=${status}&per_page=100`, { headers: ghHeaders });
    if (!response.ok) return null;
    const payload = await response.json() as { workflow_runs?: Array<{ id: number; display_title?: string }> };
    runs.push(...(payload.workflow_runs ?? []));
  }
  return runs;
}

async function countActiveOpenCodeRuns(): Promise<number | null> {
  const runs = await readActiveWorkflowRuns(OPENCODE_WORKFLOW_FILE);
  return runs === null ? null : runs.length;
}

async function dispatchOpenCodeTask(body: { module?: unknown; prompt?: unknown } | null, service: ReturnType<typeof createClient<any>>) {
  const input = validateOpenCodeDispatchInput(body);
  if (!input.ok) return json(input.status, { error: input.error });

  const { data: settings, error: settingsError } = await service
    .from("platform_self_heal_settings").select("stop_requested").eq("id", true).maybeSingle();
  if (settingsError || !settings) return json(503, { error: "Không xác minh được Emergency Stop; từ chối giao việc (fail-closed)." });
  if (settings.stop_requested) return json(409, { error: "Emergency Stop đang bật; không giao việc OpenCode mới." });

  const identityResponse = await fetch("https://api.github.com/user", { headers: ghHeaders });
  if (!identityResponse.ok) return json(502, { error: "Không xác minh được danh tính GitHub của token giao việc." });
  const identity = await identityResponse.json() as { login?: string };
  if (identity.login !== OPENCODE_OWNER_LOGIN) return json(403, { error: "Token GitHub không thuộc owner tgtpapp; từ chối giao việc." });

  const activeRuns = await countActiveOpenCodeRuns();
  if (activeRuns === null) return json(502, { error: "Không đọc được trạng thái workflow OpenCode; từ chối giao việc (fail-closed)." });
  const { data: ocCfg } = await service
    .from("platform_self_heal_settings").select("max_concurrent_opencode_runs").eq("id", true).maybeSingle();
  const maxOpenCodeRuns = Number(ocCfg?.max_concurrent_opencode_runs ?? 1);
  if (activeRuns >= maxOpenCodeRuns) {
    return json(409, { error: `Đã đạt giới hạn ${maxOpenCodeRuns} nhiệm vụ OpenCode đồng thời; chờ hoàn tất trước khi giao việc mới.` });
  }

  const taskId = crypto.randomUUID();
  const issueDraft = buildOpenCodeTaskIssue(taskId, input.prompt);
  const issueResponse = await fetch(`https://api.github.com/repos/${REPO}/issues`, {
    method: "POST",
    headers: { ...ghHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ title: issueDraft.title, body: issueDraft.body }),
  });
  if (!issueResponse.ok) {
    const detail = await issueResponse.text();
    return json(502, { error: `Không tạo được task Issue cho OpenCode (HTTP ${issueResponse.status}).`, detail: detail.slice(0, 500) });
  }
  const issue = await issueResponse.json() as { number?: number; html_url?: string; user?: { login?: string } };
  if (!isValidIssueNumber(issue.number) || issue.user?.login !== OPENCODE_OWNER_LOGIN) {
    return json(502, { error: "Task Issue không được xác nhận là do owner tgtpapp tạo; đã từ chối dispatch.", issue_number: issue.number ?? null });
  }

  const dispatchResponse = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${OPENCODE_WORKFLOW_FILE}/dispatches`, {
    method: "POST",
    headers: { ...ghHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ ref: "main", inputs: { issue_number: String(issue.number), task_scope: "SA05" } }),
  });
  if (dispatchResponse.status !== 204) {
    // Đóng Issue mồ côi để không còn nhiệm vụ mở chờ người khác kích hoạt thủ công.
    await fetch(`https://api.github.com/repos/${REPO}/issues/${issue.number}`, {
      method: "PATCH",
      headers: { ...ghHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ state: "closed", state_reason: "not_planned" }),
    }).catch(() => undefined);
    const detail = await dispatchResponse.text();
    return json(502, { error: `Chưa kích hoạt được workflow OpenCode (HTTP ${dispatchResponse.status}); Issue #${issue.number} đã được đóng.`, detail: detail.slice(0, 500) });
  }
  return json(202, { accepted: true, status: "queued", task_id: taskId, issue_number: issue.number, issue_url: issue.html_url });
}

async function readOpenCodeTaskStatus(body: { issue_number?: unknown } | null) {
  const issueNumber = typeof body?.issue_number === "number" ? body.issue_number : Number(body?.issue_number);
  if (!isValidIssueNumber(issueNumber)) return json(400, { error: "Issue number không hợp lệ." });
  let lookupFailedStatus: number | null = null;
  const lookup = await findLatestOpenCodeRun<WorkflowRunLite>(async (page) => {
    const response = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${OPENCODE_WORKFLOW_FILE}/runs?event=workflow_dispatch&per_page=${OPENCODE_STATUS_PAGE_SIZE}&page=${page}`, { headers: ghHeaders });
    if (!response.ok) { lookupFailedStatus = response.status; return { ok: false }; }
    const payload = await response.json() as { workflow_runs?: WorkflowRunLite[] };
    return { ok: true, runs: payload.workflow_runs ?? [] };
  }, issueNumber);
  if (!lookup.ok) return json(502, { error: `Không đọc được trạng thái OpenCode (HTTP ${lookupFailedStatus ?? "lỗi mạng"}).` });
  const latest = lookup.run;
  if (!latest) return json(200, { found: false, status: "queued", issue_number: issueNumber });
  return json(200, {
    found: true,
    status: mapOpenCodeRunStatus(latest),
    issue_number: issueNumber,
    workflow_run_id: latest.id,
    workflow_url: latest.html_url,
    conclusion: latest.conclusion ?? null,
  });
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

  const body = await req.json().catch(() => null) as { run_id?: unknown; action?: unknown; depth?: unknown; module?: unknown; prompt?: unknown; issue_number?: unknown } | null;
  const action = body?.action === "cron" ? "cron" : body?.action === "main_worker_claim_v2" ? "main_worker_claim_v2" : body?.action === "main_worker_claim" ? "main_worker_claim" : body?.action === "ci_worker_claim" ? "ci_worker_claim" : body?.action === "worker_claim" ? "worker_claim" : body?.action === "stop" ? "stop" : body?.action === "status" ? "status" : body?.action === "scan" ? "scan" : body?.action === "opencode_dispatch" ? "opencode_dispatch" : body?.action === "opencode_status" ? "opencode_status" : "dispatch";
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
    const { data: settings, error: settingsError } = await service
      .from("platform_self_heal_settings")
      .select("enabled,stop_requested,schedule_mode,start_time,end_time,weekdays,date_from,date_to,selected_dates")
      .eq("id", true).maybeSingle();
    if (settingsError) return json(500, { error: "Không đọc được lịch bảo trì." });
    if (!settings?.enabled || settings.stop_requested) return json(200, { skipped: true, reason: "disabled_or_stopped" });

    const local = localScheduleParts();
    const selectedDates = (settings.selected_dates ?? []) as string[];
    const selectedToday = selectedDates.includes(local.date);
    const dateRangeToday = Boolean(settings.date_from && settings.date_to && settings.date_from <= local.date && local.date <= settings.date_to);
    const recurringToday = ((settings.weekdays ?? []) as number[]).includes(local.weekday);
    const dayAllowed = settings.schedule_mode === "manual" ? selectedToday
      : settings.schedule_mode === "recurring" ? recurringToday || selectedToday
      : dateRangeToday || selectedToday;
    if (!dayAllowed || !isWithinWindow(settings.start_time, settings.end_time, local.minutes)) {
      return json(200, { skipped: true, reason: "outside_schedule", local_date: local.date });
    }

    // One scan per scheduler slot (5-minute cadence), not one scan per calendar day.
    // This prevents overlapping cron invocations while allowing recurring scans all night.
    const slotMinute = Math.floor(local.minutes / 5) * 5;
    const scheduledSlot = `${local.date}T${String(Math.floor(slotMinute / 60)).padStart(2, "0")}:${String(slotMinute % 60).padStart(2, "0")}:00+07:00`;
    const { data: existing, error: existingError } = await service.from("platform_self_heal_runs")
      .select("id,status").eq("mode", "scheduled").contains("details", { scheduled_slot: scheduledSlot })
      .limit(1);
    if (existingError) return json(500, { error: "Không kiểm tra được chu kỳ bảo trì hiện tại." });
    if (existing?.length) return json(200, { skipped: true, reason: "already_ran_this_slot", run_id: existing[0].id });

    const { data: created, error: createError } = await service.from("platform_self_heal_runs")
      .insert({ mode: "scheduled", status: "queued", details: { scheduled_date: local.date, scheduled_slot: scheduledSlot, timezone: TIME_ZONE } })
      .select("id,status,mode,details").single();
    if (createError?.code === "23505") {
      return json(200, { skipped: true, reason: "already_ran_this_slot" });
    }
    if (createError || !created) return json(500, { error: "Không tạo được yêu cầu bảo trì theo lịch." });
    return await scanAndDispatch(service, created.id, created as Record<string, unknown>);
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

  if (action === "opencode_dispatch") return await dispatchOpenCodeTask(body, service);
  if (action === "opencode_status") return await readOpenCodeTaskStatus(body);

  const runId = typeof body?.run_id === "string" ? body.run_id : "";
  if (action !== "stop" && !isUuid(runId)) return json(400, { error: "Mã yêu cầu không hợp lệ." });

  if (action === "stop") {
    const { data: activeRequests, error: activeError } = await service
      .from("platform_self_heal_runs").select("id,details").in("status", ["running", "cancelled"])
      .order("requested_at", { ascending: false }).limit(100);
    if (activeError) return json(500, { error: "Không đọc được danh sách worker đang chạy." });
    const runsResponse = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=100`, { headers: ghHeaders });
    if (!runsResponse.ok) return json(502, { error: `Không đọc được worker để dừng (HTTP ${runsResponse.status}).` });
    const payload = await runsResponse.json() as { workflow_runs?: Array<{ id: number; display_title?: string; status?: string }> };
    const cancelled: number[] = [];
    for (const request of activeRequests ?? []) {
      const matches = (payload.workflow_runs ?? []).filter((item) => item.display_title?.includes(request.id) && item.status !== "completed");
      for (const worker of matches) {
        const response = await fetch(`https://api.github.com/repos/${REPO}/actions/runs/${worker.id}/cancel`, { method: "POST", headers: ghHeaders });
        if (response.status === 202 || response.status === 409) cancelled.push(worker.id);
      }
      await service.from("platform_self_heal_runs").update({
        status: "cancelled",
        details: { ...((request.details ?? {}) as Record<string, unknown>), emergency_stop: true, cancelled_worker_ids: cancelled },
      }).eq("id", request.id);
    }
    return json(200, { stopped: true, cancelled_workers: cancelled.length });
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
      if (["success", "failure", "cancelled", "partial", "issues_found", "no_blocking_findings"].includes(scanState)) {
        return json(200, { status: existing.status, found: true, source_scan: true, scan_state: scanState });
      }
      const startedAt = Date.parse(String(sourceScanDetails.scan_started_at ?? ""));
      const staleAfterMs = 3 * 60 * 1000;
      if (scanState === "running" && Number.isFinite(startedAt) && Date.now() - startedAt > staleAfterMs) {
        const finishedAt = new Date().toISOString();
        const scanError = "Quét mã nguồn vượt quá thời hạn xử lý; lượt quét được đánh dấu thất bại để tránh trạng thái running vô thời hạn.";
        const details = { ...sourceScanDetails, scan_state: "failure", scan_finished_at: finishedAt, scan_error: scanError };
        const { error: updateError } = await service.from("platform_self_heal_runs")
          .update({ status: "failure", details }).eq("id", runId).eq("status", "running");
        if (updateError) return json(500, { error: "Không thể cập nhật trạng thái lượt quét quá hạn." });
        return json(200, { status: "failure", found: true, source_scan: true, scan_state: "failure", error: scanError });
      }
      return json(200, { status: existing.status, found: true, source_scan: true, scan_state: scanState });
    }

    const runsResponse = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=100`, { headers: ghHeaders });
    if (!runsResponse.ok) return json(502, { error: `Không đọc được trạng thái worker (HTTP ${runsResponse.status}).` });
    const payload = await runsResponse.json() as { workflow_runs?: Array<{ id: number; display_title?: string; status?: string; conclusion?: string | null; html_url?: string }> };
    const matching = (payload.workflow_runs ?? []).filter((item) => item.display_title?.includes(runId));
    if (!matching.length) return json(200, { status: existing.status, found: false });
    const existingDetails = (existing.details ?? {}) as Record<string, unknown>;
    if (existing.status === "cancelled" || existingDetails.emergency_stop === true) {
      const activeWorkers = matching.filter((item) => item.status !== "completed");
      for (const worker of activeWorkers) {
        await fetch(`https://api.github.com/repos/${REPO}/actions/runs/${(worker as { id?: number }).id}/cancel`, { method: "POST", headers: ghHeaders });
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
    await service.from("platform_self_heal_runs").update({ status: finalStatus, details }).eq("id", runId);
    return json(200, { status: finalStatus, found: true, worker_runs: details.worker_runs });
  }

  if (action === "scan") {
    const depth: ScanDepth = body?.depth === "deep" ? "deep" : "quick";
    const { data: scanRun, error: scanRunError } = await service
      .from("platform_self_heal_runs").select("id,status,details").eq("id", runId).maybeSingle();
    if (scanRunError || !scanRun) return json(404, { error: "Không tìm thấy yêu cầu quét." });
    const beforeScanStop = await stopReason(service, runId);
    if (beforeScanStop) return json(409, { error: beforeScanStop });
    await service.from("platform_self_heal_runs").update({
      status: "running",
      details: { ...((scanRun.details ?? {}) as Record<string, unknown>), scan_state: "running", scan_depth: depth, scan_started_at: new Date().toISOString() },
    }).eq("id", runId).in("status", ["queued", "running"]);
    try {
      const scan = await runRepositoryScan(depth);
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
      // Structured, per-gate acceptance record for this scan (CLAUDE.md §20.6.7).
      // Gates separate the scan's own findings from external signals (main CI,
      // Dependabot) so every FAIL is attributable to exactly one source.
      const mainCiBlocking = scan.latest_main_ci.status === "completed" && scan.latest_main_ci.conclusion === "failure";
      const dependencyBlocking = scan.dependency_advisories.status === "available" && (scan.dependency_advisories.critical + scan.dependency_advisories.high) > 0;
      const scanFindingsBlocking = scan.summary.critical + scan.summary.high > 0;
      const acceptance = {
        scope: "source_scan_read_only" as const,
        gates: {
          m07_excluded: "PASS" as const,
          secrets_redacted: "PASS" as const,
          coverage_complete: scan.complete ? ("PASS" as const) : ("FAIL" as const),
          main_ci_healthy: !mainCiBlocking ? ("PASS" as const) : ("FAIL" as const),
          dependency_advisories_clean: !dependencyBlocking ? ("PASS" as const) : ("FAIL" as const),
          blocking_findings: !scanFindingsBlocking ? ("PASS" as const) : ("FAIL" as const),
        },
        overall: scan.complete && !scan.blocking ? ("PASS" as const) : ("FAIL" as const),
      };
      const scanResult = { ...scan, scan_id: runId, comparison, acceptance };
      const afterScanStop = await stopReason(service, runId);
      // A finished scan with full coverage is a successful diagnostic even when it
      // reports findings — "issues_found" lives in scan_state/acceptance, not in the
      // run status. Only incomplete coverage makes the scan run itself fail.
      const finalStatus = afterScanStop ? "cancelled" : scan.complete ? "success" : "failure";
      const details = {
        ...((scanRun.details ?? {}) as Record<string, unknown>),
        scan: scanResult,
        acceptance,
        scan_state: afterScanStop ? "cancelled" : scan.result,
        scan_finished_at: new Date().toISOString(),
        ...(afterScanStop ? { cancel_message: afterScanStop } : {}),
      };
      await service.from("platform_self_heal_runs").update({ status: finalStatus, details }).eq("id", runId);
      return json(afterScanStop ? 409 : 200, { status: finalStatus, scan: scanResult });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Không thể hoàn tất lượt quét.";
      // Emergency Stop luôn thắng: nếu dừng khẩn cấp xảy ra trong lúc quét lỗi,
      // giữ trạng thái cancelled thay vì ghi đè bằng failure.
      const catchStopReason = await stopReason(service, runId);
      const cancelled = Boolean(catchStopReason);
      await service.from("platform_self_heal_runs").update({
        status: cancelled ? "cancelled" : "failure",
        details: {
          ...((scanRun.details ?? {}) as Record<string, unknown>),
          scan_state: cancelled ? "cancelled" : "failure",
          ...(cancelled ? { cancel_reason: "emergency_stop", cancel_message: catchStopReason } : { scan_error: message }),
          scan_finished_at: new Date().toISOString(),
        },
      }).eq("id", runId);
      return json(cancelled ? 409 : 502, cancelled ? { error: catchStopReason } : { error: message });
    }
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
