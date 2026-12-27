import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";
import { compareScanFindings, scanFileLimit, scanTextFile, selectScanFiles, summarizeFindings, type ScanDepth, type ScanFinding, type OwnershipRule } from "./scanner.ts";
import { buildModuleTaskIssue, decideModuleTaskDedup, findOpenDraftModuleTaskPullRequest, mapOpenCodeTaskStatus, validateModuleTaskInput, MODULE_TASK_KIND } from "./module-task.ts";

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
async function isTrustedSelfHealWorker(token: string): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, GITHUB_OIDC_JWKS, {
      issuer: "https://token.actions.githubusercontent.com",
      audience: "urn:tms:self-heal:worker",
    });
    return payload.repository === REPO
      && payload.ref === "refs/heads/main"
      && payload.sub === "repo:tgtpapp/tms:ref:refs/heads/main"
      && payload.event_name === "workflow_dispatch"
      && payload.workflow_ref === "tgtpapp/tms/.github/workflows/tms-self-heal-worker.yml@refs/heads/main";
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
    return payload.repository === REPO
      && payload.ref === "refs/heads/main"
      && payload.sub === "repo:tgtpapp/tms:ref:refs/heads/main"
      && payload.event_name === "workflow_dispatch"
      && payload.workflow_ref === "tgtpapp/tms/.github/workflows/tms-main-self-heal.yml@refs/heads/main";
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

// Manual OpenCode assignment from SA05. Reuses the issue-marker workflow
// (opencode-issue-agent.yml) strictly server-side: the GitHub token never
// reaches the browser, and the issue is only created after Super Admin auth,
// allowlist/length validation, emergency-stop and duplicate checks pass.
// That workflow only runs for issues opened by the repo owner account, so a
// non-owner token identity is reported as BLOCKED instead of a fake success.
async function dispatchModuleTask(
  service: ReturnType<typeof createClient<any>>,
  requesterId: string,
  body: { task_id?: unknown; module_code?: unknown; prompt?: unknown; depth?: unknown; branch_strategy?: unknown },
) {
  const validation = validateModuleTaskInput(body);
  if (!validation.ok) return json(400, { error: validation.error, code: "VALIDATION_FAILED" });
  const task = validation.value;

  const { data: settingsRow, error: settingsError } = await service
    .from("platform_self_heal_settings").select("stop_requested").eq("id", true).maybeSingle();
  if (settingsError || !settingsRow) {
    return json(503, { error: "Không xác minh được trạng thái dừng khẩn cấp; từ chối giao việc fail-closed.", code: "BLOCKED" });
  }
  if (settingsRow.stop_requested) {
    return json(409, { error: "Đang bật dừng khẩn cấp; không giao được việc cho OpenCode.", code: "BLOCKED" });
  }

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
      status: mapOpenCodeTaskStatus(existing.status, details),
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
  const markTerminal = async (moduleTaskStatus: "failed" | "blocked", message: string) => {
    await service.from("platform_self_heal_runs").update({
      status: "failure",
      details: { ...baseDetails, module_task_status: moduleTaskStatus, error: message },
    }).eq("id", runId);
  };

  const tokenResponse = await fetch("https://api.github.com/user", { headers: ghHeaders }).catch(() => null);
  const tokenLogin = tokenResponse?.ok
    ? ((await tokenResponse.json().catch(() => null)) as { login?: string } | null)?.login
    : undefined;
  if (tokenLogin !== "tgtpapp") {
    const message = "Token GitHub phía máy chủ không phải tài khoản chủ sở hữu nên workflow OpenCode theo issue sẽ không kích hoạt; task bị chặn và chưa được giao.";
    await markTerminal("blocked", message);
    return json(409, { error: message, code: "BLOCKED", run_id: runId, task_id: task.taskId });
  }

  // Final emergency-stop recheck immediately before creating the GitHub issue.
  const { data: finalSettings, error: finalSettingsError } = await service
    .from("platform_self_heal_settings").select("stop_requested").eq("id", true).maybeSingle();
  if (finalSettingsError || !finalSettings) {
    const message = "Không xác minh được trạng thái dừng khẩn cấp trước khi giao việc; task bị chặn và chưa được giao.";
    await markTerminal("blocked", message);
    return json(503, { error: message, code: "BLOCKED", run_id: runId, task_id: task.taskId });
  }
  if (finalSettings.stop_requested) {
    const message = "Dừng khẩn cấp đã bật trước khi giao việc; task bị chặn và chưa được giao.";
    await markTerminal("blocked", message);
    return json(409, { error: message, code: "BLOCKED", run_id: runId, task_id: task.taskId });
  }

  const issue = buildModuleTaskIssue(task, requesterId, new Date().toISOString());
  const issueResponse = await fetch(`https://api.github.com/repos/${REPO}/issues`, {
    method: "POST",
    headers: { ...ghHeaders, "Content-Type": "application/json" },
    body: JSON.stringify(issue),
  });
  if (issueResponse.status !== 201) {
    const detail = (await issueResponse.text()).slice(0, 300);
    const message = `GitHub không tạo được issue giao việc (HTTP ${issueResponse.status}).`;
    await markTerminal("failed", `${message} ${detail}`.trim());
    return json(502, { error: message, detail, code: "GITHUB_CREATE_FAILED", run_id: runId, task_id: task.taskId });
  }
  const issuePayload = await issueResponse.json().catch(() => null) as { number?: number; html_url?: string } | null;
  if (!issuePayload?.number || !issuePayload.html_url) {
    const message = "GitHub trả về issue không hợp lệ; không xác nhận được liên kết theo dõi.";
    await markTerminal("failed", message);
    return json(502, { error: message, code: "GITHUB_CREATE_FAILED", run_id: runId, task_id: task.taskId });
  }
  const { error: updateError } = await service.from("platform_self_heal_runs").update({
    details: {
      ...baseDetails,
      issue_number: issuePayload.number,
      issue_url: issuePayload.html_url,
      module_task_status: "queued",
    },
  }).eq("id", runId);
  if (updateError) {
    return json(502, {
      error: "Issue giao việc đã được tạo trên GitHub nhưng chưa ghi được liên kết vào SA05; hãy dùng liên kết trong phản hồi này để theo dõi.",
      code: "RECORDED_PARTIAL",
      run_id: runId,
      task_id: task.taskId,
      issue_number: issuePayload.number,
      issue_url: issuePayload.html_url,
    });
  }
  return json(201, {
    task_id: task.taskId,
    run_id: runId,
    issue_number: issuePayload.number,
    issue_url: issuePayload.html_url,
    status: "queued",
  });
}

