import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import {
  buildOpenCodeIssue,
  CODE_AGENT_OWNER_LOGIN,
  CODE_AGENT_RATE_LIMIT,
  CODE_AGENT_RATE_WINDOW_MS,
  CODE_AGENT_REPO,
  CODE_AGENT_RETRY_LIMIT,
  CODE_AGENT_RETRY_WINDOW_MS,
  CODE_AGENT_STALE_RUN_MS,
  CODE_AGENT_WAIT_RUN_MS,
  CODE_AGENT_WORKFLOW,
  countRecentCodeAgentIssues,
  countRequestAttempts,
  findActiveWorkspaceRun,
  findFreshPendingWorkspaceIssue,
  findIssueForRequest,
  findLegacyRunForRequest,
  findRunForIssue,
  type GitHubIssue,
  type GitHubPullRequest,
  type GitHubRun,
  isActiveRunStatus,
  isApprovalRequiredRun,
  isOwnerLogin,
  isRetryableConclusion,
  isStaleActiveRun,
  isStaleWaitingIssue,
} from "../_shared/platform_code_agent.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GITHUB_TOKEN = Deno.env.get("GITHUB_AGENT_TOKEN") ?? Deno.env.get("GITHUB_TOKEN") ?? "";
const GITHUB_API = "https://api.github.com";
const GITHUB_TIMEOUT_MS = 15_000;

const CORS = {
  "Access-Control-Allow-Origin": "https://tmsadmin.pages.dev",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Vary": "Origin",
};

class AgentHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "AgentHttpError";
    this.status = status;
  }
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

async function githubFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${GITHUB_TOKEN}`);
  headers.set("Accept", "application/vnd.github+json");
  headers.set("X-GitHub-Api-Version", "2022-11-28");
  headers.set("User-Agent", "TMS-Super-Admin-Code-Agent");
  try {
    return await fetch(`${GITHUB_API}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof DOMException
      && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new AgentHttpError(
      timedOut ? 504 : 502,
      timedOut
        ? "GitHub phản hồi quá chậm; chưa thực hiện thao tác mới."
        : "Không kết nối được GitHub; chưa thực hiện thao tác mới.",
    );
  }
}

async function githubFailure(response: Response, action: string): Promise<never> {
  const remaining = response.headers.get("x-ratelimit-remaining");
  if (response.status === 429 || (response.status === 403 && remaining === "0")) {
    const retryAfter = response.headers.get("retry-after");
    throw new AgentHttpError(
      429,
      retryAfter
        ? `GitHub đang giới hạn tần suất; thử lại sau ${retryAfter} giây.`
        : "GitHub đang giới hạn tần suất; thử lại sau ít phút.",
    );
  }
  if (response.status === 401) {
    throw new AgentHttpError(502, "GitHub từ chối token. Kiểm tra GITHUB_AGENT_TOKEN trong Supabase Edge Function Secrets.");
  }
  if (response.status === 403) {
    throw new AgentHttpError(502, `GitHub từ chối quyền khi ${action}. Kiểm tra quyền token (Issues: write, Actions: read, Pull requests: read).`);
  }
  if (response.status === 404) {
    throw new AgentHttpError(502, `Không truy cập được GitHub khi ${action} (HTTP 404).`);
  }
  throw new AgentHttpError(502, `GitHub không thể ${action} (HTTP ${response.status}).`);
}

async function readJson<T>(response: Response, action: string): Promise<T> {
  try {
    return await response.json() as T;
  } catch {
    throw new AgentHttpError(502, `GitHub trả dữ liệu không hợp lệ khi ${action}.`);
  }
}

async function verifyOwnerToken(): Promise<void> {
  const response = await githubFetch("/user");
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new AgentHttpError(
        503,
        `Không xác minh được GITHUB_AGENT_TOKEN là token tài khoản Owner ${CODE_AGENT_OWNER_LOGIN}; phải dùng PAT của Owner (không dùng GitHub App token).`,
      );
    }
    await githubFailure(response, "xác minh tài khoản GitHub");
  }
  const user = await readJson<{ login?: string }>(response, "xác minh tài khoản GitHub");
  if (!isOwnerLogin(user.login)) {
    throw new AgentHttpError(
      503,
      `GITHUB_AGENT_TOKEN phải thuộc tài khoản Owner ${CODE_AGENT_OWNER_LOGIN} để workflow OpenCode free nhận đúng actor/author_association.`,
    );
  }
}

