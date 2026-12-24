import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ORIGIN = "https://tmsadmin.pages.dev";
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store, private",
  "Vary": "Origin",
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
});

async function readJsonLimited(req: Request, maxBytes = 20_000): Promise<Record<string, unknown> | null> {
  const declared = Number(req.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error("BODY_TOO_LARGE");
  if (!req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("BODY_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : null;
}
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2,"0")).join("");
const sha256 = async (value: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
const service = () => createClient(URL, SERVICE, { auth: { persistSession:false, autoRefreshToken:false } });

async function admin(req: Request) {
  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return null;
  const client = createClient(URL, ANON, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession:false, autoRefreshToken:false },
  });
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) return null;
  const { data: context, error: contextError } = await client.rpc("my_account_context").maybeSingle();
  if (contextError || (context as {is_platform_admin?:boolean}|null)?.is_platform_admin !== true) return null;
  return data.user;
}

async function device(req: Request) {
  const authorization = req.headers.get("Authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(token)) return null;
  const digest = await sha256(token);
  const db = service();
  const { data, error } = await db.rpc("platform_agent_auth", {p_token_hash:digest});
  const row = Array.isArray(data) ? data[0] : null;
  if (error || !row || row.revoked_at) return null;
  return { id: row.id as string, label: row.label as string, db };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, {status:204,headers:cors});
  if (req.method !== "POST") return reply(405,{error:"Chỉ cho phép POST."});
  if (!URL || !ANON || !SERVICE) return reply(503,{error:"Bridge chưa được cấu hình."});
  let body: Record<string, unknown> | null;
  try {
    body = await readJsonLimited(req);
  } catch (error) {
    if (error instanceof Error && error.message === "BODY_TOO_LARGE") return reply(413,{error:"Yêu cầu vượt quá giới hạn 20 KB."});
    return reply(400,{error:"JSON không hợp lệ."});
  }
  if (!body || typeof body.action !== "string") return reply(400,{error:"Yêu cầu không hợp lệ."});

  if (["poll","running","continue","finish"].includes(body.action)) {
    const agent = await device(req);
    if (!agent) return reply(401,{error:"Thiết bị không được xác thực hoặc đã bị thu hồi."});
    const db = agent.db;
    if (body.action === "poll") {
      const {data,error} = await db.rpc("platform_agent_claim_next_job",{p_device_id:agent.id});
      if (error) return reply(503,{error:"Không lấy được công việc."});
      return reply(200,{job:data ?? null});
    }
    const jobId = typeof body.job_id === "string" && /^[0-9a-f-]{36}$/i.test(body.job_id) ? body.job_id : "";
    if (!jobId) return reply(400,{error:"Mã công việc không hợp lệ."});
    if (body.action === "running") {
      const {data,error} = await db.rpc("platform_agent_mark_running",{p_device_id:agent.id,p_job_id:jobId});
      if (error) return reply(503,{error:"Không thể bắt đầu công việc."});
      return reply(200,{accepted:data===true});
    }
    if (body.action === "continue") {
      const {data,error} = await db.rpc("platform_agent_may_continue",{p_device_id:agent.id,p_job_id:jobId});
      if (error) return reply(503,{error:"Không kiểm tra được trạng thái dừng."});
      return reply(200,{continue:data===true});
    }
    const status = body.status === "success" ? "success" : body.status === "failure" ? "failure" : "";
    if (!status) return reply(400,{error:"Trạng thái kết thúc không hợp lệ."});
    const summary = typeof body.summary === "string" ? body.summary.slice(0,8000) : "";
    const errorCode = typeof body.error_code === "string" ? body.error_code.slice(0,80) : "";
    const {data,error} = await db.rpc("platform_agent_finish_job",{
      p_device_id:agent.id,p_job_id:jobId,p_status:status,p_summary:summary,p_error_code:errorCode,
    });
    if (error) return reply(503,{error:"Không ghi được kết quả công việc."});
    return reply(200,{saved:data===true});
  }

  const user = await admin(req);
  if (!user) return reply(403,{error:"Chỉ Super Admin được thao tác."});
  const db = service();

  if (body.action === "create_device") {
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (!label || label.length > 80) return reply(400,{error:"Tên thiết bị phải từ 1 đến 80 ký tự."});
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await sha256(token);
    const {data,error} = await db.rpc("platform_agent_create_device",{
      p_label:label,p_hash:digest,p_prefix:token.slice(0,12),p_created_by:user.id,
    });
    if (error || !data) return reply(503,{error:"Không tạo được thiết bị."});
    return reply(200,{device:data,token_once:token,message:"Lưu token ngay; không thể xem lại."});
  }

  if (body.action === "enqueue") {
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt || prompt.length > 12000) return reply(400,{error:"Nội dung công việc phải từ 1 đến 12.000 ký tự."});
    const {data,error} = await db.rpc("platform_agent_enqueue",{p_prompt:prompt,p_created_by:user.id});
    if (error || !data) return reply(409,{error:"Không tạo được công việc; kiểm tra Agent và Emergency Stop."});
    return reply(200,{job:data});
  }

  if (body.action === "settings") {
    const enabled = body.enabled === true;
    const stop = body.stop_requested === true;
    const {data,error} = await db.rpc("platform_agent_settings_update",{
      p_enabled:enabled,p_stop:stop || !enabled,p_user:user.id,
    });
    if (error) return reply(503,{error:"Không lưu được cấu hình Agent."});
    return reply(200,data);
  }

  if (body.action === "revoke_device") {
    const id = typeof body.device_id === "string" ? body.device_id : "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) return reply(400,{error:"Mã thiết bị không hợp lệ."});
    const {data,error} = await db.rpc("platform_agent_revoke_device",{p_device_id:id,p_actor:user.id});
    if (error) return reply(503,{error:"Không thu hồi được thiết bị."});
    return reply(200,{revoked:data===true});
  }

  if (body.action === "status") {
    const {data,error} = await db.rpc("platform_agent_status");
    if (error || !data) return reply(503,{error:"Không đọc được trạng thái Agent."});
    return reply(200,data);
  }
  return reply(400,{error:"Thao tác không được hỗ trợ."});
});
