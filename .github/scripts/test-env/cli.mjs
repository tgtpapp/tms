#!/usr/bin/env node
// TMS reusable test environment — một lệnh duy nhất cho mọi bước môi trường:
// bootstrap · start · health · test · reset · stop · status · fingerprint · plan · doctor
//
// Nguyên tắc:
//  1. Xem trạng thái + dấu vân tay trước khi làm bất cứ việc gì.
//  2. Trùng khóa + trạng thái hợp lệ  → dùng lại (không cài lại, không dựng lại).
//  3. Khóa theo môi trường để hai workflow không phá của nhau.
//  4. Mọi lệnh có thể ghi dữ liệu đều phải qua guard Production.
//  5. Mọi bước được đo thời gian và ghi báo cáo để truy vết.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  appendGithubOutput, appendStepSummary, ensureDir, formatMs, maskCredentials, readJson, rmrf, run, which as whichBinary,
  writeJsonAtomic, nowIso
} from './lib/util.mjs';
import { fingerprint, fingerprintSummary } from './lib/fingerprint.mjs';
import {
  allocatePorts, portsForEnv, supabaseUrls
} from './lib/ports.mjs';
import { withLock, lockStatus, DEFAULT_LOCK_TTL_MS } from './lib/lock.mjs';
import {
  decideReuse, envDir, lockRoot, logDir, normalizeEnvId, readState, recordRun, reportDir, resolveEnvId,
  stateSummary, writeState, markComponent, clearComponent
} from './lib/state.mjs';
import { assertLocalOnly, assertSafeCommand, findProductionTargets } from './lib/guard.mjs';
import { discardInstalledTree, readMarker, verifyInstalledTree, writeMarker } from './lib/installed-tree.mjs';
import { materializeWorkdir, projectIdForEnv, leftoverDefaultPorts, generateConfig } from './lib/supabase-config.mjs';
import { runHealth, healthSummaryLines } from './lib/health.mjs';
import { addStep, createReport, renderSummary, writeReport, compareRuns } from './lib/report.mjs';
import {
  classifyChanges, describePlan, planTier, tierNeedsBrowser, tierNeedsDatabase, TIERS
} from './lib/tier.mjs';

const CLI = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(CLI), '../../..');
const SUPABASE_START_SCRIPT = path.join(REPO_ROOT, '.github/scripts/supabase-start.sh');
const BOOTSTRAP_SQL = path.join(REPO_ROOT, '.github/scripts/test-env/sql/ci-bootstrap-allowlist.sql');

// ---------------------------------------------------------------- tham số dòng lệnh

function parseArgs(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      rest.push(token);
      continue;
    }
    const [rawKey, inlineValue] = token.slice(2).split('=');
    const key = rawKey.replace(/-([a-z])/g, (_, char) => char.toUpperCase());
    if (inlineValue !== undefined) {
      flags[key] = inlineValue;
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) flags[key] = true;
    else {
      flags[key] = next;
      i += 1;
    }
  }
  return { flags, rest };
}

const { flags, rest } = parseArgs(process.argv.slice(2));
const command = rest[0];
const wantJson = flags.json === true || flags.json === 'true';

function fail(message) {
  console.error(`::error::${message}`);
  process.exitCode = 1;
}

function info(message) {
  if (flags.quiet === true) return;
  console.log(message);
}

function context() {
  const envId = resolveEnvId(typeof flags.envId === 'string' ? flags.envId : undefined);
  const dir = envDir(REPO_ROOT, envId);
  return {
    envId,
    envDir: dir,
    workdir: dir,
    supabaseDir: path.join(dir, 'supabase'),
    logs: logDir(REPO_ROOT, envId),
    reports: reportDir(REPO_ROOT, envId),
    locks: lockRoot(REPO_ROOT),
    state: readState(REPO_ROOT, envId)
  };
}

function portsOf(state) {
  return state.components.supabase?.ports ?? null;
}

function saveState(ctx, mutate) {
  const state = mutate ?? ctx.state;
  writeState(REPO_ROOT, ctx.envId, state);
  return state;
}

function finishReport(ctx, report, filename = 'report.json') {
  const file = writeReport(report, ctx.reports, filename);
  // Lưu thêm bản theo từng lệnh: `report.json` luôn là bản mới nhất, còn
  // `reports/<lệnh>.json` giữ dấu vết cả vòng đời (bootstrap → start → test → …).
  if (filename === 'report.json' && report.command) {
    // `test --tier unit` → `test-tier-unit.json`: không dấu cách trong tên tệp/artifact.
    writeReport(report, ctx.reports, `${slug(report.command)}.json`);
  }
  const summary = renderSummary(report);
  console.log(`\n${summary}`);
  appendStepSummary(summary);
  appendGithubOutput({ 'test-env-report': file, 'test-env-env-id': ctx.envId });
  return file;
}

// ---------------------------------------------------------------- commands

