import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";
import {
  GATE_AUDIENCE,
  isTrustedSelfHealAutomationPayload,
  isTrustedSelfHealWorkerPayload,
  REPO,
  statusWorkflowNames,
  stopWorkflowNames,
  WORKER_AUDIENCE,
  WORKER_WORKFLOW,
  workflowRunsPath,
} from "./self_heal_logic.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GITHUB_TOKEN = Deno.env.get("GITHUB_AGENT_TOKEN") ?? Deno.env.get("GITHUB_TOKEN") ?? "";
const TIME_ZONE = "Asia/Ho_Chi_Minh";
const GITHUB_OIDC_JWKS = createRemoteJWKSet(
  new URL("https://token.actions.githubusercontent.com/.well-known/jwks"),
);
function oidcClaims(payload: { [key: string]: unknown }) {
  const claim = (value: unknown) => (typeof value === "string" ? value : undefined);
  return {
    repository: claim(payload.repository),
    ref: claim(payload.ref),
    sub: claim(payload.sub),
    event_name: claim(payload.event_name),
    workflow_ref: claim(payload.workflow_ref),
  };
}
async function isTrustedSelfHealWorker(token: string): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, GITHUB_OIDC_JWKS, {
      issuer: "https://token.actions.githubusercontent.com",
      audience: WORKER_AUDIENCE,
    });
    return isTrustedSelfHealWorkerPayload(oidcClaims(payload));
  } catch {
    return false;
  }
}
async function isTrustedSelfHealAutomation(token: string): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, GITHUB_OIDC_JWKS, {
      issuer: "https://token.actions.githubusercontent.com",
      audience: GATE_AUDIENCE,
    });
    return isTrustedSelfHealAutomationPayload(oidcClaims(payload)) !== null;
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
    const response = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKER_WORKFLOW}/dispatches`, {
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

  const body = await req.json().catch(() => null) as { run_id?: unknown; action?: unknown } | null;
  const action = body?.action === "cron" ? "cron" : body?.action === "worker_claim" ? "worker_claim" : body?.action === "ci_gate" ? "ci_gate" : body?.action === "stop" ? "stop" : body?.action === "status" ? "status" : "dispatch";
  const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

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

  if (action === "ci_gate") {
    // Fail-closed gate for the canonical intake/main automation workflows:
    // only the exact trusted workflow_ref/event on main may ask, and an
    // unreadable emergency-stop flag blocks dispatch instead of allowing it.
    const authorization = req.headers.get("Authorization") ?? "";
    const oidcToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
    if (!oidcToken || !await isTrustedSelfHealAutomation(oidcToken)) {
      return json(401, { blocked: true, allowed: false, error: "GitHub Actions OIDC identity không hợp lệ; từ chối cổng tự sửa." });
    }
    const { data: settings, error: settingsError } = await service
      .from("platform_self_heal_settings").select("stop_requested").eq("id", true).maybeSingle();
    if (settingsError) {
      return json(502, { blocked: true, allowed: false, error: "BLOCKED: Không đọc được trạng thái dừng khẩn cấp; từ chối dispatch an toàn." });
    }
    if (settings?.stop_requested) {
      return json(403, { blocked: true, allowed: false, stop_requested: true, error: "Dừng khẩn cấp đang bật; từ chối dispatch tự sửa." });
    }
    return json(200, { allowed: true, stop_requested: false });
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
    // Block new dispatch in the DB first (fail-closed even if GitHub is
    // unreachable), then cancel every running self-healing workflow. The
    // Super Admin UI already calls platform_self_heal_stop(); setting the
    // flag again here keeps the Edge Function safe when called directly.
    const { data: stoppedRows, error: stopFlagError } = await service
      .from("platform_self_heal_settings")
      .update({ enabled: false, stop_requested: true, updated_at: new Date().toISOString(), updated_by: userData.user.id })
      .eq("id", true)
      .select("id");
    if (stopFlagError) return json(502, { blocked: true, error: "BLOCKED: Không bật được chặn dispatch khẩn cấp trong cơ sở dữ liệu." });
    if (!stoppedRows?.length) {
      const { error: insertError } = await service.from("platform_self_heal_settings").insert({
        id: true, enabled: false, stop_requested: true, updated_by: userData.user.id,
      });
      if (insertError) return json(502, { blocked: true, error: "BLOCKED: Không bật được chặn dispatch khẩn cấp trong cơ sở dữ liệu." });
    }
    const { data: activeRequests, error: activeError } = await service
      .from("platform_self_heal_runs").select("id,details").in("status", ["running", "cancelled"])
      .order("requested_at", { ascending: false }).limit(100);
    if (activeError) return json(502, { blocked: true, stop_requested: true, error: "BLOCKED: Không đọc được danh sách worker đang chạy." });
    const cancelled: number[] = [];
    const cancelledByRequest = new Map<string, number[]>();
    const blockedWorkflows: string[] = [];
    for (const workflow of stopWorkflowNames()) {
      const runsResponse = await fetch(`${workflowRunsPath(workflow)}?per_page=100`, { headers: ghHeaders });
      if (!runsResponse.ok) {
        blockedWorkflows.push(workflow);
        continue;
      }
      const payload = await runsResponse.json() as { workflow_runs?: Array<{ id: number; display_title?: string; status?: string }> };
      for (const run of payload.workflow_runs ?? []) {
        if (run.status === "completed") continue;
        const response = await fetch(`https://api.github.com/repos/${REPO}/actions/runs/${run.id}/cancel`, { method: "POST", headers: ghHeaders });
        if (response.status !== 202 && response.status !== 409) continue;
        cancelled.push(run.id);
        for (const request of activeRequests ?? []) {
          if (run.display_title?.includes(request.id)) {
            const own = cancelledByRequest.get(request.id) ?? [];
            own.push(run.id);
            cancelledByRequest.set(request.id, own);
          }
        }
      }
    }
    if (blockedWorkflows.length) {
      return json(502, {
        blocked: true,
        stop_requested: true,
        cancelled_workers: cancelled.length,
        blocked_workflows: blockedWorkflows,
        error: `BLOCKED: Không đọc được danh sách run của workflow ${blockedWorkflows.join(", ")}; chặn dispatch đã bật nhưng chưa xác minh đã hủy hết worker.`,
      });
    }
    for (const request of activeRequests ?? []) {
      await service.from("platform_self_heal_runs").update({
        status: "cancelled",
        details: { ...((request.details ?? {}) as Record<string, unknown>), emergency_stop: true, cancelled_worker_ids: cancelledByRequest.get(request.id) ?? [] },
      }).eq("id", request.id);
    }
    return json(200, { stopped: true, cancelled_workers: cancelled.length });
  }

  if (action === "status") {
    const { data: existing, error: existingError } = await service
      .from("platform_self_heal_runs").select("id,status,details").eq("id", runId).maybeSingle();
    if (existingError || !existing) return json(404, { error: "Không tìm thấy yêu cầu bảo trì." });
    type WorkerRun = { id?: number; display_title?: string; status?: string; conclusion?: string | null; html_url?: string };
    const matching: WorkerRun[] = [];
    const blockedWorkflows: string[] = [];
    for (const workflow of statusWorkflowNames()) {
      const runsResponse = await fetch(`${workflowRunsPath(workflow)}?per_page=100`, { headers: ghHeaders });
      if (!runsResponse.ok) {
        blockedWorkflows.push(workflow);
        continue;
      }
      const payload = await runsResponse.json() as { workflow_runs?: WorkerRun[] };
      matching.push(...(payload.workflow_runs ?? []).filter((item) => item.display_title?.includes(runId)));
    }
    if (blockedWorkflows.length) {
      return json(502, {
        blocked: true,
        blocked_workflows: blockedWorkflows,
        error: `BLOCKED: Không đọc được trạng thái worker của workflow ${blockedWorkflows.join(", ")}.`,
      });
    }
    if (!matching.length) return json(200, { status: existing.status, found: false });
    const existingDetails = (existing.details ?? {}) as Record<string, unknown>;
    if (existing.status === "cancelled" || existingDetails.emergency_stop === true) {
      const activeWorkers = matching.filter((item) => item.status !== "completed");
      for (const worker of activeWorkers) {
        await fetch(`https://api.github.com/repos/${REPO}/actions/runs/${worker.id}/cancel`, { method: "POST", headers: ghHeaders });
      }
      return json(200, { status: "cancelled", found: true, emergency_stop: true });
    }
    const active = matching.some((item) => item.status !== "completed");
    const finalStatus = active ? "running" : matching.every((item) => item.conclusion === "success") ? "success" : "failure";
    const details = { ...((existing.details ?? {}) as Record<string, unknown>), worker_runs: matching.map((item) => ({ title: item.display_title, status: item.status, conclusion: item.conclusion, url: item.html_url })) };
    await service.from("platform_self_heal_runs").update({ status: finalStatus, details }).eq("id", runId);
    return json(200, { status: finalStatus, found: true, worker_runs: details.worker_runs });
  }

  const { data: run, error: runError } = await service
    .from("platform_self_heal_runs").select("id,status,mode,details").eq("id", runId).maybeSingle();
  if (runError || !run) return json(404, { error: "Không tìm thấy yêu cầu bảo trì." });
  return await scanAndDispatch(service, runId, run as Record<string, unknown>);
});