async function listOwnerIssues(): Promise<GitHubIssue[]> {
  const response = await githubFetch(
    `/repos/${CODE_AGENT_REPO}/issues?creator=${encodeURIComponent(CODE_AGENT_OWNER_LOGIN)}&state=all&per_page=100&sort=created&direction=desc`,
  );
  if (!response.ok) await githubFailure(response, "đọc danh sách Issue");
  const data = await readJson<unknown>(response, "đọc danh sách Issue");
  return Array.isArray(data) ? data as GitHubIssue[] : [];
}

async function listWorkflowRuns(): Promise<GitHubRun[]> {
  const response = await githubFetch(
    `/repos/${CODE_AGENT_REPO}/actions/workflows/${CODE_AGENT_WORKFLOW}/runs?per_page=100`,
  );
  if (!response.ok) await githubFailure(response, "đọc trạng thái GitHub Actions");
  const data = await readJson<{ workflow_runs?: GitHubRun[] }>(response, "đọc trạng thái GitHub Actions");
  return Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
}

async function fetchPullRequest(branch: string): Promise<GitHubPullRequest | null> {
  const response = await githubFetch(
    `/repos/${CODE_AGENT_REPO}/pulls?state=all&head=${encodeURIComponent(`${CODE_AGENT_OWNER_LOGIN}:${branch}`)}&per_page=10`,
  );
  if (!response.ok) return null;
  const items = await readJson<unknown>(response, "đọc Pull Request");
  if (!Array.isArray(items)) return null;
  const pr = (items as GitHubPullRequest[]).find((item) => item.head?.ref === branch);
  return pr ?? null;
}

async function closeIssue(issueNumber: number): Promise<void> {
  const response = await githubFetch(`/repos/${CODE_AGENT_REPO}/issues/${issueNumber}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ state: "closed" }),
  });
  if (!response.ok) await githubFailure(response, "đóng Issue chờ quá hạn");
}

async function createIssue(requestId: string, requestText: string, context: unknown): Promise<GitHubIssue> {
  const task = buildOpenCodeIssue(requestId, requestText, context);
  const response = await githubFetch(`/repos/${CODE_AGENT_REPO}/issues`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: task.title, body: task.body }),
  });
  if (!response.ok) await githubFailure(response, "tạo Issue");
  const issue = await readJson<GitHubIssue>(response, "tạo Issue");
  if (!issue || typeof issue.number !== "number" || typeof issue.html_url !== "string") {
    throw new AgentHttpError(502, "GitHub trả về Issue không hợp lệ.");
  }
  if (issue.user?.login && !isOwnerLogin(issue.user.login)) {
    await githubFetch(`/repos/${CODE_AGENT_REPO}/issues/${issue.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: "closed" }),
    }).catch(() => undefined);
    throw new AgentHttpError(
      502,
      `Issue vừa tạo không thuộc tài khoản Owner ${CODE_AGENT_OWNER_LOGIN}; đã đóng Issue để tránh chạy sai.`,
    );
  }
  return issue;
}

function publicIssue(issue: GitHubIssue | null) {
  return issue
    ? { number: issue.number, html_url: issue.html_url, state: issue.state, created_at: issue.created_at }
    : null;
}

function publicRun(run: GitHubRun | null) {
  return run
    ? {
      id: run.id,
      status: run.status,
      conclusion: run.conclusion,
      html_url: run.html_url,
      created_at: run.created_at,
      updated_at: run.updated_at,
    }
    : null;
}

function publicPullRequest(pr: GitHubPullRequest | null) {
  return pr
    ? { number: pr.number, title: pr.title, html_url: pr.html_url, state: pr.state, draft: Boolean(pr.draft) }
    : null;
}

