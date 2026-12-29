// Dấu vân tay (fingerprint) của mọi đầu vào quyết định việc cài đặt / dựng / chạy thử.
//
// Nguyên tắc: một khóa cache chỉ được dùng lại khi TOÀN BỘ đầu vào liên quan còn nguyên.
// Khóa càng hẹp (ít đầu vào) thì càng dễ tái sử dụng sai — nên mỗi thành phần chỉ băm
// đúng những tệp thực sự ảnh hưởng tới nó.
import fs from 'node:fs';
import { loadProjectPolicy } from './policy.mjs';
import path from 'node:path';
import { hashFileSet, nodeVersion, platformKey, shortHash, walkFiles, readJson } from './util.mjs';

/** Tăng khi cách tính khóa thay đổi → mọi khóa cũ tự động mất hiệu lực. */
export const FINGERPRINT_VERSION = 'v1';

const PLAYWRIGHT_BROWSER_PACKAGES = ['playwright', '@playwright/test'];

function packageVersion(root, name) {
  const lock = readJson(path.resolve(root, 'web/package-lock.json'), null);
  if (!lock?.packages) return 'unknown';
  const entry = lock.packages[`node_modules/${name}`];
  return entry?.version ?? lock.packages[`node_modules/${name}`]?.resolved?.split('/').pop() ?? 'unknown';
}

/** Dependency frontend: chỉ phụ thuộc lockfile + phiên bản Node + hệ điều hành. */
export function depsInputs(root) {
  const files = ['web/package.json', 'web/package-lock.json'];
  const digest = hashFileSet(root, files);
  return { files, digest: digest.digest, meta: { node: nodeVersion(), platform: platformKey() } };
}

/** Trình duyệt Playwright: phụ thuộc phiên bản gói + hệ điều hành, không phụ thuộc mã nguồn. */
export function browserInputs(root) {
  const versions = PLAYWRIGHT_BROWSER_PACKAGES.map((name) => `${name}@${packageVersion(root, name)}`);
  const digest = hashFileSet(root, ['web/package-lock.json']);
  return { files: ['web/package-lock.json'], digest: digest.digest, meta: { versions: versions.join(','), platform: platformKey() } };
}

/** Database/migration test: chỉ migration, seed và cấu hình Supabase. */
export function databaseInputs(root) {
  const migrations = walkFiles(root, ['supabase/migrations']);
  const files = [
    'supabase/config.toml',
    'supabase/seed.sql',
    ...migrations
  ];
  const digest = hashFileSet(root, files);
  return { files, digest: digest.digest, meta: { migrations: migrations.length } };
}

/** Build giao diện: mã nguồn web + cấu hình dựng + dependency + tệp môi trường công khai. */
export function buildInputs(root) {
  const sources = walkFiles(root, [
    'web/src',
    'web/public',
    'web/index.html',
    'web/admin.html',
    'web/vite.config.ts',
    'web/tsconfig.json',
    'web/package.json',
    'web/package-lock.json',
    'web/.env.production',
    'web/.env.admin',
    'extension/vexere-tab-reader',
    'web/scripts'
  ]);
  const digest = hashFileSet(root, sources);
  return { files: sources, digest: digest.digest, meta: { sources: sources.length } };
}

/** Edge Function: mã nguồn Supabase Functions + manifest Deno. */
export function edgeInputs(root) {
  const sources = walkFiles(root, ['supabase/functions']);
  const all = [...sources, 'deno.json', 'deno.lock', 'supabase/config.toml'];
  const digest = hashFileSet(root, all);
  return { files: all, digest: digest.digest, meta: { sources: sources.length } };
}

/** Toàn bộ công cụ môi trường: đổi là mọi quyết định tái sử dụng phải xét lại. */
export function toolingInputs(root) {
  const files = walkFiles(root, ['.github/scripts/test-env']);
  const digest = hashFileSet(root, files);
  return { files, digest: digest.digest, meta: { files: files.length } };
}

/**
 * Bộ khóa cache đầy đủ, kèm chuỗi khóa sẵn dùng cho `actions/cache`:
 * `<prefix>-<os>-<hash>` — cùng tiền tố với khóa Playwright đang dùng trong ci.yml
 * để cache cũ (nếu có) vẫn được tái sử dụng thay vì tạo hệ cache thứ hai.
 */
export function fingerprint(root, { os = platformKey() } = {}) {
  const deps = depsInputs(root);
  const browsers = browserInputs(root);
  const database = databaseInputs(root);
  const build = buildInputs(root);
  const edge = edgeInputs(root);
  const tooling = toolingInputs(root);
  const policy = loadProjectPolicy(root);

  const parts = {
    deps, browsers, database, build, edge, tooling,
    policy: { files: Object.keys(policy.sources), digest: policy.fingerprint, meta: { sources: Object.keys(policy.sources).length, valid: policy.ok } }
  };
  const keys = {
    deps: shortHash(`${FINGERPRINT_VERSION}|deps|${deps.digest}|${deps.meta.node}|${deps.meta.platform}`),
    nodeModules: shortHash(`${FINGERPRINT_VERSION}|node_modules|${deps.digest}|${deps.meta.node}|${deps.meta.platform}`),
    browsers: shortHash(`${FINGERPRINT_VERSION}|browsers|${browsers.meta.versions}|${browsers.meta.platform}`),
    database: shortHash(`${FINGERPRINT_VERSION}|database|${database.digest}`),
    build: shortHash(`${FINGERPRINT_VERSION}|build|${build.digest}|${deps.meta.node}`),
    edge: shortHash(`${FINGERPRINT_VERSION}|edge|${edge.digest}`),
    tooling: shortHash(`${FINGERPRINT_VERSION}|tooling|${tooling.digest}`),
    policy: shortHash(`${FINGERPRINT_VERSION}|policy|${policy.fingerprint}`)
  };

  const cacheKeys = {
    nodeModules: `tms-node-modules-${os}-${keys.nodeModules}`,
    // Giữ đúng tiền tố khóa Playwright hiện có trong ci.yml để không làm mất cache đang ấm.
    playwright: `playwright-${process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux'}-${browsers.digest}`
  };

  return {
    version: FINGERPRINT_VERSION,
    environment: { node: deps.meta.node, platform: platformKey() },
    keys,
    cacheKeys,
    inputs: Object.fromEntries(
      Object.entries(parts).map(([name, value]) => [name, { digest: value.digest, files: value.files.length, ...value.meta }])
    ),
    detail: parts
  };
}

/** Dùng cho `doctor`: báo cáo đầu vào nào lớn bất thường (gợi ý thu hẹp khóa). */
export function fingerprintSummary(fingerprintResult) {
  return Object.entries(fingerprintResult.inputs)
    .map(([name, value]) => ({ component: name, files: value.files ?? 0, hash: value.digest }))
    .sort((a, b) => b.files - a.files);
}

export function exists(root, rel) {
  return fs.existsSync(path.resolve(root, rel));
}
