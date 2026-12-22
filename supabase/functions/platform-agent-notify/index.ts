import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";
import { requestIdFromIssueBody, runIssueNumber } from "../_shared/platform_code_agent.ts";

const URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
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
const service = () => createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });

async function vapid(db: ReturnType<typeof service>) {
  const { data } = await db.from("push_config").select("public_key,private_key").eq("id", 1).maybeSingle();
  if (data?.public_key && data?.private_key) return data as { public_key: string; private_key: string };
  const keys = webpush.generateVAPIDKeys();
  await db.from("push_config").upsert({ id: 1, public_key: keys.publicKey, private_key: keys.privateKey }, { onConflict: "id" });
  const { data: saved, error } = await db.from("push_config").select("public_key,private_key").eq("id", 1).single();
  if (error || !saved) throw new Error("Không khởi tạo được khóa Web Push.");
  return saved as { public_key: string; private_key: string };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Chỉ nhận POST." });
  if (!URL || !ANON || !SERVICE) return json(503, { error: "Thiếu cấu hình Supabase." });
  try {
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return json(400, { error: "Nội dung không hợp lệ." });
    const db = service();

    if (body.action === "notify") {
      const runId = Number(body.run_id);
      const githubToken = req.headers.get("x-github-token") ?? "";
      if (!Number.isSafeInteger(runId) || runId <= 0 || !githubToken.startsWith("ghs_")) {
        return json(401, { error: "Thiếu GitHub Actions token hợp lệ." });
      }
      const githubHeaders = { Authorization: `Bearer ${githubToken}`, Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "TMS-Platform-Agent-Alerts" };
      // Xác minh run trực tiếp với GitHub; token ngắn hạn do workflow cấp, không cần lưu shared secret.
      const gh = await fetch(`https://api.github.com/repos/tgtpapp/tms/actions/runs/${runId}`, {
        headers: githubHeaders,
        signal: AbortSignal.timeout(15_000),
      });
      if (!gh.ok) return json(403, { error: "GitHub không xác minh được workflow run." });
      const run = await gh.json() as Record<string, unknown>;
      if (run.path !== ".github/workflows/openhands-issue-agent.yml" ||
          (run.repository as { full_name?: string } | undefined)?.full_name !== "tgtpapp/tms") {
        return json(403, { error: "Workflow run không thuộc TMS AI Coding Agent." });
      }
      const runStatus = typeof run.status === "string" ? run.status : "";
      const conclusion = typeof run.conclusion === "string" ? run.conclusion : "unknown";
      const titleText = typeof run.display_title === "string" ? run.display_title : "Nhiệm vụ AI Coding Agent";
      const match = titleText.match(/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i);
      let requestId: string | null = match?.[0] ?? null;
      if (!requestId) {
        // Với run do Issue kích hoạt, run-name chỉ chứa số Issue; đọc marker request trong Issue body nếu token cho phép.
        const issueNumber = runIssueNumber({
          event: typeof run.event === "string" ? run.event : undefined,
          display_title: titleText,
        });
        if (issueNumber) {
          try {
            const issueResponse = await fetch(`https://api.github.com/repos/tgtpapp/tms/issues/${issueNumber}`, {
              headers: githubHeaders,
              signal: AbortSignal.timeout(15_000),
            });
            if (issueResponse.ok) {
              const issue = await issueResponse.json() as { body?: unknown };
              requestId = requestIdFromIssueBody(issue.body);
            }
          } catch { /* cảnh báo vẫn gửi được dù không đọc được Issue để gắn request_id */ }
        }
      }
      const approvalRequired = conclusion === "action_required" || runStatus === "action_required";
      const alertConclusion = approvalRequired ? "action_required" : conclusion;
      const failed = conclusion !== "success" && !approvalRequired;
      const title = approvalRequired ? "AI Coding Agent đang chờ Owner phê duyệt"
        : failed ? "AI Coding Agent đã dừng do lỗi" : "AI Coding Agent đã hoàn thành";
      let reason = approvalRequired
        ? "Workflow đang chờ Owner phê duyệt trên GitHub Actions; chưa chạy job nên không phải lỗi code/build"
        : conclusion === "failure" ? "Workflow thất bại" :
        conclusion === "cancelled" ? "Workflow đã bị hủy" :
        conclusion === "timed_out" ? "Workflow hết thời gian" :
        conclusion === "success" ? "Đã hoàn thành các bước chạy" : `Kết quả: ${conclusion}`;
      if (failed) {
        try {
          const jobsResponse = await fetch(`https://api.github.com/repos/tgtpapp/tms/actions/runs/${runId}/jobs?per_page=100`, {
            headers: githubHeaders,
            signal: AbortSignal.timeout(15_000),
          });
          if (jobsResponse.ok) {
            const jobsData = await jobsResponse.json() as { jobs?: Array<{ name?: string; conclusion?: string; steps?: Array<{ name?: string; conclusion?: string }> }> };
            const failedJob = (jobsData.jobs ?? []).find((job) => job.conclusion === "failure" || job.conclusion === "timed_out");
            const failedStep = failedJob?.steps?.find((step) => step.conclusion === "failure" || step.conclusion === "timed_out");
            if (failedJob) reason += ` · Job: ${failedJob.name ?? "không rõ"}`;
            if (failedStep) reason += ` · Bước lỗi: ${failedStep.name ?? "không rõ"}`;
          }
        } catch { /* vẫn gửi cảnh báo kết quả chính nếu API jobs tạm lỗi */ }
      }
      const url = typeof run.html_url === "string" && run.html_url.startsWith("https://github.com/") ? run.html_url : "https://github.com/tgtpapp/tms/actions";
      const { data: inserted, error: insertError } = await db.from("platform_agent_alerts").insert({
        github_run_id: runId, request_id: requestId, title, body: `${reason}. ${titleText.slice(0, 180)}`,
        conclusion: alertConclusion, run_url: url,
      }).select("id").maybeSingle();
      if (insertError) throw insertError;
      if (!inserted) return json(200, { ok: true, duplicate: true });
      const cfg = await vapid(db);
      webpush.setVapidDetails("mailto:admin@tms.example", cfg.public_key, cfg.private_key);
      const { data: subs } = await db.from("platform_agent_push_subscriptions").select("id,endpoint,p256dh,auth");
      let sent = 0, removed = 0;
      for (const sub of subs ?? []) {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            JSON.stringify({ title, body: `${reason}. ${titleText.slice(0, 180)}`, tag: `platform-agent-${runId}`, url }),
            { TTL: 6 * 3600, urgency: failed ? "high" : "normal", timeout: 15000 },
          );
          sent++;
        } catch (err) {
          const code = (err as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) {
            await db.from("platform_agent_push_subscriptions").delete().eq("id", sub.id);
            removed++;
          }
        }
      }
      return json(200, { ok: true, sent, removed, alert_id: inserted.id });
    }

    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) return json(401, { error: "Cần đăng nhập Super Admin." });
    const user = createClient(URL, ANON, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await user.auth.getUser();
    if (authError || !authData.user) return json(401, { error: "Phiên đăng nhập không hợp lệ." });
    const { data: account, error: accountError } = await user.rpc("my_account_context").maybeSingle();
    if (accountError || (account as { is_platform_admin?: boolean } | null)?.is_platform_admin !== true) {
      return json(403, { error: "Chỉ Super Admin được quản lý thiết bị nhận cảnh báo." });
    }

    if (body.action === "key") {
      const cfg = await vapid(db);
      return json(200, { public_key: cfg.public_key });
    }
    const sub = body.subscription as { endpoint?: string; keys?: { p256dh?: string; auth?: string } } | undefined;
    if (body.action === "subscribe") {
      if (!sub?.endpoint?.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) {
        return json(400, { error: "Thông tin thiết bị nhận thông báo không hợp lệ." });
      }
      const { error } = await db.from("platform_agent_push_subscriptions").upsert({
        user_id: authData.user.id, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth,
        device: String(body.device ?? "").slice(0, 120),
      }, { onConflict: "endpoint" });
      if (error) throw error;
      return json(200, { ok: true });
    }
    if (body.action === "unsubscribe") {
      const endpoint = typeof body.endpoint === "string" ? body.endpoint : "";
      await db.from("platform_agent_push_subscriptions").delete().eq("endpoint", endpoint).eq("user_id", authData.user.id);
      return json(200, { ok: true });
    }
    return json(400, { error: "Thao tác không hợp lệ." });
  } catch (e) {
    return json(500, { error: e instanceof Error ? e.message : String(e) });
  }
});
