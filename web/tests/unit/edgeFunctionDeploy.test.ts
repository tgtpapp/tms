// Chống tái diễn sự cố "hàm Edge Function có mã nguồn nhưng KHÔNG BAO GIỜ được deploy":
// banner AI hằng ngày từng mất ảnh trên production vì daily-ai-banner được thêm vào
// danh sách deno check nhưng quên dòng `supabase functions deploy` trong CI.
// Test này quét supabase/functions/ và đối chiếu với .github/workflows/ci.yml.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const functionsDir = path.join(repoRoot, 'supabase/functions');
const ciPath = path.join(repoRoot, '.github/workflows/ci.yml');

// Hàm legacy còn deploy nhưng chưa từng vào danh sách deno check — ghi nhận rõ ràng,
// không âm thầm bỏ sót như daily-ai-banner trước đây.
function functionSlugs(): string[] {
  return fs.readdirSync(functionsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== '_shared')
    .map((e) => e.name)
    .filter((slug) => fs.existsSync(path.join(functionsDir, slug, 'index.ts')))
    .sort();
}

test('mọi Edge Function trong repo đều có dòng deploy trong CI', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  const missing = functionSlugs().filter((slug) => !ci.includes(`supabase functions deploy ${slug} `));
  assert.deepEqual(missing, [],
    'thiếu dòng `supabase functions deploy <slug>` trong .github/workflows/ci.yml — hàm sẽ không bao giờ lên production');
});

test('pull request CI diff uses the actual synthetic merge base, not a stale event base SHA', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  assert.ok(ci.includes('BASE="$(git rev-parse HEAD^1)"'),
    'security quick gate must compare against the first parent of the synthetic PR merge commit');
  assert.ok((ci.match(/base="\$\(git rev-parse HEAD\^1\)"/g) ?? []).length >= 2,
    'scope classification and shared regression must use the same current PR merge base');
  assert.doesNotMatch(ci, /github\.event\.pull_request\.base\.sha/,
    'a stale PR event base SHA must not cause unrelated main changes to be classified as part of the PR');
});