// Evidence-based refresh for module tasks: Draft PR branch
// opencode/task-<issue> and the issue-agent workflow run are read from
// GitHub; nothing is inferred as running/done without that evidence.
async function refreshModuleTaskStatus(
  service: ReturnType<typeof createClient<any>>,
  runId: string,
) {
  const { data: run, error: runError } = await service
    .from("platform_self_heal_runs").select("id,status,details").eq("id", runId).maybeSingle();
  if (runError || !run) return json(404, { error: "Không tìm thấy yêu cầu bảo trì." });
  const details = ((run.details ?? {}) as Record<string, unknown>);
  if (details.kind !== MODULE_TASK_KIND) return json(404, { error: "Không tìm thấy task OpenCode theo module." });
  const currentStatus = mapOpenCodeTaskStatus(run.status, details);
  if (currentStatus === "failed") {
    return json(200, { status: currentStatus, run_id: runId, found: true });
  }
  const issueNumber = typeof details.issue_number === "number" ? details.issue_number : null;
  if (!issueNumber) return json(200, { status: currentStatus, run_id: runId, found: false });

  let sawGitHubEvidence = false;
  const prResponse = await fetch(
    `https://api.github.com/repos/${REPO}/pulls?state=all&head=${encodeURIComponent(`tgtpapp:opencode/task-${issueNumber}`)}&per_page=5`,
    { headers: ghHeaders },
  ).catch(() => null);
  if (prResponse?.ok) {
    sawGitHubEvidence = true;
    const pulls = await prResponse.json().catch(() => []) as Array<{ html_url?: unknown; state?: unknown; draft?: unknown }>;
    const draftPull = findOpenDraftModuleTaskPullRequest(pulls, issueNumber);
    if (draftPull) {
      const nextDetails = { ...details, draft_pr_url: draftPull.html_url, module_task_status: "draft_pr_ready", error: null };
      await service.from("platform_self_heal_runs").update({ status: "success", details: nextDetails }).eq("id", runId);
      return json(200, { status: "draft_pr_ready", run_id: runId, draft_pr_url: draftPull.html_url, found: true });
    }
    if (pulls.some((item) => typeof item.html_url === "string")) {
      const message = "PR task đã tồn tại nhưng không còn ở trạng thái Open + Draft; cần kiểm tra thủ công trước khi tiếp tục.";
      const nextDetails = { ...details, draft_pr_url: null, module_task_status: "blocked", error: message };
      await service.from("platform_self_heal_runs").update({ status: "failure", details: nextDetails }).eq("id", runId);
      return json(200, { status: "blocked", run_id: runId, found: true, error: message });
    }
  }

  const runsResponse = await fetch(
    `https://api.github.com/repos/${REPO}/actions/workflows/opencode-issue-agent.yml/runs?per_page=50`,
    { headers: ghHeaders },
  ).catch(() => null);
  if (runsResponse?.ok) {
    sawGitHubEvidence = true;
    const payload = await runsResponse.json().catch(() => null) as {
      workflow_runs?: Array<{ id: number; display_title?: string; name?: string; status?: string; conclusion?: string | null; html_url?: string }>;
    } | null;
    // display_title is "TMS AI Code Agent · <issueNumber>"; endsWith avoids
    // matching issue 571 when looking up issue 57.
    const marker = `· ${issueNumber}`;
    const matching = (payload?.workflow_runs ?? []).filter((item) =>
      (item.display_title ?? "").trimEnd().endsWith(marker) || (item.name ?? "").trimEnd().endsWith(marker));
    const latest = matching[0];
    if (latest) {
      if (latest.status && latest.status !== "completed") {
        const nextDetails = { ...details, draft_pr_url: null, module_task_status: "running", workflow_run_url: latest.html_url ?? null };
        await service.from("platform_self_heal_runs").update({ status: "running", details: nextDetails }).eq("id", runId);
        return json(200, { status: "running", run_id: runId, workflow_run_url: latest.html_url ?? null, found: true });
      }
      if (latest.conclusion === "success") {
        const message = "Workflow OpenCode đã hoàn tất nhưng chưa tìm thấy Draft PR; task bị chặn vì thiếu bằng chứng kết quả.";
        const nextDetails = { ...details, module_task_status: "blocked", error: message, workflow_run_url: latest.html_url ?? null };
        await service.from("platform_self_heal_runs").update({ status: "failure", details: nextDetails }).eq("id", runId);
        return json(200, { status: "blocked", run_id: runId, workflow_run_url: latest.html_url ?? null, found: true });
      }
      const nextDetails = { ...details, module_task_status: "failed", workflow_run_url: latest.html_url ?? null };
      await service.from("platform_self_heal_runs").update({ status: "failure", details: nextDetails }).eq("id", runId);
      return json(200, { status: "failed", run_id: runId, workflow_run_url: latest.html_url ?? null, found: true });
    }
  }
  if (!sawGitHubEvidence) {
    return json(502, { error: "Không đọc được trạng thái GitHub để cập nhật task OpenCode.", run_id: runId });
  }
  return json(200, { status: currentStatus, run_id: runId, found: false });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Chỉ cho phép POST." });
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY || !GITHUB_TOKEN) {
    return json(503, { error: "Thiếu cấu hình Supabase hoặc GITHUB_AGENT_TOKEN trong Edge Function Secrets." });
  }

  const body = await req.json().catch(() => null) as { run_id?: unknown; action?: unknown; depth?: unknown; task_id?: unknown; module_code?: unknown; prompt?: unknown; branch_strategy?: unknown } | null;
  const action = body?.action === "cron" ? "cron" : body?.action === "main_worker_claim" ? "main_worker_claim" : body?.action === "worker_claim" ? "worker_claim" : body?.action === "stop" ? "stop" : body?.action === "status" ? "status" : body?.action === "scan" ? "scan" : body?.action === "module_task_dispatch" ? "module_task_dispatch" : body?.action === "module_task_status" ? "module_task_status" : "dispatch";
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

  if (action === "module_task_dispatch") {
    return await dispatchModuleTask(service, userData.user.id, body ?? {});
  }

  if (action === "module_task_status") {
    const statusRunId = typeof body?.run_id === "string" ? body.run_id : "";
    if (!isUuid(statusRunId)) return json(400, { error: "Mã yêu cầu không hợp lệ." });
    return await refreshModuleTaskStatus(service, statusRunId);
  }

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
