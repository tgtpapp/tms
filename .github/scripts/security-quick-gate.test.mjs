import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Chứng minh hành vi thật của TMS quick security gate:
 *  - chặn secret được thêm vào diff (exit 1, không in giá trị khớp)
 *  - chặn tệp .env thật được commit (exit 1)
 *  - không chặn secret chỉ còn ở baseline cũ (chỉ quét dòng thêm)
 *  - PASS khi diff sạch (exit 0)
 *  - fail-closed khi thiếu BASE_SHA (exit 2) hoặc diff không đọc được (exit 2)
 * Chạy trên repo git tạm, không dùng dữ liệu thật.
 */
const GATE = join(process.cwd(), ".github", "scripts", "security-quick-gate.mjs");

function sh(cwd, cmd, args) {
  return spawnSync(cmd, args, { cwd, encoding: "utf8" });
}

function makeRepo() {
  const dir = mkdtempSync(join(tmpdir(), "tmsgate-"));
  sh(dir, "git", ["init", "-q"]);
  sh(dir, "git", ["config", "user.email", "test@tms.invalid"]);
  sh(dir, "git", ["config", "user.name", "Gate Test"]);
  writeFileSync(join(dir, "a.txt"), "base\n");
  sh(dir, "git", ["add", "."]);
  sh(dir, "git", ["commit", "-qm", "base"]);
  return dir;
}

function runGate(dir, base) {
  const env = { ...process.env };
  if (base === undefined) delete env.TMS_SECURITY_BASE_SHA;
  else env.TMS_SECURITY_BASE_SHA = base;
  return spawnSync(process.execPath, [GATE], { cwd: dir, encoding: "utf8", env });
}

const HEAD = (dir) => sh(dir, "git", ["rev-parse", "HEAD"]).stdout.trim();

// ---------------------------------------------------------------------------
test("gate blocks a credential committed in added lines (exit 1, giá trị không bị in)", () => {
  const dir = makeRepo();
  try {
    const base = HEAD(dir);
    writeFileSync(join(dir, "leak.ts"), 'const t = "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop";\n');
    sh(dir, "git", ["add", "."]);
    sh(dir, "git", ["commit", "-qm", "leak"]);
    const r = runGate(dir, base);
    assert.equal(r.status, 1, "phải exit 1 khi có secret: " + r.stderr);
    assert.match(r.stderr, /TMS QUICK SECURITY GATE: BLOCKED/);
    assert.match(r.stderr, /GitHub token/);
    assert.ok(!r.stderr.includes("ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ"), "không được in giá trị secret ra log");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gate blocks a private key committed in added lines", () => {
  const dir = makeRepo();
  try {
    const base = HEAD(dir);
    writeFileSync(join(dir, "k.pem"), "-----BEGIN RSA PRIVATE KEY-----\nMIIEfaket\n-----END RSA PRIVATE KEY-----\n");
    sh(dir, "git", ["add", "."]);
    sh(dir, "git", ["commit", "-qm", "key"]);
    const r = runGate(dir, base);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /private key/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gate blocks committing a real .env file", () => {
  const dir = makeRepo();
  try {
    const base = HEAD(dir);
    writeFileSync(join(dir, ".env"), "SECRET=1\n");
    sh(dir, "git", ["add", "."]);
    sh(dir, "git", ["commit", "-qm", "env"]);
    const r = runGate(dir, base);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /environment file/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gate allows .env.example and does not flag removed lines", () => {
  const dir = makeRepo();
  try {
    const base = HEAD(dir);
    writeFileSync(join(dir, ".env.example"), "VITE_APP_NAME=TMS\n");
    writeFileSync(join(dir, "note.md"), "clean\n");
    sh(dir, "git", ["add", "."]);
    sh(dir, "git", ["commit", "-qm", "clean"]);
    const r = runGate(dir, base);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /QUICK SECURITY GATE: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gate ignores a credential that only exists in the old baseline (scan added lines only)", () => {
  const dir = makeRepo();
  try {
    writeFileSync(join(dir, "old.txt"), 'legacy = "xoxb-1234567890-FAKEFAKEFAKE"\n');
    sh(dir, "git", ["add", "."]);
    sh(dir, "git", ["commit", "-qm", "legacy"]);
    const base = HEAD(dir);
    writeFileSync(join(dir, "new.txt"), "clean addition\n");
    sh(dir, "git", ["add", "."]);
    sh(dir, "git", ["commit", "-qm", "clean"]);
    const r = runGate(dir, base);
    assert.equal(r.status, 0, "chỉ quét dòng thêm; secret cũ nằm ngoài phạm vi quick gate");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gate fail-closed: missing BASE_SHA exits 2, refusing to scan without baseline", () => {
  const dir = makeRepo();
  try {
    const r = runGate(dir, undefined);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /BASE_SHA/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gate fail-closed: non-ancestor base diff exits 2", () => {
  const dir = makeRepo();
  try {
    const r = runGate(dir, "0".repeat(40));
    assert.equal(r.status, 2, r.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