test('module và app build chạy độc lập trên PR/main/dispatch; shared scopes đi qua shared regression', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  const independentBuildEvents = "(github.event_name == 'pull_request' || github.event_name == 'workflow_dispatch' || (github.event_name == 'push' && (github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/heads/ai/self-heal-'))))";
  assert.ok(ci.includes(`${independentBuildEvents} && needs.changes.outputs.tenant == 'true' && needs.changes.outputs.shared_core != 'true' && needs.changes.outputs.shared_database != 'true' && needs.changes.outputs.shared_integration != 'true' && (needs.changes.outputs.shared_ci != 'true' || needs.changes.outputs.tenant_modules != '[]') && (needs.changes.outputs.e2e != 'true' || needs.changes.outputs.tenant_modules != '[]')`),
    'tenant-build phải chạy độc lập trên PR/main/self-heal và vẫn build khi module tenant cụ thể đổi cùng CI/E2E scope');
  assert.ok(ci.includes('if [ "$TENANT" = true ] && [ "$BUILD_REQUIRED" = true ]; then') && ci.includes('if [ "$TENANT_MODULES" != "[]" ] ||'),
    'CI gate phải yêu cầu tenant build cho module cụ thể, nhưng không ép build trên push feature branch bị policy bỏ qua');
  assert.ok(ci.includes(`${independentBuildEvents} && needs.changes.outputs.admin == 'true'`),
    'admin-build phải chạy riêng mỗi khi Super Admin nằm trong phạm vi, kể cả khi shared/E2E tenant cũng chạy');
  assert.ok(ci.includes('elif [ "${{ github.event_name }}" = "push" ]; then\n            base="${{ github.event.before }}"'),
    'mọi push branch phải phân loại theo commit trước đó, không coi branch push là unknown/full database');
  assert.ok(ci.includes("needs.changes.outputs.tenant_modules != '[]'"),
    'tenant module matrix phải chạy trên mọi event chỉ với module tenant đã phân loại');
  assert.ok(ci.includes("needs.changes.outputs.admin_modules != '[]'"),
    'Super Admin module matrix phải chạy trên mọi event chỉ với module Super Admin đã phân loại');
  for (const jobName of ['tenant-module-tests', 'admin-module-tests']) {
    const start = ci.indexOf(`  ${jobName}:\n`);
    const nextJobPattern = /^  [a-z][a-z0-9-]*:\s*$/gm;
    nextJobPattern.lastIndex = start + 1;
    const nextJob = nextJobPattern.exec(ci);
    const job = ci.slice(start, nextJob ? nextJob.index : undefined);
    assert.match(job, /strategy:\n      fail-fast: true\n      #[^\n]*\n      max-parallel: 1\n      matrix:/,
      `${jobName} phải chạy tuần tự để không khởi chạy module mới sau lỗi đầu tiên`);
  }
  const adminE2eStart = ci.indexOf('  admin-e2e:');
  const adminE2eEnd = ci.indexOf('  tenant-ci-gate:', adminE2eStart);
  const adminE2eJob = ci.slice(adminE2eStart, adminE2eEnd);
  assert.ok(adminE2eJob.includes(`${independentBuildEvents} && needs.changes.outputs.admin == 'true'`),
    'Super Admin smoke E2E phải chạy riêng khi Super Admin nằm trong phạm vi, không bị bỏ qua vì tenant/shared E2E');
  assert.ok(adminE2eJob.includes('needs: [changes, scope-validation, admin-build, test]'),
    'Super Admin smoke E2E phải đợi build Super Admin và shared regression để áp dụng stop-on-first-failure toàn app; runtime/build vẫn tách riêng');
  assert.ok(ci.includes('needs.admin-e2e.result'),
    'aggregate gate phải đợi và xác minh Super Admin smoke E2E trên main');
  assert.ok(ci.includes("needs.changes.outputs.shared_core == 'true' || needs.changes.outputs.shared_database == 'true' || needs.changes.outputs.shared_integration == 'true' || needs.changes.outputs.shared_ci == 'true' || needs.changes.outputs.e2e == 'true' || needs.changes.outputs.backend == 'true' || needs.changes.outputs.unknown == 'true'"),
    'shared regression chỉ chạy khi diff chạm shared scope, E2E, backend hoặc unknown');
  assert.ok(ci.includes('needs: [changes, scope-validation, test, tenant-module-tests, admin-module-tests, tenant-build, admin-build,'),
    'aggregate gate phải đợi đúng các module/app build jobs trước khi tổng hợp');
  assert.ok(!ci.includes("modules='[\"M01\",\"M02\",\"M03\",\"M04\",\"M05\",\"M06\",\"M07\",\"M08\",\"M09\",\"M10\",\"SA01\",\"SA02\",\"SA03\",\"SA04\",\"SA05\",\"SA06\",\"SA07\",\"SA08\",\"SA09\",\"SA10\",\"SA11\"]'"),
    'main không được ép mọi thay đổi module thành full matrix');
  const sharedDependencyBuildCondition = "if: needs.changes.outputs.shared_core == 'true' || needs.changes.outputs.shared_database == 'true' || needs.changes.outputs.shared_integration == 'true'";
  assert.equal(ci.split('\n').filter((line) => line.trim() === sharedDependencyBuildCondition).length, 1,
    'Shared regression chỉ build TMS tenant tại đây; Super Admin được build trong job độc lập');
  const adminSelector = ci.split('\n').find((line) => line.includes('then admin=true; else admin=false;')) ?? '';
  const tenantSelector = ci.split('\n').find((line) => line.includes('then tenant=true; else tenant=false;')) ?? '';
  assert.match(adminSelector, /super-admin\\|shared-database\\|shared-integration/,
    'Shared Database/Integration phải chọn Super Admin');
  assert.match(tenantSelector, /tms-tenant\\|shared-database\\|shared-integration/,
    'Shared Database/Integration phải chọn TMS tenant');
  assert.doesNotMatch(adminSelector, /shared-ci/,
    'Shared CI-only PR không được chọn Super Admin build/Preview');
  assert.doesNotMatch(tenantSelector, /shared-ci/,
    'Shared CI-only PR không được chọn TMS tenant build/Preview');
});