async function handleStatus(requestId: string): Promise<Response> {
  const [issues, runs] = await Promise.all([listOwnerIssues(), listWorkflowRuns()]);
  const issue = findIssueForRequest(issues, requestId);
  let run: GitHubRun | null = null;
  let legacy = false;
  if (issue) {
    run = findRunForIssue(runs, issue);
  } else {
    run = findLegacyRunForRequest(runs, requestId);
    legacy = Boolean(run);
  }
  if (!issue && !run) return json(200, { found: false, request_id: requestId });

  let pullRequest: GitHubPullRequest | null = null;
  if (run?.status === "completed") {
    const branch = legacy ? `ai/openhands-repair-${requestId}` : issue ? `opencode/task-${issue.number}` : null;
    if (branch) pullRequest = await fetchPullRequest(branch);
  }

  const now = Date.now();
  const waiting = Boolean(issue && !run);
  const stalled = waiting
    ? issue?.state !== "open" || isStaleWaitingIssue(issue, now, CODE_AGENT_WAIT_RUN_MS)
    : isStaleActiveRun(run, now, CODE_AGENT_STALE_RUN_MS);

  let message: string | null = null;
  if (waiting && issue) {
    if (issue.state !== "open") {
      message = `Issue #${issue.number} đã đóng trước khi GitHub Actions chạy; có thể gửi lại nếu cần.`;
    } else if (stalled) {
      message = `Issue #${issue.number} đã tạo nhưng chưa thấy lượt GitHub Actions sau ${Math.round(CODE_AGENT_WAIT_RUN_MS / 60000)} phút. Kiểm tra token Owner/actor ${CODE_AGENT_OWNER_LOGIN} hoặc gửi lại.`;
    } else {
      message = `Đã tạo Issue #${issue.number}; đang chờ GitHub Actions nhận việc.`;
    }
  } else if (run && isApprovalRequiredRun(run)) {
    message = "GitHub đang chờ Owner phê duyệt workflow; đây không phải lỗi code. Hãy phê duyệt trên GitHub Actions rồi kiểm tra lại.";
  } else if (stalled && run) {
    message = `Lượt chạy đã không cập nhật quá ${Math.round(CODE_AGENT_STALE_RUN_MS / 60000)} phút; có thể bị treo. Kiểm tra hoặc hủy trên GitHub Actions trước khi gửi lại.`;
  }

  return json(200, {
    found: true,
    request_id: requestId,
    issue: publicIssue(issue),
    run: publicRun(run),
    pull_request: publicPullRequest(pullRequest),
    legacy,
    stalled,
    message,
  });
}