async function cmdDoctor() {
  const fp = fingerprint(REPO_ROOT);
  const targets = findProductionTargets(process.env);
  const rows = fingerprintSummary(fp).map((row) => [row.component, row.files, row.hash]);
  info('Môi trường kiểm thử TMS — doctor');
  info(`Repo: ${REPO_ROOT}`);
  info(`Node ${process.versions.node} · ${process.platform}/${process.arch}`);
  info('');
  info('Đầu vào dấu vân tay:');
  for (const row of rows) info(`  ${row[0].padEnd(10)} ${String(row[1]).padStart(5)} tệp  ${row[2]}`);
  info('');
  info('Khóa cache:');
  for (const [name, value] of Object.entries(fp.cacheKeys)) info(`  ${name.padEnd(12)} ${value}`);
  info('');
  info(`Đích Production trong biến môi trường: ${targets.length === 0 ? 'không có (an toàn)' : targets.length}`);
  for (const target of targets) info(`  - ${target.name}: ${target.reason}`);
  info('');
  info('Ghi chú: doctor chỉ đọc, không cài đặt, không ghi database.');
  if (wantJson) console.log(JSON.stringify({ fingerprint: fp, productionTargets: targets }, null, 2));
  return 0;
}

async function cmdFingerprint() {
  const fp = fingerprint(REPO_ROOT);
  if (flags.githubOutput === true || process.env.GITHUB_OUTPUT) {
    appendGithubOutput({
      'fingerprint-deps': fp.keys.deps,
      'fingerprint-build': fp.keys.build,
      'fingerprint-database': fp.keys.database,
      'fingerprint-edge': fp.keys.edge,
      'fingerprint-tooling': fp.keys.tooling,
      'cache-key-node-modules': fp.cacheKeys.nodeModules,
      'cache-key-playwright': fp.cacheKeys.playwright
    });
  }
  if (wantJson) {
    console.log(JSON.stringify(fp, null, 2));
  } else {
    for (const [name, value] of Object.entries(fp.keys)) console.log(`${name}=${value}`);
  }
  return 0;
}

async function cmdEnvId() {
  // Workflow cần đúng mã đã chuẩn hóa (bỏ dấu '/', viết thường) để dùng cho
  // matrix, đường dẫn cache và artifact — không tự chế lại quy tắc ở YAML.
  const envId = resolveEnvId(typeof flags.envId === 'string' ? flags.envId : undefined);
  console.log(envId);
  appendGithubOutput({ 'test-env-env-id': envId });
  return 0;
}

async function cmdPlan() {
  const ctx = context();
  const fp = fingerprint(REPO_ROOT);
  const tier = String(flags.tier ?? 'unit');
  let modules = [];
  let scope = null;
  if (typeof flags.changedSince === 'string') {
    scope = classifyChanges(REPO_ROOT, flags.changedSince);
    modules = scope.modules;
  } else if (typeof flags.modules === 'string' && flags.modules.trim() && flags.modules.trim() !== '[]') {
    modules = JSON.parse(flags.modules);
  }
  const state = ctx.state;
  const ports = portsOf(state) ?? portsForEnv(ctx.envId);
  // Cùng một bộ xác minh với `bootstrap`/`verify-deps`: kế hoạch chỉ được nói
  // "tái sử dụng dependency" khi cây node_modules thật sự dùng được.
  const depsTree = verifyInstalledTree({ repoRoot: REPO_ROOT, expectedKey: fp.cacheKeys.nodeModules });
  const reuse = {
    deps: decideReuse({ record: state.components.deps, key: fp.keys.deps, valid: depsTree.ok, invalidReason: depsTree.reason }).reuse,
    browsers: decideReuse({ record: state.components.browsers, key: fp.keys.browsers, valid: browsersValid() }).reuse,
    supabase: decideReuse({
      record: state.components.supabase,
      key: fp.keys.database,
      valid: state.components.supabase?.running === true
    }).reuse
  };
  const steps = planTier({
    tier,
    repoRoot: REPO_ROOT,
    workdir: ctx.workdir,
    modules,
    build: tierNeedsBrowser(tier),
    dbUrl: supabaseUrls(ports).db,
    apiUrl: supabaseUrls(ports).api,
    previewPort: ports.preview
  });
  const plan = {
    envId: ctx.envId,
    tier,
    tierDescription: TIERS[tier] ?? 'không rõ',
    modules,
    scope,
    ports,
    reuse,
    steps: describePlan(steps),
    cacheKeys: fp.cacheKeys
  };
  if (wantJson) console.log(JSON.stringify(plan, null, 2));
  else {
    console.log(`Môi trường: ${ctx.envId} · tầng: ${tier} (${plan.tierDescription})`);
    console.log(`Module: ${modules.length ? modules.join(', ') : 'toàn bộ'}`);
    console.log(`Cổng: api=${ports.api} db=${ports.db} studio=${ports.studio} preview=${ports.preview}`);
    console.log('Tái sử dụng: ' + Object.entries(reuse).map(([k, v]) => `${k}=${v ? 'reuse' : 'run'}`).join(' · '));
    console.log('Bước chạy:');
    for (const line of plan.steps) console.log(`  - ${line}`);
  }
  appendGithubOutput({ 'plan-modules': JSON.stringify(modules), 'plan-tier': tier });
  return 0;
}

function browsersValid() {
  const cacheDir = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(process.env.HOME ?? '/root', '.cache/ms-playwright');
  try {
    return fs.readdirSync(cacheDir).some((entry) => entry.startsWith('chromium'));
  } catch {
    return false;
  }
}