test('Playwright E2E stops at the first failure and does not cache an empty suite as PASS', () => {
  const moduleRunner = fs.readFileSync(path.join(repoRoot, '.github/scripts/run-module-unit-tests.mjs'), 'utf8');
  assert.match(moduleRunner, /if \(!selected\.length\)[\s\S]*process\.exit\(1\)/,
    'a changed module without an owned unit test must fail closed, never report a successful empty test run');
  const moduleFingerprint = fs.readFileSync(path.join(repoRoot, '.github/scripts/module-test-fingerprint.mjs'), 'utf8');
  for (const input of ['.github/actions/tms-node-setup/action.yml', 'web/package.json', 'deno.json', 'deno.lock']) {
    assert.ok(moduleFingerprint.includes(input),
      `module PASS fingerprint must include test execution input ${input}`);
  }
  assert.match(moduleFingerprint, /process\.version[\s\S]*process\.platform[\s\S]*process\.arch/,
    'module PASS fingerprint must include runtime identity');

  for (const configPath of ['playwright.config.ts', 'playwright.admin.config.ts', 'playwright.vexere.config.ts']) {
    const config = fs.readFileSync(path.join(repoRoot, 'web', configPath), 'utf8');
    assert.match(config, /fullyParallel: false/,
      `${configPath} must not start browser tests in parallel after a failure`);
    assert.match(config, /retries: 0/,
      `${configPath} must not retry a failed test and hide the first failure`);
    assert.match(config, /workers: process\.env\.CI \? 1 : undefined/,
      `${configPath} must use one worker in CI`);
    assert.match(config, /maxFailures: process\.env\.CI \? 1 : 0/,
      `${configPath} must stop the suite after the first failed test in CI`);
  }

  const ci = fs.readFileSync(ciPath, 'utf8');
  const fingerprints = fs.readFileSync(path.join(repoRoot, '.github/scripts/ci-stage-fingerprint.mjs'), 'utf8');
  for (const input of ['web/public/', 'web/.env', 'web/index.html', 'web/vite.config.', 'web/tsconfig', 'web/postcss.config.', 'web/tailwind.config.']) {
    assert.ok(fingerprints.includes(input),
      `E2E/build fingerprint must include app input ${input} so cached PASS is invalidated when it changes`);
  }
  assert.match(fingerprints, /'tenant-e2e': \[[^\n]*web\/public\/[^\n]*web\/vite\.config\./,
    'tenant E2E fingerprint must cover the built app entrypoint and Vite config');
  assert.match(fingerprints, /'admin-e2e': \[[^\n]*web\/public\/[^\n]*web\/admin\.html[^\n]*web\/vite\.config\./,
    'admin E2E fingerprint must cover the built Super Admin entrypoint and Vite config');
  const start = ci.indexOf('      - name: Chạy kiểm thử giao diện theo spec module');
  const end = ci.indexOf('      - name: Tóm tắt lỗi kiểm thử giao diện', start);
  const e2eBlock = ci.slice(start, end);
  assert.match(e2eBlock, /id: tenant-e2e-specs[\s\S]*?selected=false[\s\S]*?exit 0/,
    'empty module E2E selection must be explicitly N/A');
  assert.match(e2eBlock, /Ghi dấu PASS E2E TMS tenant\n        if: [^\n]*tenant-e2e-specs\.outputs\.selected == 'true'/,
    'an empty E2E selection must never create a PASS marker');
  assert.match(e2eBlock, /Lưu PASS E2E TMS tenant\n        if: [^\n]*tenant-e2e-specs\.outputs\.selected == 'true'/,
    'an empty E2E selection must never create a reusable PASS cache');
});

test('Shared gate aggregate references each independent gate without self-reference', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  assert.ok(ci.includes("SHARED_CI_RESULT: ${{ needs.shared-ci-gate.result }}"),
    'Shared gates aggregate must read the independent Shared CI gate result');
  assert.ok(!ci.includes("SHARED_CI_RESULT: ${{ needs.shared-gates-gate.result }}"),
    'Shared gates aggregate must not reference itself');
});

test('CI chỉ deno check Edge Function bị ảnh hưởng và quét toàn bộ khi shared contract đổi', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  const denoSelection = ci.split('\n').find((line) =>
    line.includes('if [ "$files" = ALL ]') && line.includes("grep -q '^supabase/functions/_shared/'")
  ) ?? '';
  assert.ok(denoSelection.includes('needs.changes.outputs.shared_core') &&
    denoSelection.includes('needs.changes.outputs.shared_database') &&
    denoSelection.includes('needs.changes.outputs.shared_integration') &&
    !denoSelection.includes('needs.changes.outputs.shared_ci') &&
    denoSelection.includes("grep -q '^supabase/functions/_shared/'"),
    'Shared Core/Database/Integration mới mở rộng Edge check; Shared CI-only không kéo Edge consumer');
  assert.doesNotMatch(denoSelection, /github\.event_name/,
    'module-only push không được tự mở rộng Deno check sang mọi Edge Function');
  const lines = ci.split('\n');
  const denoUnitIndex = lines.findIndex((line) => line.includes('run: deno test supabase/tests/unit/'));
  const denoUnitCondition = lines[denoUnitIndex - 1] ?? '';
  assert.ok(denoUnitCondition.includes("shared_core == 'true'") &&
    denoUnitCondition.includes("shared_integration == 'true'"),
    'Deno unit suite chỉ chạy theo Shared Core/Integration');
  assert.doesNotMatch(denoUnitCondition, /shared_ci/,
    'Shared CI-only không được kéo Deno unit suite');
  assert.doesNotMatch(denoUnitCondition, /shared_database|github\.event_name/,
    'DB-only hoặc module-only push không được kéo toàn bộ Deno unit suite');
  const webUnitIndex = lines.findIndex((line) => line.includes('run: npm run test:unit'));
  const webUnitIf = lines[webUnitIndex - 2] ?? '';
  assert.ok(webUnitIf.includes("shared_core == 'true'"),
    'web unit suite phải chạy khi Shared Core thay đổi');
  assert.doesNotMatch(webUnitIf, /shared_ci/,
    'Shared CI-only không được kéo toàn bộ web unit suite');
  assert.doesNotMatch(webUnitIf, /shared_database|shared_integration|github\.event_name/,
    'module-only, DB-only, Integration-only không được kéo toàn bộ web unit suite');
  assert.ok(ci.includes('find supabase/functions -mindepth 1 -maxdepth 1 -type d'),
    'full fallback phải liệt kê mọi Edge Function');
  assert.ok(ci.includes("awk -F/ '$1 == \"supabase\" && $2 == \"functions\" {print $3}'"),
    'PR phải lấy đúng slug function từ danh sách tệp thay đổi');
  assert.ok(ci.includes('deno check "supabase/functions/$dir/index.ts"'),
    'phải deno check từng function đã chọn');
  assert.equal((ci.match(/deno check "supabase\/functions\/\$dir\/index\.ts"/g) ?? []).length, 1,
    'chỉ duy trì một điểm chạy deno check có scope');
  for (const slug of functionSlugs()) {
    assert.ok(ci.includes(`supabase functions deploy ${slug} `),
      `thiếu deploy mapping cho Edge Function ${slug}`);
  }
});

