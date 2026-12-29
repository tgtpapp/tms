// Health check mọi thành phần của môi trường kiểm thử.
//
// Ba trạng thái, không có "màu xám":
//   ok      — thành phần có mặt và đúng như trạng thái mong đợi
//   skipped — thành phần không áp dụng (ví dụ: chưa yêu cầu chạy Supabase)
//   failed  — thành phần được yêu cầu nhưng hỏng/thiếu → job phải đỏ
// `--require` nâng `skipped` thành `failed` để không ai lặng lẽ bỏ qua thành phần bắt buộc.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { formatMs, toolVersion, which } from './util.mjs';
import { fingerprint } from './fingerprint.mjs';
import { verifyInstalledTree } from './installed-tree.mjs';

const MIN_NODE_MAJOR = 22;

function check(name, status, detail, extra = {}) {
  return { name, status, detail, ...extra };
}

export function probeTcp(port, host = '127.0.0.1', timeoutMs = 2000) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host);
  });
}

export async function probeHttp(url, { timeoutMs = 3000, method = 'GET', headers = {} } = {}) {
  const startedAt = Date.now();
  try {
    const response = await fetch(url, { method, headers, signal: AbortSignal.timeout(timeoutMs) });
    return { ok: response.status < 500, status: response.status, durationMs: Date.now() - startedAt };
  } catch (error) {
    return { ok: false, status: 0, error: String(error?.message ?? error), durationMs: Date.now() - startedAt };
  }
}

/**
 * Dependencies frontend đã cài và khớp lockfile chưa.
 * Dùng đúng bộ xác minh của `cli.mjs verify-deps` (marker + `.package-lock.json` +
 * `npm ls --depth=0`). Trước đây health có luật riêng, dễ dãi hơn: chỉ cần thấy
 * `web/node_modules/.bin` là báo "đã cài", nên một cây thiếu gói vẫn xanh trong khi
 * `bootstrap` lại coi là hỏng — hai đường nói hai kiểu về cùng một cây.
 */
export function depsStatus(repoRoot) {
  const modules = path.join(repoRoot, 'web/node_modules');
  if (!fs.existsSync(modules)) return { ok: false, detail: 'web/node_modules chưa có' };
  let expectedKey = null;
  try {
    expectedKey = fingerprint(repoRoot).cacheKeys.nodeModules;
  } catch {
    expectedKey = null;
  }
  const result = verifyInstalledTree({ repoRoot, expectedKey });
  if (!result.ok) return { ok: false, detail: `node_modules không dùng được: ${result.reason}` };
  const key = expectedKey ? String(expectedKey).slice(0, 12) : 'thiếu khóa';
  return { ok: true, detail: `node_modules khớp khóa ${key}…` };
}

/**
 * Chạy toàn bộ health check.
 * `expect` cho biết những gì PHẢI đang chạy: `{ stack: true, build: true, preview: true }`.
 */