async function cmdVerifyDeps() {
  // Dùng cho action dùng chung và cho người vận hành: exit 0 = dùng lại được,
  // exit 1 = phải cài lại (đồng thời dọn cây hỏng để lần cài sau không ghi đè lên nó).
  const expectedKey = typeof flags.expectKey === 'string'
    ? flags.expectKey
    : fingerprint(REPO_ROOT).cacheKeys.nodeModules;
  const started = Date.now();
  const result = verifyInstalledTree({ repoRoot: REPO_ROOT, expectedKey });
  // Ghi lại kết luận vào báo cáo: khi CI đỏ vì cache, phải có artifact nói rõ lý do.
  try {
    const ctx = context();
    const report = createReport({ envId: ctx.envId, command: 'verify-deps' });
    addStep(report, {
      name: 'xác minh node_modules',
      status: result.ok ? 'ok' : 'failed',
      durationMs: Date.now() - started,
      detail: result.reason
    });
    writeReport(report, ctx.reports, 'verify-deps.json');
  } catch {
    // Không được để việc ghi báo cáo làm hỏng kết luận đã có ở trên.
  }
  if (result.ok) {
    console.log(`node_modules hợp lệ cho khóa ${String(expectedKey).slice(0, 12)}… (${result.reason})`);
    appendGithubOutput({ 'verify-deps-ok': 'true' });
    return 0;
  }
  console.warn(`::warning::node_modules không dùng được: ${result.reason}`);
  discardInstalledTree(REPO_ROOT);
  appendGithubOutput({ 'verify-deps-ok': 'false' });
  return 1;
}

async function cmdBootstrap() {
  const ctx = context();
  const report = createReport({ envId: ctx.envId, command: 'bootstrap' });
  const fp = fingerprint(REPO_ROOT);
  const force = flags.force === true;
  ensureDir(ctx.logs);
  let reusedCount = 0;

  // 1) Dependencies frontend
  // Quyết định dùng lại PHẢI nằm trong khoá: nếu tiến trình khác đang `npm ci` cùng
  // môi trường, đọc trạng thái lúc này sẽ thấy marker cũ và "tái sử dụng" một cây
  // dependency đang bị ghi dở. Khoá khiến hai bên xếp hàng thay vì chen nhau.
  const depsPhase = await withLock(ctx.locks, `deps-${ctx.envId}`, async () => {
    const tree = verifyInstalledTree({ repoRoot: REPO_ROOT, expectedKey: fp.cacheKeys.nodeModules });
    const decision = decideReuse({
      record: ctx.state.components.deps,
      key: fp.keys.deps,
      valid: tree.ok,
      invalidReason: tree.reason,
      force
    });
    if (decision.reuse) return { decision, tree, outcome: null };
    info(`Cài dependencies: ${decision.reason}`);
    // Cây cài không dùng được thì xoá hẳn trước khi cài lại: tránh npm ci ghi đè
    // lên cây bị cắt cụt và tránh giữ lại gói lạ.
    if (!tree.ok) discardInstalledTree(REPO_ROOT);
    const outcome = run('npm', ['ci', '--no-audit', '--no-fund'], {
      cwd: path.join(REPO_ROOT, 'web'),
      logFile: path.join(ctx.logs, 'bootstrap-npm.log'),
      timeoutMs: 20 * 60 * 1000
    });
    // Marker khóa thật sự đã cài — cùng định dạng với .github/actions/tms-node-setup.
    if (outcome.status === 0) writeMarker(REPO_ROOT, fp.cacheKeys.nodeModules);
    return { decision, tree, outcome };
  });

  const depsDecision = depsPhase.decision;
  if (depsDecision.reuse) {
    reusedCount += 1;
    addStep(report, { name: 'npm ci (web)', status: 'skipped', reused: true, detail: `reuse · ${depsDecision.reason}` });
    info(`REUSE dependencies (${depsDecision.reason})`);
  } else {
    const outcome = depsPhase.outcome;
    addStep(report, {
      name: 'npm ci (web)',
      status: outcome.status === 0 ? 'ok' : 'failed',
      durationMs: outcome.durationMs,
      detail: outcome.status === 0 ? depsDecision.reason : tail(outcome.stderr || outcome.stdout)
    });
    if (outcome.status !== 0) {
      appendGithubOutput({ 'bootstrap-ok': 'false' });
      finishReport(ctx, report);
      return outcome.status;
    }
    markComponent(ctx.state, 'deps', { key: fp.keys.deps, lockHash: fp.inputs.deps.hash });
  }

  // 2) Trình duyệt Playwright (chỉ khi được yêu cầu — tải nặng)
  const wantBrowsers = flags.browsers === true;
  if (wantBrowsers) {
    const decision = decideReuse({ record: ctx.state.components.browsers, key: fp.keys.browsers, valid: browsersValid(), force });
    if (decision.reuse) {
      reusedCount += 1;
      addStep(report, { name: 'playwright chromium', status: 'skipped', reused: true, detail: `reuse · ${decision.reason}` });
      info(`REUSE trình duyệt (${decision.reason})`);
    } else {
      const outcome = await withLock(ctx.locks, `browsers-${ctx.envId}`, () =>
        run('npx', ['playwright', 'install', '--with-deps', 'chromium'], {
          cwd: path.join(REPO_ROOT, 'web'),
          logFile: path.join(ctx.logs, 'bootstrap-playwright.log'),
          timeoutMs: 20 * 60 * 1000
        })
      );
      addStep(report, {
        name: 'playwright chromium',
        status: outcome.status === 0 ? 'ok' : 'failed',
        durationMs: outcome.durationMs,
        detail: outcome.status === 0 ? decision.reason : tail(outcome.stderr || outcome.stdout)
      });
      if (outcome.status !== 0) {
        finishReport(ctx, report);
        return outcome.status;
      }
      markComponent(ctx.state, 'browsers', { key: fp.keys.browsers });
    }
  }

  if (!ctx.state.components.deps) markComponent(ctx.state, 'deps', { key: fp.keys.deps, lockHash: fp.inputs.deps.hash });
  saveState(ctx);
  recordRun(ctx.state, { phase: 'bootstrap', status: 'ok', durationMs: report.steps.reduce((sum, s) => sum + s.durationMs, 0), reused: reusedCount > 0 });
  saveState(ctx);

  if (flags.assertReuse === true && reusedCount === 0) {
    addStep(report, { name: 'xác nhận tái sử dụng', status: 'failed', detail: 'lần chạy thứ hai không tái sử dụng được gì' });
    finishReport(ctx, report);
    return 1;
  }
  if (flags.assertReuse === true) {
    addStep(report, { name: 'xác nhận tái sử dụng', status: 'ok', detail: `${reusedCount} thành phần dùng lại` });
  }

  addStep(report, { name: 'ghi trạng thái', status: 'ok', detail: `env=${ctx.envId}` });
  finishReport(ctx, report);
  return 0;
}