async function handleDispatch(
  requestId: string,
  row: { request_text: string; context: unknown },
): Promise<Response> {
  await verifyOwnerToken();
  const [issues, runs] = await Promise.all([listOwnerIssues(), listWorkflowRuns()]);
  const now = Date.now();
  const existingIssue = findIssueForRequest(issues, requestId);
  const legacyRun = existingIssue ? null : findLegacyRunForRequest(runs, requestId);
  const existingRun = existingIssue ? findRunForIssue(runs, existingIssue) : legacyRun;

  if (existingRun) {
    if (isActiveRunStatus(existingRun.status)) {
      const stale = isStaleActiveRun(existingRun, now, CODE_AGENT_STALE_RUN_MS);
      return json(202, {
        accepted: true,
        already_started: true,
        request_id: requestId,
        issue: publicIssue(existingIssue),
        run: publicRun(existingRun),
        message: stale
          ? "Yêu cầu đang có lượt chạy hoạt động nhưng lâu không cập nhật; hãy kiểm tra hoặc hủy trên GitHub Actions."
          : "Yêu cầu này đang có lượt GitHub Actions hoạt động; không tạo lượt chạy trùng.",
      });
    }
    if (isApprovalRequiredRun(existingRun)) {
      return json(409, {
        error: "Lượt chạy đang chờ Owner phê duyệt trên GitHub Actions; không tự gửi lại để tránh chạy trùng.",
        request_id: requestId,
        run: publicRun(existingRun),
      });
    }
    if (existingRun.status !== "completed") {
      return json(502, {
        error: "Trạng thái lượt chạy trước chưa xác định an toàn; từ chối gửi lại.",
        request_id: requestId,
      });
    }
    if (existingRun.conclusion === "success") {
      return json(409, {
        error: "Yêu cầu này đã hoàn tất thành công; không gửi lại để tránh tạo thay đổi trùng.",
        request_id: requestId,
      });
    }
    if (!isRetryableConclusion(existingRun.conclusion)) {
      return json(502, {
        error: `Lượt chạy trước kết thúc với trạng thái chưa xác định (${existingRun.conclusion ?? "không rõ"}); từ chối gửi lại.`,
        request_id: requestId,
      });
    }
  } else if (existingIssue && existingIssue.state === "open"
    && !isStaleWaitingIssue(existingIssue, now, CODE_AGENT_WAIT_RUN_MS)) {
    return json(202, {
      accepted: true,
      already_started: true,
      request_id: requestId,
      issue: publicIssue(existingIssue),
      message: `Issue #${existingIssue.number} đã được tạo và đang chờ GitHub Actions; không tạo Issue trùng.`,
    });
  }

  const activeRun = findActiveWorkspaceRun(runs);
  if (activeRun) {
    const warning = isStaleActiveRun(activeRun, now, CODE_AGENT_STALE_RUN_MS)
      ? " nhưng lâu không cập nhật; hãy kiểm tra hoặc hủy trên GitHub Actions"
      : "";
    return json(409, {
      error: `Workspace đang có lượt GitHub Actions khác hoạt động (#${activeRun.id})${warning}. Chờ hoàn tất trước khi gửi yêu cầu mới.`,
      request_id: requestId,
      workspace_busy: true,
    });
  }

  const pendingIssue = findFreshPendingWorkspaceIssue(issues, runs, now, CODE_AGENT_WAIT_RUN_MS);
  if (pendingIssue) {
    return json(409, {
      error: `Workspace đang có Issue #${pendingIssue.number} mới tạo chờ GitHub Actions; chờ hoàn tất trước khi gửi yêu cầu mới.`,
      request_id: requestId,
      workspace_busy: true,
    });
  }

  const attempts = countRequestAttempts(issues, requestId, now, CODE_AGENT_RETRY_WINDOW_MS);
  if (attempts >= CODE_AGENT_RETRY_LIMIT) {
    return json(429, {
      error: `Yêu cầu này đã được gửi ${attempts} lần trong 1 giờ; chờ trước khi thử lại.`,
      request_id: requestId,
    });
  }
  const recentCount = countRecentCodeAgentIssues(issues, now, CODE_AGENT_RATE_WINDOW_MS);
  if (recentCount >= CODE_AGENT_RATE_LIMIT) {
    return json(429, {
      error: `Đã đạt giới hạn ${CODE_AGENT_RATE_LIMIT} tác vụ trong 10 phút; chờ trước khi gửi thêm.`,
      request_id: requestId,
    });
  }

  if (existingIssue && existingIssue.state === "open") {
    // Issue cũ đã chờ quá hạn hoặc run trước đã lỗi: đóng trước khi tạo Issue mới
    // để một sự kiện đến muộn không chạy trùng và UI chỉ theo dõi đúng Issue mới nhất.
    await closeIssue(existingIssue.number);
  }

  const issue = await createIssue(requestId, row.request_text, row.context);
  return json(202, {
    accepted: true,
    request_id: requestId,
    issue: publicIssue(issue),
    message: `Đã tạo GitHub Issue #${issue.number} cho OpenCode free.`,
  });
}

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Chỉ cho phép POST." });
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY || !GITHUB_TOKEN) {
    return json(503, {
      error: "Thiếu GITHUB_AGENT_TOKEN (token Owner tgtpapp) trong Supabase Edge Function Secrets hoặc thiếu cấu hình Supabase.",
    });
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return json(401, { error: "Cần đăng nhập Super Admin." });
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return json(401, { error: "Phiên đăng nhập không hợp lệ." });

  const { data: account, error: accountError } = await userClient.rpc("my_account_context").maybeSingle();
  if (accountError || (account as { is_platform_admin?: boolean } | null)?.is_platform_admin !== true) {
    return json(403, { error: "Chỉ Super Admin được kích hoạt tác nhân lập trình." });
  }

  const body = await req.json().catch(() => null) as { request_id?: unknown; action?: unknown } | null;
  const requestId = typeof body?.request_id === "string" ? body.request_id : "";
  const action = body?.action === "status" ? "status" : "dispatch";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    return json(400, { error: "Mã yêu cầu không hợp lệ." });
  }

  const service = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: row, error: rowError } = await service
    .from("platform_code_requests")
    .select("id,request_text,context,status")
    .eq("id", requestId)
    .maybeSingle();
  if (rowError) return json(503, { error: "Không đọc được hàng đợi yêu cầu sửa code." });
  if (!row) return json(404, { error: "Không tìm thấy yêu cầu sửa code." });

  if (action === "status") {
    if (row.status !== "approved") return json(200, { found: false, request_id: requestId });
    return await handleStatus(requestId);
  }
  if (row.status !== "approved") return json(409, { error: "Yêu cầu chưa được Super Admin duyệt." });
  return await handleDispatch(requestId, row as { request_text: string; context: unknown });
}

Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch (error) {
    if (error instanceof AgentHttpError) return json(error.status, { error: error.message });
    return json(500, { error: "Lỗi máy chủ AI Code Agent." });
  }
});