export async function runHealth({
  repoRoot, envId, ports, expect = {}, require: required = [], depsDir
}) {
  const checks = [];
  const requireSet = new Set(required);

  const finalize = (item) => {
    if (item.status === 'skipped' && requireSet.has(item.name)) {
      return { ...item, status: 'failed', detail: `${item.detail} (bắt buộc theo --require)` };
    }
    return item;
  };

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  checks.push(
    nodeMajor >= MIN_NODE_MAJOR
      ? check('node', 'ok', `Node ${process.versions.node}`)
      : check('node', 'failed', `Node ${process.versions.node} < ${MIN_NODE_MAJOR}`)
  );

  const deps = depsStatus(depsDir ?? repoRoot);
  checks.push(check('deps', deps.ok ? 'ok' : 'failed', deps.detail));

  for (const [name, binary, args] of [
    ['git', 'git', ['--version']],
    ['supabase-cli', 'supabase', ['--version']],
    ['deno', 'deno', ['--version']],
    ['psql', 'psql', ['--version']],
    ['docker', 'docker', ['--version']]
  ]) {
    const version = toolVersion(binary, args);
    checks.push(version ? check(name, 'ok', version) : check(name, 'skipped', `không có ${binary} trong PATH`));
  }

  const dockerCli = checks.find((item) => item.name === 'docker')?.status === 'ok';
  if (dockerCli) {
    const daemon = await probeDockerDaemon();
    checks.push(daemon.ok ? check('docker-daemon', 'ok', 'daemon phản hồi') : check('docker-daemon', 'failed', daemon.detail));
  } else {
    checks.push(check('docker-daemon', 'skipped', 'không có docker CLI'));
  }

  if (!ports) {
    checks.push(check('ports', 'skipped', 'chưa cấp cổng (chưa start)'));
  } else {
    checks.push(check('ports', 'ok', `api=${ports.api} db=${ports.db} studio=${ports.studio} preview=${ports.preview}`));
  }

  const stackExpected = expect.stack === true;
  if (stackExpected) {
    if (!ports) {
      checks.push(check('supabase-api', 'failed', 'yêu cầu stack nhưng chưa có bộ cổng'));
    } else {
      const authHealth = await probeHttp(`http://127.0.0.1:${ports.api}/auth/v1/health`);
      checks.push(
        authHealth.ok
          ? check('supabase-api', 'ok', `Auth health HTTP ${authHealth.status} · ${formatMs(authHealth.durationMs)}`)
          : check('supabase-api', 'failed', `Auth health lỗi: ${authHealth.error ?? `HTTP ${authHealth.status}`}`)
      );
      const dbOpen = await probeTcp(ports.db);
      checks.push(dbOpen ? check('supabase-db', 'ok', `TCP ${ports.db} mở`) : check('supabase-db', 'failed', `TCP ${ports.db} đóng`));
      const rest = await probeHttp(`http://127.0.0.1:${ports.api}/rest/v1/`);
      checks.push(
        rest.status > 0 && rest.status < 500
          ? check('supabase-rest', 'ok', `REST HTTP ${rest.status}`)
          : check('supabase-rest', 'failed', `REST lỗi: ${rest.error ?? `HTTP ${rest.status}`}`)
      );
    }
  } else {
    checks.push(check('supabase-api', 'skipped', 'không yêu cầu stack Supabase'));
    checks.push(check('supabase-db', 'skipped', 'không yêu cầu stack Supabase'));
    checks.push(check('supabase-rest', 'skipped', 'không yêu cầu stack Supabase'));
  }

  const distIndex = path.join(repoRoot, 'web/dist/index.html');
  if (expect.build === true) {
    checks.push(
      fs.existsSync(distIndex)
        ? check('web-build', 'ok', 'web/dist/index.html có mặt')
        : check('web-build', 'failed', 'thiếu web/dist/index.html (chưa build)')
    );
  } else {
    checks.push(
      fs.existsSync(distIndex)
        ? check('web-build', 'ok', 'web/dist có sẵn từ lần trước')
        : check('web-build', 'skipped', 'chưa build (không yêu cầu)')
    );
  }

  if (expect.preview === true && ports) {
    const preview = await probeHttp(`http://127.0.0.1:${ports.preview}/`);
    checks.push(
      preview.ok ? check('preview', 'ok', `HTTP ${preview.status}`) : check('preview', 'failed', `preview lỗi: ${preview.error ?? preview.status}`)
    );
  } else {
    checks.push(check('preview', 'skipped', 'không yêu cầu preview'));
  }

  const finalized = checks.map(finalize);
  return { envId, checks: finalized, ok: finalized.every((item) => item.status !== 'failed') };
}

async function probeDockerDaemon() {
  const { spawnSync } = await import('node:child_process');
  const probe = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', timeout: 15000 });
  if (probe.status === 0) return { ok: true, detail: (probe.stdout ?? '').trim() };
  return { ok: false, detail: `docker info lỗi: ${(probe.stderr ?? '').trim().split('\n')[0] || 'không phản hồi'}` };
}

export function healthSummaryLines(result) {
  const icons = { ok: 'OK', skipped: 'SKIP', failed: 'FAIL' };
  return result.checks.map((item) => `${(icons[item.status] ?? item.status).padEnd(4)} ${item.name}: ${item.detail}`);
}

export { which };
