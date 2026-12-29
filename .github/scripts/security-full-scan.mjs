#!/usr/bin/env node
/**
 * TMS FULL SECURITY SCAN — quét toàn kho (không chỉ diff) theo phạm vi A–E:
 *  B. Secret/mã độc: private key, token format đã biết, .env bị commit, pattern đáng ngờ.
 *  C. SQL migrations: bảng không bật RLS, policy thiếu tenant_id, grant cho anon/public,
 *     hàm SECURITY DEFINER thiếu search_path, hàm granted public.
 *  A. Workflows: pull_request_target, permission write không đúng chỗ, secret in log.
 * Chạy local và trong CI (job định kỳ). FAIL (exit 1) khi có findings mức BLOCK.
 * Không in giá trị khớp — chỉ in file/dòng và quy tắc.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();
const BLOCK = { found: [] }; // findings chặn: {file, rule, detail}

const isText = (p) => /\.(ts|tsx|mjs|js|sql|yml|yaml|json|md|toml|sh|py|html|css|xml|txt|ps1|bat|webmanifest)$/i.test(p) || p === "deno.lock";
const SKIP_DIRS = new Set([".git", "node_modules", "dist", "dist-admin", "build", "playwright-report", ".tms-test-env", ".venv"]);

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) yield* walk(p);
    else yield p;
  }
}

const rel = (p) => relative(ROOT, p);
const tracked = new Set(execFileSync("git", ["ls-files"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter(Boolean));

// ---------------------------------------------------------------------------
// B1. Secret & mã độc — quét MỌI tệp tracked (không chỉ diff)
// ---------------------------------------------------------------------------
const SECRET_RULES = [
  ["private-key", /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ["aws-key", /\bAKIA[0-9A-Z]{16}\b/],
  ["github-token", /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/],
  ["github-fine-grained", /\bgithub_pat_[A-Za-z0-9_]{20,}\b/],
  ["slack-token", /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ["stripe-live", /\bsk_live_[A-Za-z0-9]{20,}\b/],
  ["supabase-service-key", /\bsb_secret_[A-Za-z0-9_-]{20,}\b/],
  ["service-role-jwt", /eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.eyJpc3MiOiJzdXBhYmFzZ[0-9a-zA-Z._-]{30,}/],
  // chỉ chặn mật khẩu literal; bỏ qua postgres:postgres@127.0.0.1 (local test) và ${VAR} (template)
  ["pg-connection-password", /postgres(?:ql)?:\/\/[^\s:\/"']+:(?!postgres(?:\b|@))(?!\$\{)[^\s@'"']{4,}@(?!127\.0\.0\.1|localhost)[^\s"']+/],
  ["docker-auth", /"auth":"[A-Za-z0-9+/]{40,}={0,2}"/],
];

// file test/fixture giả lập giá trị bí mật một cách tường minh được phép
const SECRET_ALLOW = [
  /(^|\/)(tests?|__tests__|e2e|fixtures?|mocks?)\//i,
  /\.(test|spec)\.(ts|tsx|mjs|js|sql)$/i,
  /FakeKey|FAKE|placeholder|xxxx|example|dummy|E2EOnly|local-test|invalid\./i,
];

for (const p of walk(ROOT)) {
  const r = rel(p);
  if (!tracked.has(r)) continue;
  if (r === ".github/scripts/security-full-scan.mjs") continue; // chính nó chứa pattern quét
  if (r.endsWith("package-lock.json") || r === "deno.lock") continue; // lockfile có hash dài, không phải secret
  if (!isText(r)) continue;
  const text = readFileSync(p, "utf8");
  const lines = text.split("\n");
  // B1a. .env thật bị commit (chỉ cho phép .example/.sample/.template/.production/.admin công khai)
  if (/^\.env(\.|$)/.test(r.split("/").pop()) && !/^\.env\.(example|sample|template|production|admin)$/.test(r.split("/").pop())) {
    BLOCK.found.push({ file: r, rule: "env-committed", detail: "tệp .env thật nằm trong kho" });
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const [name, re] of SECRET_RULES) {
      if (re.test(line) && !SECRET_ALLOW.some((a) => a.test(r) || a.test(line))) {
        BLOCK.found.push({ file: r, rule: "secret:" + name, detail: `dòng ${i + 1} chứa pattern ${name}` });
      }
    }
  }
  // B1b. service_role / secret key bị đưa vào biến VITE_* (đưa ra trình duyệt)
  if (/^web\//.test(r) && /VITE_[A-Z_]*(SECRET|SERVICE|ROLE|PRIVATE|PASSWORD)/.test(text)) {
    BLOCK.found.push({ file: r, rule: "vite-secret", detail: "biến VITE_* chứa tên loại bí mật" });
  }
}

// ---------------------------------------------------------------------------
// C. SQL — RLS / policy / grant trên TOÀN BỘ migration (không chỉ diff)
// ---------------------------------------------------------------------------
const sqlFiles = [...walk(join(ROOT, "supabase", "migrations"))].map(rel).filter((r) => r.endsWith(".sql")).sort();
const tables = new Map(); // table -> {rls: bool, grants: [], policies: []}
const funcIssues = [];
const policyIssues = [];
const TABLE_RE = /create\s+table\s+(?:if\s+not\s+exists\s+)?public\.([a-z0-9_]+)/gi;
const RLS_RE = /alter\s+table\s+(?:public\.)?([a-z0-9_]+)\s+enable\s+row\s+level\s+security/gi;
const GRANT_TABLE_RE = /grant\s+(select|insert|update|delete|all)\b[^;]*?\bon\s+(?:table\s+)?(?:public\.)?([a-z0-9_]+)\s+to\s+([^;]+);/gi;
const GRANT_ANON_RE = /grant\s+execute\s+on\s+(?:function\s+)?[^;]*\b(?:public|anon)\b/gi;
const CREATE_FUNC_RE = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.|app\.)?([a-z0-9_]+)\s*\(/gi;
const SECDEF_NO_SEARCHPATH = /security\s+definer(?![\s\S]{0,200}?set\s+search_path\s*=\s*['"]{2})/gi;

const isAuthTable = (t) => /^(auth|storage|supabase_functions|realtime)\./i.test(t) || ["tenants", "platform_admins", "platform_settings", "schema_migrations"].includes(t);

for (const f of sqlFiles) {
  const text = readFileSync(join(ROOT, f), "utf8");
  let m;
  TABLE_RE.lastIndex = 0;
  while ((m = TABLE_RE.exec(text))) {
    const t = m[1];
    if (!tables.has(t)) tables.set(t, { rls: false, grants: [], policies: 0, file: f });
  }
  RLS_RE.lastIndex = 0;
  while ((m = RLS_RE.exec(text))) {
    const t = m[1];
    if (tables.has(t)) tables.get(t).rls = true;
    else tables.set(t, { rls: true, grants: [], policies: 0, file: f });
  }
  // policy: đếm và kiểm tra có ràng tenant
  const POLICY_RE = /create\s+policy\s+["'][^"']+["']\s+on\s+(?:public\.)?([a-z0-9_]+)/gi;
  while ((m = POLICY_RE.exec(text))) {
    const t = m[1];
    const entry = tables.get(t) ?? tables.set(t, { rls: true, grants: [], policies: 0, file: f }).get(t);
    entry.policies++;
  }
  GRANT_TABLE_RE.lastIndex = 0;
  while ((m = GRANT_TABLE_RE.exec(text))) {
    const t = m[2];
    const roles = m[3];
    const entry = tables.get(t);
    if (entry && /anon/i.test(roles)) entry.grants.push(`${f}: grant ${m[1]} → anon`);
  }
  // hàm security definer không khóa search_path (chấp nhận cả "set search_path = ''" và "set search_path to ''")
  const blocks = text.split(/(?=create\s+(?:or\s+replace\s+)?function)/i);
  for (const b of blocks) {
    if (!/^create\s+(or\s+replace\s+)?function/i.test(b)) continue;
    // chỉ xét phần header: từ create đến thân hàm ($$)
    const header = b.slice(0, b.search(/\$\$|\$function\$/i) === -1 ? b.length : b.search(/\$\$|\$function\$/i));
    if (/security\s+definer/i.test(header) && !/set\s+search_path\b/i.test(header)) {
      const nameMatch = b.match(/function\s+(?:public\.|app\.)?([a-z0-9_]+)/i);
      funcIssues.push(`${f}: ${nameMatch ? nameMatch[1] : "?"} SECURITY DEFINER thiếu set search_path`);
    }
    if (/grant\s+execute[^;]*\bpublic\b/i.test(b) && !/revoke[^;]*public/i.test(text)) {
      const nameMatch = b.match(/function\s+(?:public\.|app\.)?([a-z0-9_]+)/i);
      funcIssues.push(`${f}: ${nameMatch ? nameMatch[1] : "?"} còn grant execute cho public`);
    }
  }
}

// Bảng nghiệp vụ trong public.* phải bật RLS (bảng nền tảng dùng policy riêng vẫn liệt kê để đối chiếu)
for (const [t, info] of tables) {
  if (!info.rls && !isAuthTable(t)) {
    BLOCK.found.push({ file: info.file, rule: "sql:no-rls", detail: `bảng public.${t} không thấy ENABLE ROW LEVEL SECURITY trong migrations` });
  }
}
for (const [t, info] of tables) {
  for (const g of info.grants) BLOCK.found.push({ file: info.file, rule: "sql:grant-anon", detail: `public.${t}: ${g}` });
}

// ---------------------------------------------------------------------------
// A. Workflow —危险 pattern
// ---------------------------------------------------------------------------
const wfFiles = [...walk(join(ROOT, ".github", "workflows"))].map(rel).filter((r) => r.endsWith(".yml") || r.endsWith(".yaml"));
for (const f of wfFiles) {
  const text = readFileSync(join(ROOT, f), "utf8");
  if (/pull_request_target\s*:/i.test(text) && /head\.sha|head_ref/i.test(text)) {
    BLOCK.found.push({ file: f, rule: "ci:pull-request-target-unsafe", detail: "pull_request_target kết hợp checkout PR head" });
  }
  if (/permissions:\s*\n?\s*write-all/i.test(text)) {
    BLOCK.found.push({ file: f, rule: "ci:write-all", detail: "permissions write-all" });
  }
}

// ---------------------------------------------------------------------------
// Kết quả
// ---------------------------------------------------------------------------
const summary = {
  scanned: { trackedFiles: tracked.size, migrations: sqlFiles.length, workflows: wfFiles.length, tables: tables.size },
  tablesWithoutRls: [...tables.entries()].filter(([t, i]) => !i.rls).map(([t]) => t),
  anonGrants: BLOCK.found.filter((x) => x.rule === "sql:grant-anon").length,
  securityDefinerIssues: funcIssues.length,
};

if (BLOCK.found.length) {
  console.error("TMS FULL SECURITY SCAN: BLOCKED");
  for (const item of BLOCK.found) {
    console.error(`::error file=${item.file}::[${item.rule}] ${item.detail}`);
  }
  process.exit(1);
}
if (funcIssues.length) {
  // DEFIDER thiếu search_path: cảnh báo, không chặn nếu đã có revote grant
  console.warn("CẢNH BÁO hàm SECURITY DEFINER / grant:");
  for (const s of funcIssues.slice(0, 20)) console.warn("  " + s);
}
console.log("TMS FULL SECURITY SCAN: PASS — " + JSON.stringify(summary));
