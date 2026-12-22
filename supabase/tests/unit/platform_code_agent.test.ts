// Kiểm thử Edge Function platform-code-agent với GitHub/Supabase giả.
// Xác minh phân quyền Super Admin, chống trùng/rate-limit/khóa, tạo Issue OpenCode free
// và đồng bộ trạng thái/PR/checks/lỗi mà không gọi dịch vụ thật.
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import {
  buildOpenCodeIssueBody,
  createPlatformCodeAgentHandler,
  OPENCODE_FREE_MODEL,
  OPENCODE_ISSUE_MARKER,
  type CodingTaskRow,
  type CreateTaskRpcResult,
  type PlatformCodeAgentAuth,
  type PlatformCodeAgentDeps,
  type PlatformCodeAgentStore,
  type RpcErrorLike,
} from "../../functions/platform-code-agent/core.ts";

const NOW = new Date("2026-12-22T10:20:00.000Z");
const TASK_ID = "10000000-0000-4000-8000-000000000001";
const REQUEST_ID = "20000000-0000-4000-8000-000000000002";
const TOKEN = "test-github-token";

function response(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function taskRow(overrides: Partial<CodingTaskRow> = {}): CodingTaskRow {
  return {
    id: TASK_ID,
    created_by: "30000000-0000-4000-8000-000000000003",
    idempotency_key: "coding-task-0001",
    source_request_id: null,
    workspace_key: "tms",
    request_text: "Sửa nút lưu",
    status: "queued",
    summary: null,
    error: null,
    branch: null,
    github_issue_number: null,
    github_issue_url: null,
    github_run_id: null,
    run_url: null,
    pr_number: null,
    pr_url: null,
    pr_draft: null,
    checks: {},
    created_at: "2026-12-22T10:18:00.000Z",
    updated_at: "2026-12-22T10:18:00.000Z",
    dispatched_at: null,
    started_at: null,
    finished_at: null,
    ...overrides,
  };
}

type FetchCall = { url: string; init?: RequestInit };
type FetchReply = { status: number; body?: unknown };
type FetchHandler = (url: string, init?: RequestInit) => FetchReply | Promise<FetchReply>;

function mockFetch(handler: FetchHandler) {
  const calls: FetchCall[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    const reply = await handler(url, init);
    return response(reply.status, reply.body);
  }) as unknown as typeof fetch;
  return { fetch: fn, calls };
}

function makeHarness(options: {
  isAdmin?: boolean;
  githubToken?: string;
  initialTasks?: CodingTaskRow[];
  rpcResult?: { data: CreateTaskRpcResult[] | CreateTaskRpcResult | null; error: RpcErrorLike | null };
  codeRequest?: { id: string; status: string; request_text: string; context?: unknown } | null;
  handler?: FetchHandler;
}) {
  const tasks = new Map((options.initialTasks ?? []).map((task) => [task.id, task]));
  const patches: Partial<CodingTaskRow>[] = [];
  const createCalls: Array<{ request_text: string; idempotency_key: string; source_request_id: string | null }> = [];
  const auth: PlatformCodeAgentAuth = {
    async getUser() {
      return { id: "30000000-0000-4000-8000-000000000003" };
    },
    async getAccountContext() {
      return { is_platform_admin: options.isAdmin !== false };
    },
    async createTask(_authHeader, input) {
      createCalls.push(input);
      return options.rpcResult ?? {
        data: [{ task_id: TASK_ID, task_status: "queued" as const, deduplicated: false }],
        error: null,
      };
    },
  };
  const store: PlatformCodeAgentStore = {
    async getTask(id) {
      return tasks.get(id) ?? null;
    },
    async getTaskBySourceRequest(sourceId) {
      return [...tasks.values()].find((task) => task.source_request_id === sourceId) ?? null;
    },
    async listActiveTasks() {
      return [...tasks.values()].filter((task) => task.status === "queued" || task.status === "running");
    },
    async updateTask(id, patch) {
      patches.push(patch);
      const current = tasks.get(id);
      if (current) tasks.set(id, { ...current, ...patch });
    },
    async getCodeRequest() {
      return options.codeRequest ?? null;
    },
  };
  const gh = mockFetch(options.handler ?? (() => ({ status: 404, body: { message: "not found" } })));
  const deps: PlatformCodeAgentDeps = {
    fetch: gh.fetch,
    githubToken: options.githubToken ?? TOKEN,
    now: () => NOW,
    auth,
    store,
  };
  return { handler: createPlatformCodeAgentHandler(deps), gh, tasks, patches, createCalls };
}

