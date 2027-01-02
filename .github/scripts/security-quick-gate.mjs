#!/usr/bin/env node
/**
 * TMS quick security gate.
 * Scans only added lines in the current change set; does not print matched secrets.
 * Fail closed for high-confidence credentials and accidentally committed private keys.
 */
import { execFileSync } from "node:child_process";

const base = process.env.TMS_SECURITY_BASE_SHA;
const head = process.env.TMS_SECURITY_HEAD_SHA || "HEAD";
if (!base || !/^[0-9a-f]{40}$/i.test(base)) {
  console.error("::error::Security gate: thiếu BASE_SHA hợp lệ; từ chối kiểm tra không có baseline.");
  process.exit(2);
}

let diff;
try {
  diff = execFileSync("git", ["diff", "--no-ext-diff", "--unified=0", base + "..." + head, "--"], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
} catch {
  console.error("::error::Security gate: không đọc được diff; fail-closed.");
  process.exit(2);
}

const rules = [
  ["private key", /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/],
  ["GitHub fine-grained token", /\bgithub_pat_[A-Za-z0-9_]{30,}\b/],
  ["Slack token", /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ["Stripe live secret", /\bsk_live_[A-Za-z0-9]{20,}\b/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{30,}\b/],
  ["Supabase secret", /\bsb_secret_[A-Za-z0-9_-]{20,}\b/],
  ["credential assignment", /\b(?:service_role|database_password|db_password|access_token|refresh_token|client_secret)\b\s*[:=]\s*["']?[A-Za-z0-9_./+=-]{24,}/i],
];

const added = [];
let file = "";
for (const line of diff.split("\n")) {
  if (line.startsWith("+++ b/")) {
    file = line.slice(6);
    continue;
  }
  if (!line.startsWith("+") || line.startsWith("+++")) continue;
  const value = line.slice(1);
  if (/^\.env(?:\.|$)/.test(file) && !/^\.env\.(?:example|sample|template)$/.test(file)) {
    added.push({ file, rule: "environment file", line: 0 });
  }
  for (const [name, pattern] of rules) {
    if (pattern.test(value)) added.push({ file, rule: name, line: 0 });
  }
}

if (added.length) {
  const unique = [...new Map(added.map(x => [x.file + "|" + x.rule, x])).values()];
  for (const item of unique) {
    console.error(`::error file=${item.file}::Security gate blocked added ${item.rule}. Remove the credential/material; rotate it if it was real.`);
  }
  console.error("TMS QUICK SECURITY GATE: BLOCKED. Matched values were intentionally not printed.");
  process.exit(1);
}

console.log("TMS QUICK SECURITY GATE: PASS — no high-confidence credential patterns or committed .env files in added lines.");