/**
 * In phần đáng chú ý nhất của log thành annotation ::error:: — vì log CI có thể
 * không tải được về máy, annotation là kênh truy vết luôn đọc được qua API.
 */
function emitLogAnnotations(logFile, label) {
  let text = '';
  try {
    text = fs.readFileSync(logFile, 'utf8');
  } catch {
    console.error(`::error::${label} thất bại nhưng không đọc được log ${logFile}`);
    return;
  }
  const lines = text
    .split('\n')
    .map((line) => line.replace(/\u001b\[[0-9;]*m/g, '').trim())
    .filter(Boolean);
  // Lấy cửa sổ ngay TRƯỚC dòng gợi ý --debug: đó là chỗ CLI in nguyên nhân thật.
  const hint = lines.findIndex((line) => /Try rerunning the command with --debug/i.test(line));
  const window = hint > 0 ? lines.slice(Math.max(0, hint - 12), hint + 1) : lines.slice(0, 12);
  const tailLines = lines.slice(-6);
  for (const line of [...new Set([...window, ...tailLines])].slice(-9)) {
    console.error(`::error::${label}: ${line.slice(0, 900)}`);
  }
}

function tail(text, lines = 12) {
  return String(text ?? '').trim().split('\n').slice(-lines).join(' ⏎ ').slice(0, 900);
}

async function cmdConfig() {
  const ctx = context();
  const ports = portsForEnv(ctx.envId, {
    base: Number(flags.basePort ?? 20000)
  });
  const overrides = { ...ports };
  for (const [flagName, key] of [['dbPort', 'db'], ['apiPort', 'api'], ['studioPort', 'studio'], ['poolerPort', 'pooler']]) {
    if (flags[flagName] !== undefined) overrides[key] = Number(flags[flagName]);
  }
  const source = fs.readFileSync(path.join(REPO_ROOT, 'supabase/config.toml'), 'utf8');
  const isolated = flags.isolated === true;
  // Mặc định giữ project_id khi không cách ly để thay thế đúng bước `sed` cũ trong ci.yml.
  const preserveProjectId = flags.keepProjectId === true || !isolated;
  const config = generateConfig({ source, envId: ctx.envId, ports: overrides, isolated, preserveProjectId });
  const leftovers = leftoverDefaultPorts(config);
  if (leftovers.length && isolated) {
    fail(`Cấu hình cách ly còn cổng mặc định: ${leftovers.map((item) => `${item.section}=${item.port}`).join(', ')}`);
    return 1;
  }
  if (wantJson) {
    console.log(JSON.stringify({ envId: ctx.envId, ports: overrides, projectId: projectIdForEnv(ctx.envId), leftovers }, null, 2));
    return 0;
  }
  if (typeof flags.write === 'string') {
    const target = path.resolve(REPO_ROOT, flags.write);
    ensureDir(path.dirname(target));
    fs.writeFileSync(target, config);
    info(`Đã ghi ${target} · api=${overrides.api} db=${overrides.db} studio=${overrides.studio}`);
    return 0;
  }
  process.stdout.write(config);
  return 0;
}

async function cmdStart() {
  const ctx = context();
  const report = createReport({ envId: ctx.envId, command: 'start' });
  const fp = fingerprint(REPO_ROOT);
  const force = flags.force === true;

  try {
    assertLocalOnly({ action: 'khởi động Supabase local', env: process.env });
  } catch (error) {
    fail(error.message);
    return 1;
  }

  let ports = portsOf(ctx.state);
  const priorKey = ctx.state.components.supabase?.key ?? null;
  const stateRunning = ctx.state.components.supabase?.running === true;
  if (stateRunning && priorKey === fp.keys.database && ports) {
    const health = await runHealth({ repoRoot: REPO_ROOT, envId: ctx.envId, ports, expect: { stack: true }, require: ['supabase-api', 'supabase-db'] , depsDir: REPO_ROOT});
    if (health.ok) {
      addStep(report, { name: 'supabase start', status: 'skipped', reused: true, detail: 'stack đang chạy đúng cấu hình' });
      info(`REUSE stack Supabase (api=${ports.api}, db=${ports.db})`);
      finishReport(ctx, report);
      return 0;
    }
    info('Stack đang chạy nhưng health không đạt → khởi động lại sạch.');
  }

  if (!ports) {
    try {
      ports = (await allocatePorts(ctx.envId)).ports;
    } catch (error) {
      fail(error.message);
      return 1;
    }
  }
  const urls = supabaseUrls(ports);

  const result = await withLock(ctx.locks, `env-${ctx.envId}`, async (lock) => {
    if (lock.broke) info('Đã thu hồi khóa cũ của tiến trình đã chết.');
    materializeWorkdir({
      repoRoot: REPO_ROOT,
      workdir: ctx.workdir,
      envId: ctx.envId,
      ports,
      mode: process.env.TMS_TEST_ENV_WORKDIR_MODE === 'copy' ? 'copy' : 'symlink'
    });
    addStep(report, { name: 'chuẩn bị workdir cách ly', status: 'ok', detail: `${ctx.workdir} · api=${ports.api} db=${ports.db}` });
    if (force) run('supabase', ['stop', '--no-backup'], { cwd: ctx.workdir, logFile: path.join(ctx.logs, 'start.log'), timeoutMs: 5 * 60 * 1000 });
    return run('bash', [SUPABASE_START_SCRIPT, 'full'], {
      cwd: ctx.workdir,
      logFile: path.join(ctx.logs, 'start.log'),
      env: { SUPABASE_START_DEBUG: '--debug' },
      timeoutMs: 30 * 60 * 1000
    });
  }, { ttlMs: DEFAULT_LOCK_TTL_MS });

  addStep(report, {
    name: 'supabase start',
    status: result.status === 0 ? 'ok' : 'failed',
    durationMs: result.durationMs,
    detail: result.status === 0 ? `api=${ports.api} db=${ports.db}` : tail(result.stdout + result.stderr)
  });
  if (result.status !== 0) {
    emitLogAnnotations(path.join(ctx.logs, 'start.log'), 'Khởi động Supabase');
    finishReport(ctx, report);
    return 1;
  }

  const health = await runHealth({
    repoRoot: REPO_ROOT, envId: ctx.envId, ports, expect: { stack: true }, require: ['supabase-api', 'supabase-db'], depsDir: REPO_ROOT
  });
  addStep(report, {
    name: 'health sau start',
    status: health.ok ? 'ok' : 'failed',
    detail: healthSummaryLines(health).filter((line) => line.startsWith('FAIL')).join(' · ') || 'tất cả thành phần đạt'
  });

  // Môi trường kiểm thử cần quyền bootstrap Super Admin đầu tiên cho fixture pgTAP/E2E
  // (ci.yml cũng làm bước này ngay sau `supabase start`). Chỉ áp dụng cho database cục bộ.
  const fixture = applyFixtureBootstrap(ctx, ports);
  addStep(report, fixture);
  if (fixture.status === 'failed') {
    console.error(`::error::Không áp được fixture bootstrap: ${fixture.detail}`);
  }

  const statusEnv = captureStatusEnv(ctx);
  markComponent(ctx.state, 'supabase', {
    key: fp.keys.database,
    running: health.ok,
    ports,
    projectId: projectIdForEnv(ctx.envId),
    urls: { api: urls.api, db: urls.db },
    anonKeyPresent: Boolean(statusEnv?.ANON_KEY)
  });
  saveState(ctx);
  finishReport(ctx, report);
  // Fail-closed: thiếu fixture thì tầng db/e2e chắc chắn đỏ, báo ngay tại `start`.
  return health.ok && fixture.status !== 'failed' ? 0 : 1;
}

/**
 * Áp trigger allowlist cho Super Admin đầu tiên (fixture pgTAP/E2E cần).
 * Không áp được cũng không làm hỏng `start`; khi đó chỉ tầng db/e2e bị thiếu fixture
 * và sẽ báo lỗi rõ ràng.
 */
function applyFixtureBootstrap(ctx, ports) {
  if (!whichBinary('psql')) {
    return { name: 'fixture bootstrap', status: 'skipped', detail: 'không có psql trong PATH' };
  }
  try {
    assertLocalOnly({ action: 'áp fixture bootstrap', env: { DB_URL: supabaseUrls(ports).db } });
  } catch (error) {
    return { name: 'fixture bootstrap', status: 'failed', detail: error.message };
  }
  const result = run('psql', [supabaseUrls(ports).db, '-v', 'ON_ERROR_STOP=1', '-f', BOOTSTRAP_SQL], {
    logFile: path.join(ctx.logs, 'start-bootstrap.log'),
    timeoutMs: 120_000
  });
  return {
    name: 'fixture bootstrap',
    status: result.status === 0 ? 'ok' : 'failed',
    durationMs: result.durationMs,
    detail: result.status === 0 ? 'trigger allowlist Super Admin đầu tiên đã tạo' : tail(result.stdout + result.stderr)
  };
}

/** Lưu biến môi trường do `supabase status -o env` sinh ra (khóa local, không phải bí mật Production). */
function captureStatusEnv(ctx) {
  const result = run('supabase', ['status', '-o', 'env'], { cwd: ctx.workdir, timeoutMs: 60_000 });
  if (result.status !== 0) return null;
  const map = {};
  for (const line of result.stdout.split('\n')) {
    const match = line.match(/^([A-Z0-9_]+)="?([^"]*)"?$/);
    if (match) map[match[1]] = match[2];
  }
  const statusFile = path.join(ctx.envDir, 'status.env');
  ensureDir(path.dirname(statusFile));
  fs.writeFileSync(statusFile, `${result.stdout.trim()}\n`, { mode: 0o600 });
  return map;
}