// Sự cố EM-006/EM-011: Production đã ghi 12 phiên bản migration "áp ngoài CI" (dấu thời gian tự sinh)
// mà repo không có tệp. `supabase db push` chỉ so PHIÊN BẢN nên báo
// "Remote migration versions not found in local migrations directory." và dừng trước mọi migration
// mới ⇒ Edge Function không được deploy. Giữ tệp rỗng tương ứng là điều kiện để pipeline deploy
// chạy lại được; xoá chúng sẽ làm job deploy đỏ lại ngay.
const OUT_OF_BAND_VERSIONS = [
  '20261219074134',
  '20261219074208',
  '20261219080303',
  '20261219080410',
  '20261219100000',
  '20261219110000',
  '20261219120000',
  '20261222041820',
  '20261222041846',
  '20261223021453',
  '20261223022338',
  '20261223091613',
];

test('giữ tệp cho các phiên bản migration đã áp ngoài CI (khớp lịch sử Production)', () => {
  const files = fs.readdirSync(path.join(repoRoot, 'supabase/migrations'));
  const missing = OUT_OF_BAND_VERSIONS.filter((v) => !files.some((f) => f.startsWith(`${v}_`)));
  assert.deepEqual(missing, [],
    'thiếu tệp rỗng cho phiên bản đã áp ngoài CI → supabase db push báo lệch lịch sử, deploy đỏ (EM-006)');
});

test('tenant app runtime cannot mount or bundle the Super Admin control center', () => {
  const tenantApp = fs.readFileSync(path.join(repoRoot, 'web/src/App.tsx'), 'utf8');
  const adminEntry = fs.readFileSync(path.join(repoRoot, 'web/src/admin.tsx'), 'utf8');
  assert.doesNotMatch(tenantApp, /SuperAdminControlCenter|kind: 'platform'/,
    'TMS tenant entrypoint must not import or route to the Super Admin runtime');
  assert.match(adminEntry, /SuperAdminControlCenter/,
    'Super Admin control center must remain mounted only by its dedicated entrypoint');
});