function post(body: Record<string, unknown>, authorization = "Bearer test-session"): Request {
  return new Request("https://example.test/functions/v1/platform-code-agent", {
    method: "POST",
    headers: { Authorization: authorization, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

Deno.test("platform-code-agent từ chối tenant owner và không gọi GitHub/database", async () => {
  const h = makeHarness({ isAdmin: false });
  const res = await h.handler(post({ action: "create", request_text: "Sửa lỗi", idempotency_key: "task-key-0001" }));
  assertEquals(res.status, 403);
  assertEquals(h.createCalls.length, 0);
  assertEquals(h.gh.calls.length, 0);
});

Deno.test("platform-code-agent từ chối thiếu phiên đăng nhập", async () => {
  const h = makeHarness({});
  const res = await h.handler(new Request("https://example.test/functions/v1/platform-code-agent", {
    method: "POST",
    body: JSON.stringify({ action: "create" }),
  }));
  assertEquals(res.status, 401);
  assertEquals(h.createCalls.length, 0);
});

Deno.test("platform-code-agent không tạo tác vụ giả khi thiếu GitHub token", async () => {
  const h = makeHarness({ githubToken: "" });
  const res = await h.handler(post({ action: "create", request_text: "Sửa lỗi", idempotency_key: "task-key-0001" }));
  assertEquals(res.status, 503);
  const payload = await res.json() as { error?: string };
  assertStringIncludes(payload.error ?? "", "GITHUB_AGENT_TOKEN");
  assertEquals(h.createCalls.length, 0);
});

Deno.test("Super Admin tạo tác vụ: xác minh actor, tạo Issue có marker OpenCode free và lưu trạng thái", async () => {
  const issuePayloads: Array<Record<string, unknown>> = [];
  const h = makeHarness({
    initialTasks: [taskRow({ request_text: "Sửa nút lưu; api_key=[REDACTED]" })],
    handler: (url, init) => {
      if (url === "https://api.github.com/user") {
        return { status: 200, body: { login: "tgtpapp" } };
      }
      if (url === "https://api.github.com/repos/tgtpapp/tms/issues" && init?.method === "POST") {
        issuePayloads.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return {
          status: 201,
          body: {
            number: 12,
            html_url: "https://github.com/tgtpapp/tms/issues/12",
            user: { login: "tgtpapp" },
            author_association: "OWNER",
          },
        };
      }
      return { status: 404, body: {} };
    },
  });
  const res = await h.handler(post({
    action: "create",
    request_text: "Sửa nút lưu; api_key=sk-abcdefghijklmnopqrstuv",
    idempotency_key: "task-key-0001",
  }));
  assertEquals(res.status, 202);
  const payload = await res.json() as { accepted?: boolean; task?: { github_issue_number?: number; status?: string } };
  assertEquals(payload.accepted, true);
  assertEquals(payload.task?.github_issue_number, 12);
  assertEquals(payload.task?.status, "queued");
  assertEquals(h.createCalls.length, 1);
  assertEquals(h.createCalls[0].idempotency_key, "task-key-0001");
  assertEquals(h.createCalls[0].source_request_id, null);
  assertEquals(issuePayloads.length, 1);
  assertEquals(issuePayloads[0].title, "TMS AI task: Sửa nút lưu; api_key=[REDACTED]");
  const issueBody = String(issuePayloads[0].body ?? "");
  assertStringIncludes(issueBody, OPENCODE_ISSUE_MARKER);
  assertStringIncludes(issueBody, OPENCODE_FREE_MODEL);
  assertStringIncludes(issueBody, "không dùng Gemini, Arena, OpenRouter");
  assertStringIncludes(issueBody, "Sửa nút lưu; api_key=[REDACTED]");
  assertStringIncludes(issueBody, "Draft PR");
  assertEquals(h.patches.some((patch) =>
    patch.github_issue_number === 12
    && patch.github_issue_url === "https://github.com/tgtpapp/tms/issues/12"
    && patch.dispatched_at === NOW.toISOString()), true);
});

Deno.test("Kiểm tra actor GitHub: token sai tài khoản bị chặn trước khi tạo tác vụ", async () => {
  const h = makeHarness({
    handler: (url) => url === "https://api.github.com/user"
      ? { status: 200, body: { login: "someone-else" } }
      : { status: 404, body: {} },
  });
  const res = await h.handler(post({ action: "create", request_text: "Sửa lỗi", idempotency_key: "task-key-0001" }));
  assertEquals(res.status, 409);
  const payload = await res.json() as { error?: string };
  assertStringIncludes(payload.error ?? "", "tgtpapp");
  assertEquals(h.createCalls.length, 0);
});

Deno.test("Gửi trùng cùng idempotency key trả tác vụ cũ và không tạo Issue mới", async () => {
  const existing = taskRow({
    status: "queued",
    github_issue_number: 12,
    github_issue_url: "https://github.com/tgtpapp/tms/issues/12",
  });
  const h = makeHarness({
    initialTasks: [existing],
    rpcResult: { data: [{ task_id: TASK_ID, task_status: "queued", deduplicated: true }], error: null },
    handler: (url) => url === "https://api.github.com/user"
      ? { status: 200, body: { login: "tgtpapp" } }
      : { status: 500, body: { message: "must not create issue" } },
  });
  const res = await h.handler(post({ action: "create", request_text: "Sửa lỗi", idempotency_key: "task-key-0001" }));
  assertEquals(res.status, 200);
  const payload = await res.json() as { accepted?: boolean; deduplicated?: boolean; task_id?: string };
  assertEquals(payload.accepted, true);
  assertEquals(payload.deduplicated, true);
  assertEquals(payload.task_id, TASK_ID);
  assertEquals(h.gh.calls.some((call) => call.url.endsWith("/issues") && call.init?.method === "POST"), false);
});

Deno.test("Gửi trùng key của tác vụ đã thất bại trả HTTP 409, không báo thành công giả", async () => {
  const failed = taskRow({
    status: "failed",
    error: "Workflow OpenCode thất bại",
    github_issue_number: 13,
    github_issue_url: "https://github.com/tgtpapp/tms/issues/13",
  });
  const h = makeHarness({
    initialTasks: [failed],
    rpcResult: { data: [{ task_id: TASK_ID, task_status: "failed", deduplicated: true }], error: null },
    handler: (url) => url === "https://api.github.com/user"
      ? { status: 200, body: { login: "tgtpapp" } }
      : { status: 500, body: { message: "must not create issue" } },
  });
  const res = await h.handler(post({ action: "create", request_text: "Sửa lỗi", idempotency_key: "task-key-0001" }));
  assertEquals(res.status, 409);
  const payload = await res.json() as { error?: string; task_id?: string };
  assertStringIncludes(payload.error ?? "", "Workflow OpenCode thất bại");
  assertEquals(payload.task_id, TASK_ID);
  assertEquals(h.gh.calls.some((call) => call.url.endsWith("/issues") && call.init?.method === "POST"), false);
});

Deno.test("Rate limit và khóa workspace được map rõ ràng sang HTTP 429/409", async () => {
  const rate = makeHarness({
    rpcResult: { data: null, error: { code: "54000", message: "Bạn gửi quá nhiều tác vụ" } },
    handler: (url) => url === "https://api.github.com/user"
      ? { status: 200, body: { login: "tgtpapp" } }
      : { status: 404, body: {} },
  });
  const rateRes = await rate.handler(post({ action: "create", request_text: "Sửa lỗi", idempotency_key: "task-key-0001" }));
  assertEquals(rateRes.status, 429);
  assertStringIncludes((await rateRes.json() as { error?: string }).error ?? "", "quá nhiều");

  const lock = makeHarness({
    rpcResult: { data: null, error: { code: "55P03", message: "Đang có tác vụ khác xử lý" } },
    handler: (url) => url === "https://api.github.com/user"
      ? { status: 200, body: { login: "tgtpapp" } }
      : { status: 404, body: {} },
  });
  const lockRes = await lock.handler(post({ action: "create", request_text: "Sửa lỗi", idempotency_key: "task-key-0002" }));
  assertEquals(lockRes.status, 409);
  assertStringIncludes((await lockRes.json() as { error?: string }).error ?? "", "workspace");
});

Deno.test("Đồng bộ trạng thái hoàn tất: lưu run, branch, Draft PR, checks và tóm tắt", async () => {
  const task = taskRow({
    github_issue_number: 12,
    github_issue_url: "https://github.com/tgtpapp/tms/issues/12",
    dispatched_at: "2026-12-22T10:19:00.000Z",
  });
  const h = makeHarness({
    initialTasks: [task],
    handler: (url) => {
      if (url.includes("/actions/workflows/openhands-issue-agent.yml/runs")) {
        return {
          status: 200,
          body: {
            workflow_runs: [{
              id: 501,
              status: "completed",
              conclusion: "success",
              html_url: "https://github.com/tgtpapp/tms/actions/runs/501",
              created_at: "2026-12-22T10:19:10.000Z",
              updated_at: "2026-12-22T10:20:00.000Z",
              display_title: "12",
            }],
          },
        };
      }
      if (url.includes("/issues/12/comments")) {
        return { status: 200, body: [{ body: "OpenCode đã tạo Draft PR: https://github.com/tgtpapp/tms/pull/77", created_at: NOW.toISOString() }] };
      }
      if (url.includes("/pulls?state=all")) {
        return {
          status: 200,
          body: [{
            number: 77,
            html_url: "https://github.com/tgtpapp/tms/pull/77",
            draft: true,
            head: { ref: "opencode/task-12", sha: "abc123" },
          }],
        };
      }
      if (url.includes("/commits/abc123/check-runs")) {
        return {
          status: 200,
          body: {
            check_runs: [
              { name: "Typecheck + build", status: "completed", conclusion: "success", html_url: "https://github.com/tgtpapp/tms/runs/1" },
              { name: "Focused frontend checks", status: "completed", conclusion: "failure", html_url: "https://github.com/tgtpapp/tms/runs/2" },
            ],
          },
        };
      }
      return { status: 404, body: {} };
    },
  });
  const res = await h.handler(post({ action: "status", task_id: TASK_ID }));
  assertEquals(res.status, 200);
  const payload = await res.json() as { found?: boolean; task?: {
    status?: string; branch?: string; pr_number?: number; pr_draft?: boolean; summary?: string;
    error?: string; checks?: { state?: string; total?: number; failed?: number };
  } };
  assertEquals(payload.found, true);
  assertEquals(payload.task?.status, "completed");
  assertEquals(payload.task?.branch, "opencode/task-12");
  assertEquals(payload.task?.pr_number, 77);
  assertEquals(payload.task?.pr_draft, true);
  assertStringIncludes(payload.task?.summary ?? "", "Draft PR");
  assertEquals(payload.task?.checks?.state, "failure");
  assertEquals(payload.task?.checks?.total, 2);
  assertEquals(payload.task?.checks?.failed, 1);
  assertStringIncludes(payload.task?.error ?? "", "kiểm tra");
  assertEquals(h.patches.some((patch) => patch.github_run_id === 501 && patch.status === "completed"), true);
});

Deno.test("Workflow thất bại ghi rõ job/bước lỗi và trạng thái failed", async () => {
  const task = taskRow({
    github_issue_number: 15,
    github_issue_url: "https://github.com/tgtpapp/tms/issues/15",
    dispatched_at: "2026-12-22T10:19:00.000Z",
  });
  const h = makeHarness({
    initialTasks: [task],
    handler: (url) => {
      if (url.includes("/actions/workflows/openhands-issue-agent.yml/runs")) {
        return {
          status: 200,
          body: {
            workflow_runs: [{
              id: 502,
              status: "completed",
              conclusion: "failure",
              html_url: "https://github.com/tgtpapp/tms/actions/runs/502",
              created_at: "2026-12-22T10:19:10.000Z",
              updated_at: "2026-12-22T10:20:00.000Z",
              display_title: "15",
            }],
          },
        };
      }
      if (url.includes("/issues/15/comments")) return { status: 200, body: [] };
      if (url.includes("/pulls?state=all")) return { status: 200, body: [] };
      if (url.includes("/actions/runs/502/jobs")) {
        return {
          status: 200,
          body: {
            jobs: [{
              name: "opencode-free-agent",
              conclusion: "failure",
              steps: [{ name: "Validate free OpenCode model", conclusion: "failure" }],
            }],
          },
        };
      }
      return { status: 404, body: {} };
    },
  });
  const res = await h.handler(post({ action: "status", task_id: TASK_ID }));
  assertEquals(res.status, 200);
  const payload = await res.json() as { task?: { status?: string; error?: string; github_run_id?: number } };
  assertEquals(payload.task?.status, "failed");
  assertEquals(payload.task?.github_run_id, 502);
  assertStringIncludes(payload.task?.error ?? "", "Workflow OpenCode thất bại");
  assertStringIncludes(payload.task?.error ?? "", "opencode-free-agent");
  assertStringIncludes(payload.task?.error ?? "", "Validate free OpenCode model");
});

Deno.test("Tác vụ quá 45 phút được đánh dấu timed_out và giải phóng workspace", async () => {
  const task = taskRow({
    status: "running",
    created_at: "2026-12-22T09:30:00.000Z",
    github_issue_number: 20,
    github_issue_url: "https://github.com/tgtpapp/tms/issues/20",
    dispatched_at: "2026-12-22T09:31:00.000Z",
  });
  const h = makeHarness({ initialTasks: [task] });
  const res = await h.handler(post({ action: "status", task_id: TASK_ID }));
  assertEquals(res.status, 200);
  const payload = await res.json() as { task?: { status?: string; error?: string; finished_at?: string } };
  assertEquals(payload.task?.status, "timed_out");
  assertStringIncludes(payload.task?.error ?? "", "45 phút");
  assertEquals(payload.task?.finished_at, NOW.toISOString());
  assertEquals(h.gh.calls.length, 0);
});

Deno.test("Dispatch yêu cầu hỗ trợ đã duyệt dùng đúng source_request_id và OpenCode Issue", async () => {
  const sourceTask = taskRow({ source_request_id: REQUEST_ID, request_text: "Yêu cầu đã duyệt" });
  const h = makeHarness({
    initialTasks: [sourceTask],
    codeRequest: { id: REQUEST_ID, status: "approved", request_text: "Yêu cầu đã duyệt" },
    handler: (url) => {
      if (url === "https://api.github.com/user") return { status: 200, body: { login: "tgtpapp" } };
      if (url.endsWith("/issues")) {
        return {
          status: 201,
          body: {
            number: 30,
            html_url: "https://github.com/tgtpapp/tms/issues/30",
            user: { login: "tgtpapp" },
            author_association: "OWNER",
          },
        };
      }
      return { status: 404, body: {} };
    },
  });
  const res = await h.handler(post({ action: "dispatch", request_id: REQUEST_ID }));
  assertEquals(res.status, 202);
  const payload = await res.json() as { accepted?: boolean; request_id?: string; task_id?: string };
  assertEquals(payload.accepted, true);
  assertEquals(payload.request_id, REQUEST_ID);
  assertEquals(payload.task_id, TASK_ID);
  assertEquals(h.createCalls[0].source_request_id, REQUEST_ID);
  assertEquals(h.createCalls[0].idempotency_key, `support:${REQUEST_ID}`);
});

Deno.test("Issue body luôn chứa marker, model free và ràng buộc Draft PR", () => {
  const body = buildOpenCodeIssueBody({
    id: TASK_ID,
    request_text: "Nội dung",
    source_request_id: null,
  });
  assertStringIncludes(body, OPENCODE_ISSUE_MARKER);
  assertStringIncludes(body, "opencode/deepseek-v4.1-flash-free");
  assertStringIncludes(body, "không tự merge");
  assertStringIncludes(body, "Draft PR");
});