function portsFromFlags() {
  const map = { apiPort: 'api', dbPort: 'db', studioPort: 'studio', previewPort: 'preview' };
  if (!Object.keys(map).some((flag) => flags[flag] !== undefined)) return null;
  const base = portsForEnv('ci-check');
  const ports = { ...base };
  for (const [flagName, key] of Object.entries(map)) {
    if (flags[flagName] !== undefined) ports[key] = Number(flags[flagName]);
  }
  return ports;
}

async function cmdHealth() {
  const ctx = context();
  const require = typeof flags.require === 'string' ? flags.require.split(',').map((item) => item.trim()).filter(Boolean) : [];
  // Cho phép chỉ định cổng khi health check một stack do workflow khác khởi động
  // (ci.yml giữ cổng 54321/55432 để không đổi hành vi hiện có).
  const ports = portsOf(ctx.state) ?? portsFromFlags();
  const result = await runHealth({
    repoRoot: REPO_ROOT,
    envId: ctx.envId,
    ports,
    expect: {
      stack: flags.expectStack === true,
      build: flags.expectBuild === true,
      preview: flags.expectPreview === true
    },
    require,
    depsDir: REPO_ROOT
  });
  const report = createReport({ envId: ctx.envId, command: 'health' });
  for (const item of result.checks) {
    addStep(report, { name: item.name, status: item.status === 'ok' ? 'ok' : item.status === 'skipped' ? 'skipped' : 'failed', detail: item.detail });
  }
  if (wantJson) console.log(JSON.stringify(result, null, 2));
  else for (const line of healthSummaryLines(result)) console.log(line);
  finishReport(ctx, report, 'health.json');
  return result.ok ? 0 : 1;
}

