// SA05 — Dependency Scanner: phân tích manifest/lockfile thuần túy, không gọi dịch vụ
// bên ngoài. CVE trực tiếp/gián tiếp do Dependabot cung cấp qua GitHub API ở tầng Edge
// (ngoài phạm vi module này); module này bắt các rủi ro chuỗi cung ứng tĩnh: dependency
// từ nguồn ngoài registry, tên giả mạo (typosquatting), bản không ghim, install script,
// và resolved URL trỏ host lạ trong lockfile. Không tải/không thực thi bất cứ thứ gì.

import { stableId, type ScanFinding, type ScanSeverity } from "./scanner.ts";

const EVIDENCE = "Nội dung khớp quy tắc đã được ẩn để tránh lộ credential.";

// Tên phổ biến để đối chiếu giả mạo (chỉ heuristic tĩnh, khoảng cách sửa ≤1).
const POPULAR_PACKAGES = [
  "react", "react-dom", "vue", "next", "nuxt", "angular", "svelte", "typescript", "vite",
  "webpack", "esbuild", "rollup", "parcel", "express", "fastify", "koa", "nestjs", "axios",
  "lodash", "ramda", "moment", "date-fns", "dayjs", "uuid", "zod", "yup", "joi",
  "jest", "vitest", "mocha", "chai", "sinon", "playwright", "cypress", "eslint", "prettier",
  "tailwindcss", "postcss", "bootstrap", "mui", "chakra-ui", "three", "chart.js", "d3",
  "prisma", "@prisma/client", "drizzle-orm", "typeorm", "sequelize", "mongoose", "mongodb",
  "pg", "mysql2", "ioredis", "bullmq", "socket.io", "ws", "graphql", "apollo-server",
  "@supabase/supabase-js", "@supabase/auth-helpers-nextjs", "firebase", "aws-sdk",
  "@aws-sdk/client-s3", "jsonwebtoken", "bcrypt", "bcryptjs", "passport", "oauth", "openid-client",
  "sharp", "snappy", "canvas", "puppeteer", "playwright-core", "selenium-webdriver",
];

function damerauLevenshteinAtMostOne(a: string, b: string): boolean {
  if (a === b) return false;
  const lenDiff = Math.abs(a.length - b.length);
  if (lenDiff > 1) return false;
  if (lenDiff === 1) {
    const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
    let i = 0, j = 0, skipped = false;
    while (i < shorter.length && j < longer.length) {
      if (shorter[i] === longer[j]) { i++; j++; }
      else if (!skipped) { skipped = true; j++; }
      else return false;
    }
    return true;
  }
  // same length: one substitution or one adjacent transposition
  let diffs = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diffs++;
  if (diffs === 1) return true;
  if (diffs === 2) {
    for (let i = 0; i < a.length - 1; i++) {
      if (a[i] !== b[i]) return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
    }
  }
  return false;
}

export function findTyposquatMatches(name: string): string[] {
  const base = name.startsWith("@") ? (name.split("/")[1] ?? name) : name;
  const matches = new Set<string>();
  for (const popular of POPULAR_PACKAGES) {
    if (popular === name) continue;
    const popularBase = popular.startsWith("@") ? (popular.split("/")[1] ?? popular) : popular;
    // Scope-squatting: tên gói trùng tuyệt đối với package phổ biến CÓ scope nhưng dưới
    // scope khác (vd "@evil/supabase-js"). Khoảng cách sửa ở base bằng 0 nên các nhánh
    // DL ở dưới không bao giờ bắt được. Chỉ áp khi popular có scope — uy tín nằm ở cặp
    // scope+name; package hợp lệ cùng base với popular không scope (vd "@types/react"
    // so với "react") không bị báo giả (§36).
    if (popular.startsWith("@") && base === popularBase) {
      matches.add(popular);
      continue;
    }
    if (damerauLevenshteinAtMostOne(name, popular) || damerauLevenshteinAtMostOne(base, popularBase)) {
      matches.add(popular);
    }
  }
  return [...matches].slice(0, 3);
}

function lineOf(content: string, needle: string): number {
  const lines = content.split(/\r?\n/);
  const idx = lines.findIndex(line => line.includes(needle));
  return idx >= 0 ? idx + 1 : 1;
}

function push(findings: ScanFinding[], rule: string, severity: ScanSeverity, path: string, line: number, message: string, key: string) {
  const id = stableId(`${rule}: ${path}: ${key}`);
  if (findings.some(item => item.id === id)) return;
  findings.push({ id, rule, severity, path, line, message, evidence: EVIDENCE });
}

const NON_REGISTRY_SPEC = /^(?:git\+|git:|git@|ssh:\/\/|https?:\/\/|file:|link:|github:|gitlab:|bitbucket:)/i;

