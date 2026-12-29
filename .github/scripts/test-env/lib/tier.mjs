// Lập kế hoạch chạy kiểm thử theo tầng, tái sử dụng đúng các script chọn lọc đã có
// trong repo (classify-module-scope, run-module-unit-tests, list-module-e2e) —
// không tạo hệ chọn test thứ hai.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SCRIPTS_DIR = path.resolve(here, '..');
export const CLASSIFIER = path.resolve(here, '../classify-module-scope.mjs');
export const MODULE_UNIT_RUNNER = path.resolve(here, '../run-module-unit-tests.mjs');
export const MODULE_E2E_LIST = path.resolve(here, '../list-module-e2e.mjs');

export const TIERS = Object.freeze({
  unit: 'Unit test giao diện (Node test runner, chọn theo module)',
  edge: 'Kiểm tra kiểu + unit test Edge Function (Deno)',
  db: 'pgTAP + kiểm thử race trên PostgreSQL cục bộ',
  e2e: 'Playwright trên bản dựng trỏ vào Supabase cục bộ',
  all: 'unit + edge + db + e2e'
});

export function isValidTier(tier) {
  return Object.hasOwn(TIERS, tier);
}

/** Phân loại thay đổi kể từ `base` bằng manifest ownership hiện có. */
export function classifyChanges(repoRoot, base) {
  const changed = execFileSync('git', ['diff', '--name-only', `${base}`, 'HEAD'], {
    cwd: repoRoot,
    encoding: 'utf8'
  });
  const classifier = execFileSync(process.execPath, [CLASSIFIER], { cwd: repoRoot, input: changed, encoding: 'utf8' });
  return JSON.parse(classifier);
}

/** Danh sách spec Playwright cho các module/tệp đã chọn (rỗng = chạy theo cấu hình mặc định). */
export function selectSpecs(repoRoot, modules, changedFiles = []) {
  if (!modules?.length && !changedFiles?.length) return [];
  try {
    const output = execFileSync(process.execPath, [MODULE_E2E_LIST, JSON.stringify(modules ?? []), JSON.stringify(changedFiles ?? [])], {
      cwd: repoRoot,
      encoding: 'utf8'
    });
    return output.split('\n').map((line) => line.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function runStep(name, command, args, { cwd, env } = {}) {
  return { kind: 'run', name, command, args, cwd, env };
}

/**
 * Kế hoạch chạy cho một tầng.
 * `workdir` là thư mục Supabase riêng của môi trường (nếu đã start) — mọi lệnh
 * Supabase phải chạy trong đó để dùng đúng cấu hình/cổng/dữ liệu cách ly.
 */
export function planTier({
  tier, repoRoot, workdir, modules = [], changedFiles = [], specs, build = false, dbUrl, apiUrl, previewPort
}) {
  const steps = [];
  const webDir = path.join(repoRoot, 'web');
  const selective = modules.length > 0;

  const planUnit = () => {
    if (selective) {
      for (const module of modules) {
        steps.push(
          runStep(`unit ${module}`, process.execPath, [MODULE_UNIT_RUNNER, module], { cwd: repoRoot })
        );
      }
      return;
    }
    steps.push(runStep('unit toàn bộ', 'npm', ['run', 'test:unit'], { cwd: webDir }));
  };

  const planEdge = () => {
    steps.push(runStep('deno test Edge Function', 'deno', ['test', 'supabase/tests/unit/'], { cwd: repoRoot }));
    steps.push(
      runStep('deno check functions đã đổi', 'bash', [
        '-lc',
        // Fail-closed: mọi thư mục function có entry point đều phải qua deno check.
        'for dir in $(find supabase/functions -mindepth 1 -maxdepth 1 -type d -printf \'%f\\n\' | grep -v "^_"); do ' +
          'if [ -f "supabase/functions/$dir/index.ts" ]; then deno check "supabase/functions/$dir/index.ts" || exit 1; fi; done'
      ], { cwd: repoRoot })
    );
  };

  const planDb = () => {
    if (!workdir) throw new Error('Tầng db cần môi trường Supabase đã start (thiếu workdir).');
    steps.push(runStep('pgTAP', 'supabase', ['test', 'db'], { cwd: workdir }));
    steps.push(
      runStep('race auto-apply (2 phiên PostgreSQL)', 'bash', ['supabase/tests/integration/vexere-auto-apply-concurrency.sh'], {
        cwd: repoRoot,
        env: dbUrl ? { DB_URL: dbUrl } : undefined
      })
    );
  };

  const planE2e = () => {
    const chosen = specs ?? selectSpecs(repoRoot, modules, changedFiles);
    steps.push(
      runStep('playwright', 'npx', ['playwright', 'test', ...chosen], {
        cwd: webDir,
        env: {
          ...(dbUrl ? { TMS_TEST_DB: dbUrl } : {}),
          ...(apiUrl ? { VITE_SUPABASE_URL: apiUrl } : {}),
          ...(previewPort ? { TMS_E2E_PORT: String(previewPort) } : {})
        }
      })
    );
  };

  const includeBuild = build === true;
  if (includeBuild) steps.push({ kind: 'build', name: 'build web trỏ vào Supabase cục bộ' });

  const order = tier === 'all' ? ['unit', 'edge', 'db', 'e2e'] : [tier];
  for (const item of order) {
    if (item === 'unit') planUnit();
    else if (item === 'edge') planEdge();
    else if (item === 'db') planDb();
    else if (item === 'e2e') planE2e();
  }
  return steps;
}

/** Danh sách lệnh dạng chuỗi để in ra kế hoạch (dùng cho log/PR comment). */
export function describePlan(steps) {
  return steps.map((step) =>
    step.kind === 'run' ? `${step.name}: ${[step.command, ...step.args].join(' ')}` : `${step.name}: (bước nội bộ)`
  );
}

export function tierNeedsDatabase(tier) {
  return tier === 'db' || tier === 'all';
}

export function tierNeedsBrowser(tier) {
  return tier === 'e2e' || tier === 'all';
}

export function tierNeedsDeno(tier) {
  return tier === 'edge' || tier === 'all' || tier === 'unit';
}

export function readDevServerPort(repoRoot, fallback) {
  const configFile = path.join(repoRoot, 'web/playwright.config.ts');
  try {
    const text = fs.readFileSync(configFile, 'utf8');
    const match = text.match(/127\.0\.0\.1:(\d{4,5})/);
    return match ? Number(match[1]) : fallback;
  } catch {
    return fallback;
  }
}
