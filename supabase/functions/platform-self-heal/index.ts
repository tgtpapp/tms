import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";
import { compareScanFindings, scanFileLimit, scanTextFile, selectScanFiles, summarizeFindings, type ScanDepth, type ScanFinding, type OwnershipRule } from "./scanner.ts";
import {
  collectCancellableWorkerIds,
  emergencyStopRequestStatuses,
  isCancelResponseAccepted,
  isVerifiedTerminalWorkflowRun,
  isTrustedWorkerClaims,
  SELF_HEAL_AUDIENCE,
  SELF_HEAL_ISSUER,
  SELF_HEAL_REPO,
  SELF_HEAL_WORKFLOWS,
  type OidcClaims,
} from "./self_heal_logic.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GITHUB_TOKEN = Deno.env.get("GITHUB_AGENT_TOKEN") ?? Deno.env.get("GITHUB_TOKEN") ?? "";
const REPO = SELF_HEAL_REPO;
const [WORKFLOW, MAIN_WORKFLOW] = SELF_HEAL_WORKFLOWS;
const TIME_ZONE = "Asia/Ho_Chi_Minh";
const GITHUB_OIDC_JWKS = createRemoteJWKSet(
  new URL("https://token.actions.githubusercontent.com/.well-known/jwks"),
);
async function isTrustedSelfHealWorker(token: string): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, GITHUB_OIDC_JWKS, {
      issuer: SELF_HEAL_ISSUER,
      audience: SELF_HEAL_AUDIENCE,
    });
    return isTrustedWorkerClaims(payload as OidcClaims, "tms-self-heal-worker.yml");
  } catch {
    return false;
  }
}
async function isTrustedMainSelfHealWorker(token: string): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, GITHUB_OIDC_JWKS, {
      issuer: SELF_HEAL_ISSUER,
      audience: SELF_HEAL_AUDIENCE,
    });
    return isTrustedWorkerClaims(payload as OidcClaims, "tms-main-self-heal.yml");
  } catch {
    return false;
  }
}
const CORS = {
  "Access-Control-Allow-Origin": "https://tmsadmin.pages.dev",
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
type GhWorkflowRun = {
  id: number;
  display_title?: string;
  status?: string;
  conclusion?: string | null;
  html_url?: string;
};
async function fetchWorkflowRuns(workflow: string): Promise<{ ok: boolean; runs: GhWorkflowRun[] }> {
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${workflow}/runs?event=workflow_dispatch&per_page=100`, { headers: ghHeaders });
    if (!response.ok) return { ok: false, runs: [] };
    const payload = await response.json() as { workflow_runs?: GhWorkflowRun[] };
    return { ok: true, runs: payload.workflow_runs ?? [] };
  } catch {
    return { ok: false, runs: [] };
  }
}
async function cancelWorkflowRun(id: number): Promise<boolean> {
  try {
    const cancelResponse = await fetch(`https://api.github.com/repos/${REPO}/actions/runs/${id}/cancel`, { method: "POST", headers: ghHeaders });
    // HTTP 202 means the cancellation request was accepted, not that the
    // worker has finished. HTTP 409 is also ambiguous. Verify both via GET.
    if (!isCancelResponseAccepted(cancelResponse.status) && cancelResponse.status !== 409) return false;
    const statusResponse = await fetch(`https://api.github.com/repos/${REPO}/actions/runs/${id}`, { headers: ghHeaders });
    // If GitHub cannot be read or the run is still active, fail closed as BLOCKED.
    if (!statusResponse.ok) return false;
    const run = await statusResponse.json() as { status?: unknown; conclusion?: unknown };
    return isVerifiedTerminalWorkflowRun(run);
  } catch {
    return false;
  }
}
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
  const complete = !treePayload.truncated && !selection.truncated && selection.unownedSourceFiles === 0 && selection.oversizedSourceFiles === 0 && failedFiles === 0 && dependencyAdvisories.status === "available" && ciResultVerified;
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

  const candidates: Array<{ name: string; sha: string; ciRunId: string }> = [];
  for (let page = 1; page <= 5 && candidates.length < 3; page++) {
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
        if (candidates.length >= 3) break;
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

  const dispatched: Array<{ branch: string; ci_run_id: string }> = [];
  for (const candidate of candidates) {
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
        inputs: { run_id: runId, source_branch: candidate.name, source_sha: candidate.sha, ci_run_id: candidate.ciRunId },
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Chỉ cho phép POST." });
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY || !GITHUB_TOKEN) {
    return json(503, { error: "Thiếu cấu hình Supabase hoặc GITHUB_AGENT_TOKEN trong Edge Function Secrets." });
  }

  const body = await req.json().catch(() => null) as { run_id?: unknown; action?: unknown; depth?: unknown } | null;
  const action = body?.action === "cron" ? "cron" : body?.action === "main_worker_claim" ? "main_worker_claim" : body?.action === "worker_claim" ? "worker_claim" : body?.action === "stop" ? "stop" : body?.action === "status" ? "status" : body?.action === "scan" ? "scan" : "dispatch";
  const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

  if (action === "main_worker_claim") {
    const authorization = req.headers.get("Authorization") ?? "";
    const oidcToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
    if (!oidcToken || !await isTrustedMainSelfHealWorker(oidcToken)) {
      return json(401, { error: "GitHub Actions main self-heal OIDC identity không hợp lệ; từ chối worker." });
    }
    const { data: settings, error: settingsError } = await service
      .from("platform_self_heal_settings").select("stop_requested").eq("id", true).maybeSingle();
    if (settingsError || !settings) {
      return json(503, { error: "Không xác minh được Emergency Stop; từ chối fail-closed." });
    }
    if (settings.stop_requested) {
      return json(409, { error: "Emergency Stop đang bật; từ chối main self-heal worker." });
    }
    return json(200, { claimed: true, emergency_stop: false });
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

  const runId = typeof body?.run_id === "string" ? body.run_id : "";
  if (action !== "stop" && !isUuid(runId)) return json(400, { error: "Mã yêu cầu không hợp lệ." });

  if (action === "stop") {
    // Block new dispatch first: set the durable stop flag before any GitHub
    // cancellation attempt, so scanAndDispatch/stopReason refuse new work
    // even while existing workers are still being cancelled.
    const { error: blockError } = await service
      .from("platform_self_heal_settings").update({ stop_requested: true }).eq("id", true);
    if (blockError) {
      return json(502, { stopped: false, blocked: true, error: "Không khóa được dispatch mới khi dừng khẩn cấp; chưa dừng worker nào." });
    }
    const { data: activeRequests, error: activeError } = await service
      .from("platform_self_heal_runs").select("id,details")
      .in("status", [...emergencyStopRequestStatuses()])
      .order("requested_at", { ascending: false }).limit(100);
    if (activeError) return json(502, { stopped: false, blocked: true, error: "Không đọc được danh sách worker đang chạy; dispatch mới đã bị khóa nhưng chưa hủy được worker." });
    const [workerRunsResult, mainRunsResult] = await Promise.all([
      fetchWorkflowRuns(WORKFLOW),
      fetchWorkflowRuns(MAIN_WORKFLOW),
    ]);
    if (!workerRunsResult.ok || !mainRunsResult.ok) {
      return json(502, { stopped: false, blocked: true, error: "Không đọc được worker self-healing trên GitHub; dispatch mới đã bị khóa nhưng chưa hủy được worker." });
    }
    const cancelled: number[] = [];
    const failedIds: number[] = [];
    const cancelledByRequest = new Map<string, number[]>();
    const cancelIds = async (ids: number[]) => {
      const succeeded: number[] = [];
      for (const id of ids) {
        if (await cancelWorkflowRun(id)) {
          succeeded.push(id);
          cancelled.push(id);
        } else {
          failedIds.push(id);
        }
      }
      return succeeded;
    };
    // Main self-heal workers carry no platform run UUID in their title, so
    // every still-active main worker run is cancelled by Emergency Stop.
    await cancelIds(collectCancellableWorkerIds(mainRunsResult.runs));
    for (const request of activeRequests ?? []) {
      cancelledByRequest.set(
        request.id,
        await cancelIds(collectCancellableWorkerIds(workerRunsResult.runs, request.id)),
      );
    }
    if (failedIds.length) {
      // Never claim a successful stop when a worker could not be cancelled.
      return json(502, {
        stopped: false, blocked: true, cancelled_workers: cancelled.length, failed_worker_ids: failedIds,
        error: "Không hủy được một số worker self-healing; dừng khẩn cấp ở trạng thái BLOCKED, cần xử lý và thử dừng lại.",
      });
    }
    for (const request of activeRequests ?? []) {
      const { error: updateError } = await service.from("platform_self_heal_runs").update({
        status: "cancelled",
        details: {
          ...((request.details ?? {}) as Record<string, unknown>),
          emergency_stop: true,
          cancelled_worker_ids: cancelledByRequest.get(request.id) ?? [],
        },
      }).eq("id", request.id);
      if (updateError) {
        return json(502, { stopped: false, blocked: true, cancelled_workers: cancelled.length, error: "Đã hủy worker trên GitHub nhưng không ghi được trạng thái đã dừng; trạng thái BLOCKED." });
      }
    }
    return json(200, { stopped: true, blocked: false, cancelled_workers: cancelled.length });
  }

  if (action === "status") {
    const { data: existing, error: existingError } = await service
      .from("platform_self_heal_runs").select("id,status,details").eq("id", runId).maybeSingle();
    if (existingError || !existing) return json(404, { error: "Không tìm thấy yêu cầu bảo trì." });
    const [workerRunsResult, mainRunsResult] = await Promise.all([
      fetchWorkflowRuns(WORKFLOW),
      fetchWorkflowRuns(MAIN_WORKFLOW),
    ]);
    if (!workerRunsResult.ok || !mainRunsResult.ok) {
      return json(502, { stopped: false, blocked: true, error: "Không đọc được trạng thái worker trên GitHub." });
    }
    const matching = workerRunsResult.runs.filter((item) => item.display_title?.includes(runId));
    if (!matching.length) return json(200, { status: existing.status, found: false });
    const existingDetails = (existing.details ?? {}) as Record<string, unknown>;
    if (existing.status === "cancelled" || existingDetails.emergency_stop === true) {
      const workerIds = [
        ...collectCancellableWorkerIds(workerRunsResult.runs, runId),
        ...collectCancellableWorkerIds(mainRunsResult.runs),
      ];
      const failedIds: number[] = [];
      for (const workerId of workerIds) {
        if (!await cancelWorkflowRun(workerId)) failedIds.push(workerId);
      }
      if (failedIds.length) {
        return json(502, {
          status: "cancelled", found: true, emergency_stop: true, stopped: false, blocked: true, failed_worker_ids: failedIds,
          error: "Không hủy được một số worker self-healing còn sót; trạng thái BLOCKED, không coi như đã dừng hoàn toàn.",
        });
      }
      return json(200, { status: "cancelled", found: true, emergency_stop: true, stopped: true, blocked: false });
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
    const { error: statusUpdateError } = await service.from("platform_self_heal_runs").update({ status: finalStatus, details }).eq("id", runId);
    if (statusUpdateError) return json(502, { stopped: false, blocked: true, error: "Không ghi được trạng thái worker." });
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
      const scanResult = { ...scan, scan_id: runId, comparison };
      const afterScanStop = await stopReason(service, runId);
      const finalStatus = afterScanStop ? "cancelled" : scan.complete && !scan.blocking ? "success" : "failure";
      const details = {
        ...((scanRun.details ?? {}) as Record<string, unknown>),
        scan: scanResult,
        scan_state: afterScanStop ? "cancelled" : scan.result,
        scan_finished_at: new Date().toISOString(),
        ...(afterScanStop ? { cancel_message: afterScanStop } : {}),
      };
      await service.from("platform_self_heal_runs").update({ status: finalStatus, details }).eq("id", runId);
      return json(afterScanStop ? 409 : 200, { status: finalStatus, scan: scanResult });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Không thể hoàn tất lượt quét.";
      await service.from("platform_self_heal_runs").update({
        status: "failure",
        details: { ...((scanRun.details ?? {}) as Record<string, unknown>), scan_state: "failed", scan_error: message, scan_finished_at: new Date().toISOString() },
      }).eq("id", runId);
      return json(502, { error: message });
    }
  }

  const { data: run, error: runError } = await service
    .from("platform_self_heal_runs").select("id,status,mode,details").eq("id", runId).maybeSingle();
  if (runError || !run) return json(404, { error: "Không tìm thấy yêu cầu bảo trì." });
  return await scanAndDispatch(service, runId, run as Record<string, unknown>);
});
