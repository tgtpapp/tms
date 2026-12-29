import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

/**
 * Contract bảo mật luồng triển khai TMS.
 * Chứng minh bằng static-analysis ci.yml: một commit chứa secret/mã độc
 * bị chặn ở job `changes` (quick gate + full scan) → `ci-gate` đỏ →
 * MỌI job deploy Production (Supabase, thinhphat, tmsadmin) và Preview bị skip.
 * Đồng thời verify full-scan chạy PASS trên chính kho này.
 */
const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const syntax = readFileSync(".github/workflows/ci-workflow-syntax.yml", "utf8");

function jobBlock(name, nextJob) {
  const start = ci.indexOf("\n  " + name + ":");
  assert.notEqual(start, -1, `missing job ${name}`);
  const end = nextJob ? ci.indexOf("\n  " + nextJob + ":", start + 1) : ci.length;
  assert.notEqual(end, -1, `missing following job ${nextJob}`);
  return ci.slice(start, end);
}

test("quick security gate là bước đầu tiên của job changes, trước khi phân loại scope", () => {
  const block = jobBlock("changes", "scope-validation");
  const gateStep = block.indexOf("Chặn nhanh secret trong phần code vừa thêm");
  const classifyStep = block.indexOf("Xác định phần có thay đổi và phân loại theo manifest");
  assert.ok(gateStep !== -1, "changes job phải có bước quick gate");
  assert.ok(classifyStep !== -1, "changes job phải có bước phân loại");
  assert.ok(gateStep < classifyStep, "quick gate phải chạy trước phân loại scope");
  assert.match(block.slice(gateStep, classifyStep), /node \.github\/scripts\/security-quick-gate\.mjs/);
});

test("full security scan toàn kho cũng chạy trong job changes (không chỉ diff)", () => {
  const block = jobBlock("changes", "scope-validation");
  assert.match(block, /node \.github\/scripts\/security-full-scan\.mjs/);
});

test("mọi job deploy Production đều đứng sau ci-gate success", () => {
  for (const [name, next] of [["deploy", "preview"], ["web", "web-fast"], ["web-fast", null], ["admin-deploy", "web"]]) {
    const block = jobBlock(name, next);
    assert.match(block, /needs\.ci-gate\.result == 'success'/, `job ${name} phải yêu cầu ci-gate success`);
    assert.match(block, /needs\.test\.result == 'success'/, `job ${name} phải yêu cầu test job success`);
  }
});

test("job changes thất bại làm ci-gate đỏ (chain: secret → changes FAIL → ci-gate FAIL)", () => {
  const gate = jobBlock("ci-gate", "test");
  assert.match(gate, /CHANGES_RESULT: \$\{\{ needs\.changes\.result \}\}/);
  assert.match(gate, /Không xác định được phạm vi thay đổi/);
  const deploy = jobBlock("deploy", "preview");
  assert.match(deploy, /needs: \[test, changes, ci-gate\]/);
});

test("deploy Supabase và deploy Cloudflare tmsadmin chỉ chạy khi chủ đầu tư phê duyệt (workflow_dispatch + deploy_production)", () => {
  const deploy = jobBlock("deploy", "preview");
  assert.match(deploy, /github\.event_name == 'workflow_dispatch'/);
  assert.match(deploy, /inputs\.deploy_production == true/);
  const admin = jobBlock("admin-deploy", "web");
  assert.match(admin, /github\.event_name == 'workflow_dispatch'/);
  assert.match(admin, /inputs\.deploy_production == true/);
});

test("deploy Supabase chỉ chạy khi có thay đổi backend và không có scope unknown", () => {
  const deploy = jobBlock("deploy", "preview");
  assert.match(deploy, /needs\.changes\.outputs\.unknown != 'true'/);
  assert.match(deploy, /needs\.changes\.outputs\.sb == 'true'/);
});

