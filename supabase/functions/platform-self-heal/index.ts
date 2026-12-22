import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GITHUB_TOKEN = Deno.env.get("GITHUB_AGENT_TOKEN") ?? Deno.env.get("GITHUB_TOKEN") ?? "";
const REPO = "tgtpapp/tms";
const WORKFLOW = "tms-self-heal-worker.yml";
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Chỉ cho phép POST." });
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY || !GITHUB_TOKEN) {
    return json(503, { error: "Thiếu cấu hình Supabase hoặc GITHUB_AGENT_TOKEN trong Edge Function Secrets." });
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
  const body = await req.json().catch(() => null) as { run_id?: unknown; action?: unknown } | null;
  const runId = typeof body?.run_id === "string" ? body.run_id : "";
  const action = body?.action === "stop" ? "stop" : body?.action === "status" ? "status" : "dispatch";
  if (action !== "stop" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(runId)) {
    return json(400, { error: "Mã yêu cầu không hợp lệ." });
  }

  const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  if (action === "stop") {
    const { data: activeRequests, error: activeError } = await service
      .from("platform_self_heal_runs").select("id,details").in("status", ["running", "cancelled"]).order("requested_at", { ascending: false }).limit(100);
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
    const payload = await runsResponse.json() as { workflow_runs?: Array<{ display_title?: string; status?: string; conclusion?: string | null; html_url?: string }> };
    const matching = (payload.workflow_runs ?? []).filter((item) => item.display_title?.includes(runId));
    if (!matching.length) return json(200, { status: existing.status, found: false });
    const active = matching.some((item) => item.status !== "completed");
    const finalStatus = active ? "running" : matching.every((item) => item.conclusion === "success") ? "success" : "failure";
    const details = { ...((existing.details ?? {}) as Record<string, unknown>), worker_runs: matching.map((item) => ({ title: item.display_title, status: item.status, conclusion: item.conclusion, url: item.html_url })) };
    await service.from("platform_self_heal_runs").update({ status: finalStatus, details }).eq("id", runId);
    return json(200, { status: finalStatus, found: true, worker_runs: details.worker_runs });
  }
  const [{ data: settings, error: settingsError }, { data: run, error: runError }] = await Promise.all([
    service.from("platform_self_heal_settings").select("enabled,stop_requested").eq("id", true).maybeSingle(),
    service.from("platform_self_heal_runs").select("id,status,mode,details").eq("id", runId).maybeSingle(),
  ]);
  if (settingsError || runError || !run) return json(404, { error: "Không tìm thấy cấu hình hoặc yêu cầu bảo trì." });
  if (settings?.stop_requested) return json(409, { error: "Dừng khẩn cấp đang bật; từ chối nhận việc mới." });
  if (run.status !== "queued") return json(409, { error: "Yêu cầu không còn ở trạng thái chờ." });

  const branchesResponse = await fetch(`https://api.github.com/repos/${REPO}/branches?per_page=100`, { headers: ghHeaders });
  if (!branchesResponse.ok) return json(502, { error: `Không đọc được danh sách nhánh GitHub (HTTP ${branchesResponse.status}).` });
  const branches = await branchesResponse.json() as Array<{ name: string; protected: boolean; commit: { sha: string } }>;
  const candidates: Array<{ name: string; sha: string; ciRunId: string }> = [];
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
    }
    if (candidates.length >= 3) break;
  }
  if (!candidates.length) {
    await service.from("platform_self_heal_runs").update({
      status: "success",
      details: { ...((run.details ?? {}) as Record<string, unknown>), result: "no_failed_branch_ci", scanned_at: new Date().toISOString() },
    }).eq("id", runId);
    return json(200, { accepted: true, dispatched: 0, message: "Không tìm thấy nhánh độc lập nào có CI thất bại ở commit mới nhất." });
  }

  const dispatched: Array<{ branch: string; ci_run_id: string }> = [];
  for (const candidate of candidates) {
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
      }).eq("id", runId);
      return json(502, { error: "GitHub không nhận được lệnh bảo trì.", detail, dispatched });
    }
    dispatched.push({ branch: candidate.name, ci_run_id: candidate.ciRunId });
  }
  await service.from("platform_self_heal_runs").update({
    status: "running",
    details: { branches: dispatched, dispatched_at: new Date().toISOString(), note: "Worker tạo Draft PR; không tự merge." },
  }).eq("id", runId);
  return json(202, { accepted: true, dispatched: dispatched.length, branches: dispatched });
});