test('fuel alerts have an independent error boundary from the active tenant module', () => {
  const shell = fs.readFileSync(path.join(repoRoot, 'web/src/screens/TenantShell.tsx'), 'utf8');
  const activeScreenGuard = shell.indexOf('<ScreenGuard key={tab}');
  const fuelAlertGuard = shell.indexOf('<ScreenGuard key="fuel-alerts"');
  assert.ok(activeScreenGuard >= 0 && fuelAlertGuard > activeScreenGuard,
    'fuel alerts must be rendered in a separate ScreenGuard after the active module boundary');
  const activeBoundary = shell.slice(activeScreenGuard, fuelAlertGuard);
  assert.doesNotMatch(activeBoundary, /FuelPriceAlert|FuelReportAlert/,
    'fuel alert components must not be able to trip the active module error boundary');
  const isolatedBoundary = shell.slice(fuelAlertGuard, shell.indexOf('</ScreenGuard>', fuelAlertGuard));
  assert.match(isolatedBoundary, /FuelPriceAlert/);
  assert.match(isolatedBoundary, /FuelReportAlert/);
});


test('tenant shell isolates shared global widgets from each other and active module failures', () => {
  const shell = fs.readFileSync(path.join(repoRoot, 'web/src/screens/TenantShell.tsx'), 'utf8');
  for (const name of ['Chuông thông báo', 'Thanh điều hướng di động', 'Music Dock', 'Camera Dock', 'Ask AI Preview', 'AI Chat Dock']) {
    assert.ok(shell.includes(`name="${name}"`), `missing independent error boundary for ${name}`);
  }
  const dockStart = shell.indexOf('<ScreenGuard name="Music Dock"');
  const cameraStart = shell.indexOf('<ScreenGuard name="Camera Dock"');
  assert.ok(dockStart >= 0 && cameraStart > dockStart,
    'Music and Camera docks must have separate error boundaries');
  const musicBoundary = shell.slice(dockStart, cameraStart);
  assert.match(musicBoundary, /<MusicDock\s*\/>/);
  assert.doesNotMatch(musicBoundary, /CameraDock|AiChatDock/);
});


test('support polling stops on unmount and never overlaps requests', () => {
  const support = fs.readFileSync(path.join(repoRoot, 'web/src/screens/Support.tsx'), 'utf8');
  assert.equal((support.match(/const loading = useRef\(false\)/g) ?? []).length, 2,
    'ticket list and thread must serialize their own polling requests');
  assert.equal((support.match(/live.current = false/g) ?? []).length, 2,
    'both support polling lifecycles must deactivate on unmount');
  assert.equal((support.match(/window.clearInterval\(iv\)/g) ?? []).length, 2,
    'both support polling intervals must be cleared on unmount');
  assert.match(support, /if \(!live.current \|\| loading.current\) return;/);
});


test('notification store invalidates stale in-flight reads when its last subscriber leaves', () => {
  const notify = fs.readFileSync(path.join(repoRoot, 'web/src/components/NotifyBell.tsx'), 'utf8');
  assert.match(notify, /generation: number/);
  assert.match(notify, /const generation = store\.generation/);
  assert.equal((notify.match(/generation !== store\.generation \|\| !store\.subs\.size/g) ?? []).length, 2,
    'full and incremental reads must reject results from an obsolete subscription generation');
  assert.match(notify, /store\.generation \+= 1/);
  assert.match(notify, /if \(generation === store\.generation\) \{/,
    'an old request must not clear busy state or consume the rerun flag of a newer session');
});


test('trip refresh ignores async responses and reruns after the screen unmounts', () => {
  const trips = fs.readFileSync(path.join(repoRoot, 'web/src/screens/Trips.tsx'), 'utf8');
  assert.match(trips, /const mountedRef = useRef\(false\)/);
  assert.match(trips, /return \(\) => \{ mountedRef\.current = false; \}/);
  assert.ok((trips.match(/!mountedRef\.current \|\| run !== loadRunRef\.current/g) ?? []).length >= 4,
    'trip, crew, order and final state updates must reject stale/unmounted requests');
  assert.match(trips, /if \(mountedRef\.current && st\.rerun\)/,
    'queued refreshes must not restart after the screen has unmounted');
  assert.match(trips, /void doLoad\(\)\.catch\(\(error\) => \{[\s\S]*?toast\('error', errMsg\(error\)\)[\s\S]*?\}\)\.finally\(/,
    'transport-level rejected refreshes must be surfaced and handled before the queue is released');
  assert.match(trips, /let active = true;[\s\S]*?if \(active\) scheduleChuyen\(1000\)/,
    'late trip realtime events must be ignored after unsubscribe');
  assert.match(trips, /active = false;[\s\S]*?removeChannel\(ch\)/,
    'realtime subscription cleanup must invalidate callbacks before removing the channel');
});