async function cmdTest() {
  const ctx = context();
  const tier = String(flags.tier ?? 'unit');
  if (!isTierValid(tier)) {
    fail(`Tầng không hợp lệ: ${tier}. Chọn một trong: ${Object.keys(TIERS).join(', ')}`);
    return 1;
  }
  const report = createReport({ envId: ctx.envId, command: `test --tier ${tier}` });
  const fp = fingerprint(REPO_ROOT);
  let modules = [];
  if (typeof flags.changedSince === 'string') {
    const scope = classifyChanges(REPO_ROOT, flags.changedSince);
    modules = scope.modules;
    addStep(report, { name: 'phân loại thay đổi', status: 'ok', detail: `modules=${modules.join(',') || '(không)'} unknown=${scope.unknown}` });
  } else if (typeof flags.modules === 'string' && flags.modules.trim() && flags.modules.trim() !== '[]') {
    modules = JSON.parse(flags.modules);
  }

  // Tầng cần database phải có stack đang chạy và đúng cấu hình.
  const needsDb = tierNeedsDatabase(tier);
  let ports = portsOf(ctx.state);
  if (needsDb) {
    const running = ctx.state.components.supabase?.running === true && ctx.state.components.supabase?.key === fp.keys.database;
    const health = running
      ? await runHealth({ repoRoot: REPO_ROOT, envId: ctx.envId, ports, expect: { stack: true }, require: ['supabase-api', 'supabase-db'], depsDir: REPO_ROOT })
      : { ok: false };
    if (!health.ok) {
      addStep(report, { name: 'xác nhận môi trường database', status: 'failed', detail: 'stack chưa chạy hoặc cấu hình đã đổi — chạy `start` trước' });
      finishReport(ctx, report);
      return 1;
    }
  }
  const urls = ports ? supabaseUrls(ports) : null;

  const buildReused = tierNeedsBrowser(tier) && decideReuse({
    record: ctx.state.components.build, key: fp.keys.build, valid: fs.existsSync(path.join(REPO_ROOT, 'web/dist/index.html')), force: flags.force === true
  });
  const steps = planTier({
    tier,
    repoRoot: REPO_ROOT,
    workdir: ctx.workdir,
    modules,
    build: false,
    dbUrl: urls?.db,
    apiUrl: urls?.api,
    previewPort: ports?.preview
  });

  if (tierNeedsBrowser(tier)) {
    if (buildReused.reuse) {
      addStep(report, { name: 'build web', status: 'skipped', reused: true, detail: `reuse · ${buildReused.reason}` });
      info('REUSE bản dựng web');
    } else {
      const built = buildWeb(ctx, ports, report);
      if (!built) {
        finishReport(ctx, report);
        return 1;
      }
    }
  }

  // Tầng cần database chạy trong khoá của môi trường: `reset`/`start` của tiến trình
  // khác không thể xoá dữ liệu đúng lúc test đang đọc (nếu không, kết quả là ngẫu nhiên).
  const runSteps = () => {
    for (const step of steps) {
      const stepLog = path.join(ctx.logs, `test-${slug(step.name)}.log`);
      const outcome = run(step.command, step.args, {
        cwd: step.cwd,
        env: { ...(step.env ?? {}), ...(needsDb && ports ? { PGPORT: String(ports.db) } : {}) },
        logFile: stepLog,
        timeoutMs: 60 * 60 * 1000
      });
      addStep(report, {
        name: step.name,
        status: outcome.status === 0 ? 'ok' : 'failed',
        durationMs: outcome.durationMs,
        command: outcome.command,
        detail: outcome.status === 0 ? null : tail(outcome.stdout + outcome.stderr)
      });
      if (outcome.status !== 0) {
        // Log CI không tải được về máy → in nguyên nhân thành annotation để truy vết.
        emitLogAnnotations(stepLog, `Kiểm thử "${step.name}"`);
        finishReport(ctx, report);
        recordRun(ctx.state, { phase: `test-${tier}`, status: 'failed', durationMs: outcome.durationMs, detail: step.name });
        saveState(ctx);
        return outcome.status;
      }
    }
    return 0;
  };

  const stepsStatus = needsDb
    ? await withLock(ctx.locks, `env-${ctx.envId}`, async () => runSteps())
    : runSteps();
  if (stepsStatus !== 0) return stepsStatus;

  finishReport(ctx, report);
  recordRun(ctx.state, {
    phase: `test-${tier}`,
    status: 'ok',
    durationMs: report.steps.reduce((sum, item) => sum + item.durationMs, 0),
    reused: report.steps.some((item) => item.reused)
  });
  saveState(ctx);
  return 0;
}