test("cổng tmsadmin tắt Cloudflare Git auto-deploy: CI là đường deploy duy nhất", () => {
  const admin = jobBlock("admin-deploy", "web");
  assert.match(admin, /production_deployments_enabled'\] = False/);
  assert.match(admin, /Git auto-deploy disabled \(CI deploy only\)/);
});

test("preview PR của hai app đều đứng sau gate riêng của app đó", () => {
  const preview = jobBlock("preview", "admin-preview");
  assert.match(preview, /needs\.tenant-ci-gate\.result == 'success'/);
  const adminPreview = jobBlock("admin-preview", "admin-deploy");
  assert.match(adminPreview, /needs\.admin-ci-gate\.result == 'success'/);
});

test("contract test bảo mật được chạy trong workflow syntax trên mọi push/PR", () => {
  assert.match(syntax, /node --test \.github\/scripts\/security-quick-gate\.test\.mjs/);
  assert.match(syntax, /node --test \.github\/scripts\/security-gate-contract\.test\.mjs/);
});

test("full-scan toàn kho hiện tại PASS (secret/RLS/grant/workflow)", () => {
  const r = spawnSync(process.execPath, [".github/scripts/security-full-scan.mjs"], { encoding: "utf8" });
  assert.equal(r.status, 0, "full scan phải PASS trên kho sạch: " + r.stdout + r.stderr);
  assert.match(r.stdout, /TMS FULL SECURITY SCAN: PASS/);
});

test("quick gate không in giá trị secret khi chặn (fail-closed không lộ dữ liệu)", () => {
  const gate = readFileSync(".github/scripts/security-quick-gate.mjs", "utf8");
  assert.match(gate, /Matched values were intentionally not printed/);
  // biến `value` (nội dung dòng khớp) chỉ được dùng để test pattern, không được đưa vào log
  const valueUses = gate.match(/value/g) ?? [];
  assert.ok(gate.includes("const value = line.slice(1);"), "phải tách value từ dòng diff");
  assert.ok(!/\$\{[^}]*\bvalue\b/.test(gate), "không được nội suy biến value vào template string log");
  assert.ok(!/console\.(log|error)\([^)]*\bvalue\b/.test(gate), "không được in biến value");
});

// ---------------------------------------------------------------------------
// Cảnh báo & giám sát: backup đêm fail phải sinh issue; lỗi phải thành annotation
// ---------------------------------------------------------------------------
const backupWf = readFileSync(".github/workflows/sao-luu-dem.yml", "utf8");
const driftWf = readFileSync(".github/workflows/sv1-sv2-drift.yml", "utf8");
const backupScript = readFileSync(".github/scripts/sao_luu_storage.py", "utf8");

test("backup đêm thất bại phải mở issue cảnh báo (không âm thầm đỏ trên Actions)", () => {
  assert.match(backupWf, /issues: write/);
  assert.match(backupWf, /if: failure\(\)/);
  assert.match(backupWf, /gh issue (create|comment)/);
  assert.match(backupWf, /Cảnh báo: Sao lưu mỗi đêm FAIL/);
});

test("lỗi backup Storage phải phát annotation ::error:: (đọc được qua API, đã lược dữ liệu)", () => {
  assert.match(backupScript, /::error file=\.github\/scripts\/sao_luu_storage\.py::/);
  assert.ok(backupScript.includes("type(error).__name__"), "phải kèm loại lỗi");
  assert.match(backupScript, /https\?:\/\/\\S\+/, "phải lược URL trong thông điệp lỗi");
});

test("drift monitor SV1/SV2 read-only: không migration, không ghi, không failover", () => {
  assert.match(driftWf, /schedule:/);
  assert.match(driftWf, /read-only/i);
  assert.doesNotMatch(driftWf, /db push|db deploy|functions deploy|supabase\s+secrets set|insert into|delete from/i);
  assert.match(driftWf, /select version from supabase_migrations\.schema_migrations/);
  assert.match(driftWf, /not c\.relrowsecurity/);
  assert.match(driftWf, /if: failure\(\)/);
  assert.match(driftWf, /gh issue (create|comment)/);
});

test("drift monitor chặn nhầm đích: chỉ chấp nhận SV2_DATABASE_URL trỏ đúng project SV2", () => {
  assert.match(driftWf, /SV2_DATABASE_URL không trỏ đúng project SV2/);
  assert.match(driftWf, /db\.\{ref\}\.supabase\.co/);
  assert.match(driftWf, /pooler\.supabase\.com/);
});