export function scanPackageJson(path: string, content: string): ScanFinding[] {
  const findings: ScanFinding[] = [];
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(content) as Record<string, unknown>;
  } catch {
    push(findings, "dep-malformed-manifest", "medium", path, 1, "package.json không đọc được như JSON hợp lệ.", "parse");
    return findings;
  }
  // overrides (npm) / resolutions (yarn) cũng ghim được nguồn ngoài registry nên
  // phải kiểm tra như dependency thường. overrides lồng nhau nhiều cấp (hợp lệ
  // trong npm để ghim dependency gián tiếp) được trải phẳng bằng stack lặp —
  // không trần độ sâu (trần sẽ âm thầm bỏ qua spec sâu hơn trần), không đệ quy
  // (tràn stack). Dữ liệu từ JSON.parse là cây hữu hạn không chu trình nên
  // vòng lặp luôn kết thúc.
  const depSections = ["dependencies", "devDependencies", "optionalDependencies", "overrides", "resolutions"] as const;
  const collectSpecs = (record: Record<string, unknown>, out: Array<[string, unknown]>): void => {
    const stack: Array<Record<string, unknown>> = [record];
    while (stack.length > 0) {
      const current = stack.pop() as Record<string, unknown>;
      for (const [name, rawSpec] of Object.entries(current)) {
        if (typeof rawSpec === "object" && rawSpec !== null && !Array.isArray(rawSpec)) {
          stack.push(rawSpec as Record<string, unknown>);
        } else {
          out.push([name, rawSpec]);
        }
      }
    }
  };
  for (const section of depSections) {
    const deps = parsed[section];
    if (typeof deps !== "object" || deps === null || Array.isArray(deps)) continue;
    const flattened: Array<[string, unknown]> = [];
    collectSpecs(deps as Record<string, unknown>, flattened);
    for (const [name, rawSpec] of flattened) {
      if (typeof rawSpec !== "string") continue;
      const line = lineOf(content, `"${name}"`);
      if (NON_REGISTRY_SPEC.test(rawSpec)) {
        push(findings, "dep-nonregistry-source", "medium", path, line, `Dependency "${name}" lấy từ nguồn ngoài registry npm (git/http/file) — rủi ro chuỗi cung ứng.`, name);
      }
      if (rawSpec.trim() === "latest" || rawSpec.trim() === "*" || rawSpec.trim() === "") {
        push(findings, "dep-unpinned-version", "low", path, line, `Dependency "${name}" không ghim phiên bản (latest/*) — khó tái lập và bất ngờ khi nâng cấp.`, name);
      }
      const squats = findTyposquatMatches(name);
      if (squats.length > 0) {
        push(findings, "dep-typosquat-suspect", "high", path, line, `Tên dependency "${name}" gần giống package phổ biến (${squats.join(", ")}) — nghi ngờ typosquatting, cần xác minh chính tả/chính danh.`, name);
      }
    }
  }
  const scripts = parsed.scripts;
  if (typeof scripts === "object" && scripts !== null && !Array.isArray(scripts)) {
    for (const hook of ["preinstall", "install", "postinstall"]) {
      if (typeof (scripts as Record<string, unknown>)[hook] === "string") {
        push(findings, "dep-install-script", "low", path, lineOf(content, `"${hook}"`), `Manifest có script "${hook}" chạy khi cài đặt — cần rà soát nội dung script.`, hook);
      }
    }
  }
  return findings;
}

const TRUSTED_REGISTRY_HOSTS = new Set(["registry.npmjs.org", "registry.yarnpkg.com", "registry.npmmirror.com"]);

function hostsFromResolvedUrls(content: string): Array<{ host: string; line: number }> {
  const lines = content.split(/\r?\n/);
  const found: Array<{ host: string; line: number }> = [];
  lines.forEach((line, index) => {
    // Chỉ nguồn tải gói thật (resolved/tarball): URL funding/docs trong lockfile
    // (opencollective/tidelift/github sponsors) không phải chuỗi cung ứng.
    if (!line.includes("resolved") && !line.includes("tarball:")) return;
    const match = line.match(/https?:\/\/([^\s"'/]+)/);
    // Bỏ cổng (:443) trước khi đối chiếu host tin cậy — registry kèm cổng mặc
    // định vẫn là registry; userinfo (user@host) không bị ảnh hưởng bởi luật này.
    if (match) found.push({ host: match[1].toLowerCase().replace(/:\d+$/, ""), line: index + 1 });
  });
  return found;
}

export function scanLockfile(path: string, content: string): ScanFinding[] {
  const findings: ScanFinding[] = [];
  const isJsonLockfile = path.endsWith("package-lock.json");
  const hosts = hostsFromResolvedUrls(content);
  const untrusted = new Map<string, number>();
  for (const { host, line } of hosts) {
    if (!TRUSTED_REGISTRY_HOSTS.has(host) && !untrusted.has(host)) untrusted.set(host, line);
  }
  for (const [host, line] of [...untrusted.entries()].slice(0, 5)) {
    push(findings, "dep-lockfile-untrusted-host", "medium", path, line, `Lockfile dùng resolved URL ngoài registry npm tin cậy (host: ${host}).`, host);
  }
  if (isJsonLockfile) {
    const resolvedCount = (content.match(/"resolved"\s*:/g) ?? []).length;
    const integrityCount = (content.match(/"integrity"\s*:/g) ?? []).length;
    if (resolvedCount > 0 && integrityCount === 0) {
      push(findings, "dep-lockfile-no-integrity", "low", path, lineOf(content, "\"resolved\""), "Lockfile không có integrity hash cho các gói đã resolved.", "integrity");
    }
  }
  return findings;
}

export function isLockfilePath(path: string): boolean {
  const base = path.split("/").pop() ?? path;
  return base === "package-lock.json" || base === "pnpm-lock.yaml" || base === "yarn.lock" || base === "bun.lockb";
}

export function isPackageJsonPath(path: string): boolean {
  return (path.split("/").pop() ?? path) === "package.json";
}