function buildWeb(ctx, ports, report) {
  const statusEnv = captureStatusEnv(ctx) ?? {};
  const apiUrl = statusEnv.API_URL || (ports ? `http://127.0.0.1:${ports.api}` : null);
  const anonKey = statusEnv.ANON_KEY;
  if (!apiUrl || !anonKey) {
    addStep(report, { name: 'build web', status: 'failed', detail: 'thiếu API_URL/ANON_KEY của Supabase local' });
    return false;
  }
  const typecheck = run('npm', ['run', 'typecheck'], {
    cwd: path.join(REPO_ROOT, 'web'), logFile: path.join(ctx.logs, 'typecheck.log'), timeoutMs: 20 * 60 * 1000
  });
  addStep(report, { name: 'typecheck', status: typecheck.status === 0 ? 'ok' : 'failed', durationMs: typecheck.durationMs, detail: typecheck.status === 0 ? null : tail(typecheck.stdout + typecheck.stderr) });
  if (typecheck.status !== 0) return false;
  const build = run('npx', ['vite', 'build', '--mode', 'ci'], {
    cwd: path.join(REPO_ROOT, 'web'),
    logFile: path.join(ctx.logs, 'build.log'),
    timeoutMs: 30 * 60 * 1000,
    env: {
      VITE_APP_NAME: 'TMS', VITE_APP_ENV: 'local', VITE_TENANT_CODE: 'thinh-phat',
      VITE_SUPABASE_URL: apiUrl, VITE_SUPABASE_PUBLISHABLE_KEY: anonKey
    }
  });
  addStep(report, { name: 'build web', status: build.status === 0 ? 'ok' : 'failed', durationMs: build.durationMs, detail: build.status === 0 ? 'dist/ sẵn sàng' : tail(build.stdout + build.stderr) });
  if (build.status === 0) {
    markComponent(ctx.state, 'build', { key: fingerprint(REPO_ROOT).keys.build });
    saveState(ctx);
  }
  return build.status === 0;
}

function slug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

async function cmdReset() {
  const ctx = context();
  const report = createReport({ envId: ctx.envId, command: 'reset' });
  const ports = portsOf(ctx.state);
  if (!ports || ctx.state.components.supabase?.running !== true) {
    fail('Chưa có stack Supabase đang chạy cho môi trường này — chạy `start` trước.');
    return 1;
  }
  const urls = supabaseUrls(ports);
  try {
    // Reset ghi lại toàn bộ schema: chỉ được phép trên database cục bộ.
    assertLocalOnly({ action: 'reset dữ liệu kiểm thử', env: { DB_URL: urls.db, SUPABASE_DB_URL: urls.db, ...process.env, DB_URL: urls.db } });
  } catch (error) {
    fail(error.message);
    return 1;
  }
  if (process.env.TMS_TEST_RESET_CONFIRM !== 'local') {
    info('Reset dữ liệu kiểm thử cục bộ (đặt TMS_TEST_RESET_CONFIRM=local để bỏ qua thông báo này).');
  }

  const result = await withLock(ctx.locks, `env-${ctx.envId}`, () =>
    run('supabase', ['db', 'reset'], { cwd: ctx.workdir, logFile: path.join(ctx.logs, 'reset.log'), timeoutMs: 30 * 60 * 1000 })
  );
  addStep(report, { name: 'supabase db reset', status: result.status === 0 ? 'ok' : 'failed', durationMs: result.durationMs, detail: result.status === 0 ? 'database sạch + migration + seed' : tail(result.stdout + result.stderr) });
  if (result.status !== 0) {
    finishReport(ctx, report);
    return 1;
  }

  const bootstrap = run('psql', [urls.db, '-v', 'ON_ERROR_STOP=1', '-f', BOOTSTRAP_SQL], {
    logFile: path.join(ctx.logs, 'reset-bootstrap.log'), timeoutMs: 120_000
  });
  addStep(report, {
    name: 'cấp bootstrap Super Admin cho fixture',
    status: bootstrap.status === 0 ? 'ok' : 'failed',
    durationMs: bootstrap.durationMs,
    detail: bootstrap.status === 0 ? 'trigger CI đã tạo lại' : tail(bootstrap.stdout + bootstrap.stderr)
  });

  const health = await runHealth({ repoRoot: REPO_ROOT, envId: ctx.envId, ports, expect: { stack: true }, require: ['supabase-api', 'supabase-db'], depsDir: REPO_ROOT });
  addStep(report, { name: 'health sau reset', status: health.ok ? 'ok' : 'failed', detail: health.ok ? 'Auth phản hồi bình thường' : healthSummaryLines(health).filter((line) => line.startsWith('FAIL')).join(' · ') });
  finishReport(ctx, report);
  return health.ok && bootstrap.status === 0 ? 0 : 1;
}

