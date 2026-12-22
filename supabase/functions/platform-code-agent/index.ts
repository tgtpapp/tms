import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import {
  createPlatformCodeAgentHandler,
  json,
  type CodingTaskRow,
  type CreateTaskRpcResult,
  type PlatformCodeAgentAuth,
  type PlatformCodeAgentStore,
} from "./core.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GITHUB_TOKEN = Deno.env.get("GITHUB_AGENT_TOKEN") ?? Deno.env.get("GITHUB_TOKEN") ?? "";

const CONFIG_ERROR = !SUPABASE_URL || !ANON_KEY || !SERVICE_KEY
  ? "Thiếu cấu hình Supabase cho Edge Function platform-code-agent."
  : undefined;

function userClient(authHeader: string) {
  return createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

let cachedService: ReturnType<typeof createClient> | null = null;
function service() {
  if (!cachedService) {
    cachedService = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedService;
}

const auth: PlatformCodeAgentAuth = {
  async getUser(authHeader) {
    const { data, error } = await userClient(authHeader).auth.getUser();
    if (error || !data.user) return null;
    return { id: data.user.id };
  },
  async getAccountContext(authHeader) {
    const { data, error } = await userClient(authHeader).rpc("my_account_context").maybeSingle();
    if (error) return null;
    return data as { is_platform_admin?: boolean } | null;
  },
  async createTask(authHeader, input) {
    const { data, error } = await userClient(authHeader).rpc("platform_coding_task_create", {
      p_request_text: input.request_text,
      p_idempotency_key: input.idempotency_key,
      p_source_request_id: input.source_request_id,
    });
    return {
      data: data as CreateTaskRpcResult[] | CreateTaskRpcResult | null,
      error: error ? { message: error.message, code: error.code } : null,
    };
  },
};

const store: PlatformCodeAgentStore = {
  async getTask(id) {
    const { data, error } = await service()
      .from("platform_coding_tasks")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as CodingTaskRow | null) ?? null;
  },
  async getTaskBySourceRequest(sourceId) {
    const { data, error } = await service()
      .from("platform_coding_tasks")
      .select("*")
      .eq("source_request_id", sourceId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as CodingTaskRow | null) ?? null;
  },
  async listActiveTasks() {
    const [active, pendingChecks] = await Promise.all([
      service()
        .from("platform_coding_tasks")
        .select("*")
        .in("status", ["queued", "running"])
        .order("created_at", { ascending: false })
        .limit(10),
      service()
        .from("platform_coding_tasks")
        .select("*")
        .eq("status", "completed")
        .contains("checks", { state: "pending" })
        .order("updated_at", { ascending: false })
        .limit(5),
    ]);
    if (active.error) throw new Error(active.error.message);
    if (pendingChecks.error) throw new Error(pendingChecks.error.message);
    const merged = new Map<string, CodingTaskRow>();
    for (const row of [...(active.data ?? []), ...(pendingChecks.data ?? [])] as CodingTaskRow[]) {
      merged.set(row.id, row);
    }
    return [...merged.values()];
  },
  async updateTask(id, patch) {
    const { error } = await service()
      .from("platform_coding_tasks")
      .update(patch)
      .eq("id", id);
    if (error) throw new Error(error.message);
  },
  async getCodeRequest(id) {
    const { data, error } = await service()
      .from("platform_code_requests")
      .select("id,status,request_text,context")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  },
};

const handler = createPlatformCodeAgentHandler({
  fetch,
  githubToken: GITHUB_TOKEN,
  auth,
  store,
  configError: CONFIG_ERROR,
});

Deno.serve(async (req) => {
  try {
    return await handler(req);
  } catch (error) {
    return json(500, { error: error instanceof Error ? error.message : String(error) });
  }
});