async function cmdStop() {
  const ctx = context();
  const report = createReport({ envId: ctx.envId, command: 'stop' });
  if (ctx.state.components.supabase?.running) {
    const result = await withLock(ctx.locks, `env-${ctx.envId}`, () =>
      run('supabase', ['stop', '--no-backup'], { cwd: ctx.workdir, logFile: path.join(ctx.logs, 'stop.log'), timeoutMs: 10 * 60 * 1000 })
    );
    addStep(report, { name: 'supabase stop', status: result.status === 0 ? 'ok' : 'failed', durationMs: result.durationMs, detail: result.status === 0 ? 'đã dừng' : tail(result.stdout + result.stderr) });
  } else {
    addStep(report, { name: 'supabase stop', status: 'skipped', detail: 'không có stack nào đang chạy' });
  }
  clearComponent(ctx.state, 'supabase');
  saveState(ctx);
  if (flags.purge === true) {
    rmrf(ctx.envDir);
    addStep(report, { name: 'dọn workdir', status: 'ok', detail: `đã xoá ${ctx.envDir}` });
  }
  finishReport(ctx, report);
  return report.ok ? 0 : 1;
}

async function cmdStatus() {
  const ctx = context();
  const fp = fingerprint(REPO_ROOT);
  const ports = portsOf(ctx.state);
  const summary = stateSummary(ctx.state);
  const payload = {
    envId: ctx.envId,
    envDir: ctx.envDir,
    ports,
    // Chỉ phát URL đã che thông tin đăng nhập: log/artifact không bao giờ chứa
    // chuỗi dạng giao-thức://người-dùng:mật-khẩu@…, kể cả mật khẩu mặc định của
    // Supabase local. Muốn URL đầy đủ thì đọc `supabase status` của môi trường.
    urlsMasked: ports
      ? Object.fromEntries(Object.entries(supabaseUrls(ports)).map(([name, value]) => [name, maskCredentials(value)]))
      : null,
    fingerprintKeys: fp.keys,
    cacheKeys: fp.cacheKeys,
    components: summary.components,
    runs: summary.runs,
    lock: lockStatus(ctx.locks, `env-${ctx.envId}`)
  };
  if (wantJson) {
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }
  console.log(`Môi trường: ${ctx.envId} · ${ctx.envDir}`);
  console.log(`Cổng: ${ports ? `api=${ports.api} db=${ports.db} preview=${ports.preview}` : 'chưa cấp (chưa start)'}`);
  console.log('Thành phần:');
  if (!summary.components.length) console.log('  (chưa có — chạy bootstrap)');
  for (const item of summary.components) console.log(`  ${item.component.padEnd(10)} key=${item.key} · ${item.recordedAt}`);
  console.log('Lần chạy gần nhất:');
  const phases = new Map();
  for (const entry of summary.runs) phases.set(entry.phase, entry);
  if (!phases.size) console.log('  (chưa có)');
  for (const [phase, entry] of phases) {
    console.log(`  ${phase.padEnd(14)} ${entry.status} · ${formatMs(entry.durationMs ?? 0)}${entry.reused ? ' · reuse' : ''}`);
  }
  console.log(`Khóa: ${payload.lock.held ? 'đang giữ' : 'trống'}`);
  return 0;
}

function isTierValid(tier) {
  return Object.hasOwn(TIERS, tier);
}

const COMMANDS = {
  'verify-deps': cmdVerifyDeps,
  'env-id': cmdEnvId,
  doctor: cmdDoctor,
  fingerprint: cmdFingerprint,
  plan: cmdPlan,
  bootstrap: cmdBootstrap,
  config: cmdConfig,
  start: cmdStart,
  health: cmdHealth,
  test: cmdTest,
  reset: cmdReset,
  stop: cmdStop,
  status: cmdStatus
};

async function main() {
  if (!command || flags.help === true || command === 'help') {
    console.log('Dùng: node .github/scripts/test-env/cli.mjs <command> [flags]\n');
    console.log('Lệnh:');
    for (const name of Object.keys(COMMANDS)) console.log(`  ${name}`);
    console.log('\nXem docs/TEST_ENVIRONMENT.md để biết quy trình đầy đủ.');
    return 0;
  }
  const handler = COMMANDS[command];
  if (!handler) {
    console.error(`::error::Lệnh không tồn tại: ${command}`);
    return 2;
  }
  return handler();
}

if (process.argv[1] && path.resolve(process.argv[1]) === CLI) {
  main()
    .then((code) => {
      process.exitCode = typeof code === 'number' ? code : process.exitCode ?? 0;
    })
    .catch((error) => {
      console.error(`::error::${error?.message ?? error}`);
      process.exitCode = 1;
    });
}

export { parseArgs, REPO_ROOT, compareRuns, readJson, writeJsonAtomic, nowIso, normalizeEnvId, slug };
