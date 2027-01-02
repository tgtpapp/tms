import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyPaths, globToRegExp } from './classify-module-scope.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.resolve(here, '../module-ownership.json'), 'utf8'));

const workflowLines = fs.readFileSync(path.resolve(here, '../workflows/ci.yml'), 'utf8').split(String.fromCharCode(10));
function workflowCondition(job) {
  const start = workflowLines.indexOf(`  ${job}:`);
  return start < 0 ? '' : workflowLines.slice(start + 1).find((line) => line.startsWith('    if:')) ?? '';
}
const adminBuildCondition = workflowCondition('admin-build');
const adminE2eCondition = workflowCondition('admin-e2e');
for (const [name, condition] of [['admin-build', adminBuildCondition], ['admin-e2e', adminE2eCondition]]) {
  assert.ok(condition.includes("needs.changes.outputs.admin == 'true'"), `${name} must run whenever Super Admin is in the affected app scope`);
  assert.ok(!condition.includes("needs.changes.outputs.e2e != 'true'"), `${name} must not be skipped when tenant/shared E2E also runs`);
  assert.ok(!condition.includes("needs.changes.outputs.shared_core != 'true'"), `${name} must still run independently for Shared Core changes`);
  assert.ok(!condition.includes("needs.changes.outputs.shared_database != 'true'"), `${name} must still run independently for Shared Database changes`);
  assert.ok(!condition.includes("needs.changes.outputs.shared_integration != 'true'"), `${name} must still run independently for Shared Integration changes`);
}

const expectedModules = [
  ...Array.from({ length: 10 }, (_, i) => `M${String(i + 1).padStart(2, '0')}`),
  ...Array.from({ length: 11 }, (_, i) => `SA${String(i + 1).padStart(2, '0')}`)
];

const allModuleSql = execFileSync(process.execPath, [
  path.resolve(here, 'select-module-sql-tests.mjs'), ...expectedModules
], { cwd: path.resolve(here, '../..'), encoding: 'utf8' }).trim().split(String.fromCharCode(10));
assert.ok(allModuleSql.length > 0, 'module ownership must expose SQL contracts');
assert.equal(new Set(allModuleSql).size, allModuleSql.length, 'module SQL selector must deduplicate contracts');
const m01Sql = execFileSync(process.execPath, [
  path.resolve(here, 'select-module-sql-tests.mjs'), 'M01'
], { cwd: path.resolve(here, '../..'), encoding: 'utf8' });
assert.ok(m01Sql.includes('supabase/tests/database/07_nhan_su.test.sql'), 'M01 must select its owned staff SQL contract');
assert.ok(!m01Sql.includes('supabase/tests/database/05_loai_xe_so_do_ghe.test.sql'), 'M01 must not select M02 SQL contracts');

function has(result, scope) { assert.ok(result.scopes.includes(scope), `expected scope ${scope}, got ${result.scopes}`); }
function lacks(result, scope) { assert.ok(!result.scopes.includes(scope), `unexpected scope ${scope}, got ${result.scopes}`); }

const m01 = classifyPaths(['web/src/screens/Staff.tsx'], manifest);
has(m01, 'M01'); lacks(m01, 'M02'); lacks(m01, 'SA01');
assert.deepEqual(m01.apps, ['tms-tenant']);
assert.equal(m01.unknown, false);

const cross = classifyPaths(['web/src/screens/Driver.tsx'], manifest);
has(cross, 'M01'); has(cross, 'M03');
assert.equal(cross.unknown, false);

const saTenant = classifyPaths(['web/src/screens/SuperAdminTenants.tsx'], manifest);
has(saTenant, 'SA01'); has(saTenant, 'SA02'); lacks(saTenant, 'M07');
assert.deepEqual(saTenant.apps, ['super-admin']);

const saHeal = classifyPaths(['web/src/screens/SuperAdminSelfHealing.tsx'], manifest);
has(saHeal, 'SA05'); lacks(saHeal, 'M09');

const adminOnlyE2e = classifyPaths(['web/e2e/admin/super-admin-smoke.spec.ts', 'web/playwright.admin.config.ts'], manifest);
assert.deepEqual(adminOnlyE2e.modules, [], 'Super Admin-only E2E must not pull tenant modules');
assert.deepEqual(adminOnlyE2e.apps, ['super-admin']);
assert.equal(adminOnlyE2e.scopes.includes('shared-admin-e2e'), true);

const tenantSpecs = execFileSync(process.execPath, [path.resolve(here, 'list-module-e2e.mjs'), JSON.stringify(expectedModules)], {
  cwd: path.resolve(here, '../..'), encoding: 'utf8'
  });
assert.ok(tenantSpecs.includes('dang-nhap-phan-quyen.spec.ts'), 'tenant auth regression must remain in the tenant runner');
assert.ok(!tenantSpecs.includes('admin/super-admin-smoke.spec.ts'), 'Super Admin E2E must never enter the tenant runner');
const tenantPlaywright = fs.readFileSync(path.resolve(here, '../../web/playwright.config.ts'), 'utf8');
assert.ok(tenantPlaywright.includes("testIgnore: ['**/e2e/admin/**', '**/e2e/vexere-*.spec.ts']"), 'tenant Playwright config must exclude Super Admin and standalone Vexere extension specs');
assert.ok(!tenantSpecs.includes('vexere-date-dom.spec.ts'), 'Vexere extension E2E must not enter the shared tenant runner');

const sharedAuth = classifyPaths(['web/e2e/dang-nhap-phan-quyen.spec.ts'], manifest);
assert.deepEqual(sharedAuth.modules, ['M07', 'SA03', 'SA08']);
assert.deepEqual(sharedAuth.apps, ['super-admin', 'tms-tenant']);

const tenantApp = classifyPaths(['web/src/App.tsx'], manifest);
has(tenantApp, 'shared-core');
assert.deepEqual(tenantApp.apps, ['tms-tenant'], 'tenant entrypoint changes must not trigger Super Admin build');
assert.deepEqual(tenantApp.modules, [],
  'tenant Shared Core entrypoint is tested by its app build and dedicated Shared Core contracts, not every module suite');

const adminCore = classifyPaths(['web/src/lib/superAdmin.ts'], manifest);
has(adminCore, 'shared-core');
assert.deepEqual(adminCore.apps, ['super-admin']);
assert.deepEqual(adminCore.modules, [],
  'Super Admin Shared Core is tested by its app build and dedicated contracts, not every module suite');

const crossAppCore = classifyPaths(['web/src/lib/supabase.ts'], manifest);
has(crossAppCore, 'shared-core');
assert.deepEqual(crossAppCore.apps, ['super-admin', 'tms-tenant']);
assert.deepEqual(crossAppCore.modules, [],
  'cross-app Shared Core must not fan out to every module in both applications');

const platformOverview = classifyPaths(['web/src/lib/platformOverview.ts'], manifest);
has(platformOverview, 'SA06'); has(platformOverview, 'SA10'); lacks(platformOverview, 'shared-core');
assert.deepEqual(platformOverview.modules, ['SA06', 'SA10'],
  'Platform Overview logic is module-owned and must not fan out to unrelated modules');
assert.deepEqual(platformOverview.apps, ['super-admin']);

const adminRuntime = classifyPaths(['web/src/screens/SuperAdminControlCenter.tsx'], manifest);
has(adminRuntime, 'app-shell');
assert.deepEqual(adminRuntime.modules, expectedModules.filter((scope) => scope.startsWith('SA')));
assert.deepEqual(adminRuntime.apps, ['super-admin'], 'Super Admin runtime changes must not trigger tenant build');
assert.equal(adminRuntime.unknown, false);

const adminUiStyles = classifyPaths(['web/src/screens/SuperAdminControlCenter.css'], manifest);
has(adminUiStyles, 'style-only');
assert.deepEqual(adminUiStyles.modules, [], 'CSS-only changes must skip business-module test matrices');
assert.deepEqual(adminUiStyles.apps, ['super-admin'], 'CSS-only changes must still build the owning app');
assert.equal(adminUiStyles.style_only, true);
assert.equal(adminUiStyles.unknown, false);

const tenantStyles = classifyPaths(['web/src/screens/Dashboard.css'], manifest);
has(tenantStyles, 'style-only');
assert.deepEqual(tenantStyles.modules, [], 'tenant CSS-only changes must skip business-module tests');
assert.deepEqual(tenantStyles.apps, ['tms-tenant']);
assert.equal(tenantStyles.style_only, true);
assert.equal(tenantStyles.unknown, false);

const moduleOwnedStyles = classifyPaths(['web/src/components/BannerCanvasStudio.css'], manifest);
has(moduleOwnedStyles, 'style-only');
assert.deepEqual(moduleOwnedStyles.modules, [], 'module-owned CSS-only change must skip business-module tests');
assert.deepEqual(moduleOwnedStyles.apps, ['tms-tenant'], 'module-owned CSS-only change must still build the owning app');
assert.equal(moduleOwnedStyles.style_only, true);
assert.equal(moduleOwnedStyles.unknown, false);

const sharedCoreStyles = classifyPaths(['web/src/styles.css'], manifest);
has(sharedCoreStyles, 'style-only');
lacks(sharedCoreStyles, 'shared-core');
assert.deepEqual(sharedCoreStyles.modules, [], 'shared-core CSS-only change must not fan out to business-module matrices');
assert.deepEqual(sharedCoreStyles.apps, ['super-admin', 'tms-tenant'], 'shared-core CSS-only change must still build both owning apps');
assert.equal(sharedCoreStyles.style_only, true);
assert.equal(sharedCoreStyles.unknown, false);

const unknownStyles = classifyPaths(['web/src/screens/UnownedNewScreen.css'], manifest);
assert.equal(unknownStyles.style_only, false, 'unowned CSS must fail closed, not be treated as safe style-only');
assert.equal(unknownStyles.unknown, true);
has(unknownStyles, 'unknown');
assert.equal(unknownStyles.modules.length, 20, 'unowned CSS must keep fail-closed module expansion');

const mixedStylesAndLogic = classifyPaths(['web/src/screens/Docs.css', 'web/src/screens/Docs.tsx'], manifest);
assert.equal(mixedStylesAndLogic.style_only, false, 'mixed CSS and logic changes must retain strict module checks');
assert.ok(mixedStylesAndLogic.modules.includes('M06'));

const saTenantUi = classifyPaths(['web/src/screens/SuperAdminTenants.tsx'], manifest);
assert.deepEqual(saTenantUi.modules, ['SA01', 'SA02']);
assert.deepEqual(saTenantUi.apps, ['super-admin']);
assert.equal(saTenantUi.unknown, false);

const saAccountsUi = classifyPaths(['web/src/screens/SuperAdminAccounts.tsx'], manifest);
assert.deepEqual(saAccountsUi.modules, ['SA03', 'SA08']);
assert.deepEqual(saAccountsUi.apps, ['super-admin']);
assert.equal(saAccountsUi.unknown, false);

const db = classifyPaths(['supabase/migrations/20261224090000_fix_m04_idempotency_and_parcel_refunds.sql'], manifest);
has(db, 'shared-database');
assert.equal(db.unknown, false);
assert.deepEqual(db.modules, [], 'Shared Database regression must not select unrelated module suites');
assert.deepEqual(db.apps, ['shared-database']);

const tenantShell = classifyPaths(['web/index.html'], manifest);
assert.deepEqual(tenantShell.modules, expectedModules.filter((scope) => scope.startsWith('M')));
assert.equal(tenantShell.apps.includes('super-admin'), false);
const adminShell = classifyPaths(['web/admin.html'], manifest);
assert.deepEqual(adminShell.modules, expectedModules.filter((scope) => scope.startsWith('SA')));
assert.equal(adminShell.apps.includes('tms-tenant'), false);

const iconSystem = classifyPaths(['web/src/components/IconPackArtwork.tsx'], manifest);
has(iconSystem, 'icon-system');
lacks(iconSystem, 'shared-core');
assert.deepEqual(iconSystem.modules, [], 'icon-system changes must not trigger unrelated module suites');
assert.deepEqual(iconSystem.apps, ['super-admin', 'tms-tenant']);
assert.equal(iconSystem.unknown, false);

const iconPackAssets = classifyPaths([
  'web/public/assets/ai-icon-packs/manifest.json',
  'web/public/assets/ai-icon-packs/ai-glassy-pastel/upload-18.png'
], manifest);
assert.equal(iconPackAssets.unknown, false, 'icon-pack assets must remain explicitly owned');
lacks(iconPackAssets, 'shared-core');
assert.deepEqual(iconPackAssets.modules, [], 'icon-pack data changes must not trigger unrelated module suites');
assert.deepEqual(iconPackAssets.apps, [], 'icon-pack data changes must not trigger tenant/admin builds');

const ci = classifyPaths(['.github/workflows/ci.yml'], manifest);
has(ci, 'shared-ci');
assert.deepEqual(ci.modules, [], 'Shared CI validation must not select business modules');
assert.deepEqual(ci.apps, ['shared-ci']);

const vexere = classifyPaths(['extension/vexere-tab-reader/src/reader.js'], manifest);
has(vexere, 'M10'); lacks(vexere, 'M03');

const unknown = classifyPaths(['web/src/components/NewUnmappedFeature.tsx'], manifest);
has(unknown, 'unknown');
assert.equal(unknown.unknown, true);
assert.deepEqual(unknown.unmatched, ['web/src/components/NewUnmappedFeature.tsx']);
assert.equal(unknown.safe_to_skip_unmatched, false);
assert.equal(unknown.modules.length, 21, 'unknown path must select all 21 modules');
assert.ok(unknown.apps.includes('tms-tenant'));
assert.ok(unknown.apps.includes('super-admin'));
has(unknown, 'shared-database');
has(unknown, 'shared-edge');
has(unknown, 'shared-ci');



for (const scope of expectedModules) {
  const rule = manifest.rules.find((item) => item.scope === scope);
  assert.ok(rule, `missing ownership rule for ${scope}`);
  assert.ok(rule.paths.length > 0, `empty ownership paths for ${scope}`);
  const sample = rule.paths.find((pattern) => !pattern.includes('*') && !pattern.includes('?')) ?? rule.paths[0];
  const result = classifyPaths([sample.replaceAll('**', 'sample').replaceAll('*', 'sample')], manifest);
  has(result, scope);
  assert.equal(result.unknown, false, `representative path for ${scope} must be classified`);
  assert.ok(result.apps.includes(scope.startsWith('SA') ? 'super-admin' : 'tms-tenant'),
    `wrong app mapping for ${scope}: ${result.apps}`);
}
assert.deepEqual(expectedModules.filter((scope) => !manifest.rules.some((rule) => rule.scope === scope)), []);

for (const rule of manifest.rules) {
  assert.ok(rule.scope, 'every ownership rule needs a scope');
  assert.ok(Array.isArray(rule.paths) && rule.paths.length, `scope ${rule.scope} needs explicit paths`);
  for (const pattern of rule.paths) {
    assert.doesNotThrow(() => globToRegExp(pattern), `invalid glob pattern: ${pattern}`);
  }
}

const mixed = classifyPaths([
  'web/src/screens/Staff.tsx',
  'web/src/screens/SuperAdminSelfHealing.tsx'
], manifest);
assert.deepEqual(mixed.modules, ['M01', 'SA05']);
assert.deepEqual(mixed.apps, ['super-admin', 'tms-tenant']);
assert.equal(mixed.unknown, false);

const unknownWorkflow = classifyPaths(['.github/workflows/new-unreviewed.yml'], manifest);
has(unknownWorkflow, 'shared-ci');
assert.deepEqual(unknownWorkflow.modules, []);
assert.equal(unknownWorkflow.unknown, false);

const sharedCiOnly = classifyPaths(['.github/workflows/ci.yml'], manifest);
has(sharedCiOnly, 'shared-ci');
assert.deepEqual(sharedCiOnly.modules, [], 'Shared CI edits must not select unrelated business modules');
assert.deepEqual(sharedCiOnly.apps, ['shared-ci']);
assert.equal(sharedCiOnly.unknown, false);

const ciContractTest = classifyPaths(['web/tests/unit/edgeFunctionDeploy.test.ts'], manifest);
has(ciContractTest, 'shared-ci');
assert.deepEqual(ciContractTest.modules, [], 'CI contract test must not select business modules');
assert.deepEqual(ciContractTest.apps, ['shared-ci']);
assert.equal(ciContractTest.unknown, false);

const sharedDbOnly = classifyPaths(['supabase/migrations/20261224150000_shared_contract.sql'], manifest);
has(sharedDbOnly, 'shared-database');
assert.deepEqual(sharedDbOnly.modules, [], 'Shared Database edits must use DB regression, not every module matrix');
assert.deepEqual(sharedDbOnly.apps, ['shared-database']);

const sharedEdgeOnly = classifyPaths(['supabase/functions/_shared/doc_types.ts'], manifest);
has(sharedEdgeOnly, 'shared-edge');
assert.deepEqual(sharedEdgeOnly.modules, [], 'Shared Edge contract edits must not select unrelated module suites');
assert.deepEqual(sharedEdgeOnly.apps, ['shared-integration']);

const sharedCoreOnly = classifyPaths(['web/src/config.ts'], manifest);
has(sharedCoreOnly, 'shared-core');
assert.deepEqual(sharedCoreOnly.modules, [], 'Shared Core must not fan out to unrelated module suites; run its dedicated contract tests');
assert.deepEqual(sharedCoreOnly.apps, ['super-admin', 'tms-tenant']);

const trackedFiles = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const trackedClassification = classifyPaths(trackedFiles, manifest);
assert.equal(trackedClassification.unknown, false,
  `all tracked repository files must have an owner; missing: ${trackedClassification.unmatched.join(', ')}`);
assert.equal(trackedClassification.files.length, trackedFiles.length,
  'every tracked file must be considered by the classifier');

// Isolation matrix: mỗi fixture phải chọn đúng owner và chỉ các consumer đã khai báo.
// Các cặp SA01/SA02, SA03/SA08, SA06/SA10, SA11 dùng chung màn hình/code hiện tại;
// shared-auth E2E được kiểm tra riêng ở trên (M07 + SA03 + SA08).
const expectedSelection = {
  SA02: ['SA01', 'SA02'],
  SA03: ['SA03', 'SA08'],
  SA06: ['SA06', 'SA10'],
  SA10: ['SA06', 'SA10']
};
const isolationFixtures = {};
for (const scope of expectedModules) {
  const tenantScope = scope.startsWith('M');
  const ownedApp = tenantScope ? 'tms-tenant' : 'super-admin';
  const otherApp = tenantScope ? 'super-admin' : 'tms-tenant';
  const expected = expectedSelection[scope] ?? [scope];
  const fixture = trackedFiles.find((file) => {
    if (!/\.(?:tsx?|jsx?|mjs)$/.test(file) || /\.test\.|\.spec\./.test(file)) return false;
    const result = classifyPaths([file], manifest);
    const shared = result.scopes.some((item) => [
      'shared-core', 'shared-database', 'shared-edge', 'shared-ci',
      'shared-auth', 'app-shell', 'unknown'
    ].includes(item));
    return !result.unknown
      && !shared
      && JSON.stringify(result.modules) === JSON.stringify(expected)
      && result.apps.includes(ownedApp)
      && !result.apps.includes(otherApp);
  });
  assert.ok(fixture, `no correctly isolated representative for ${scope}; expected modules ${expected.join(', ')}`);
  const result = classifyPaths([fixture], manifest);
  assert.deepEqual(result.modules, expected, `${scope} selected an undeclared module via ${fixture}`);
  const wrongSide = result.modules.filter((module) => tenantScope ? module.startsWith('SA') : module.startsWith('M'));
  assert.deepEqual(wrongSide, [], `${scope} crossed application boundary via ${fixture}`);
  isolationFixtures[scope] = { fixture, selected: result.modules };
}
for (const scope of expectedModules) {
  const selected = new Set(isolationFixtures[scope].selected);
  const notRun = expectedModules.filter((module) => !selected.has(module));
  assert.ok(notRun.length > 0, `${scope} fixture unexpectedly selects every module`);
  console.log(`[isolation-matrix] ${scope}: RUN ${[...selected].join(', ')} | NOT RUN ${notRun.join(', ')} | ${isolationFixtures[scope].fixture}`);
}

console.log(`module ownership classifier: 9 baseline + ${expectedModules.length} module + ${trackedFiles.length} tracked-file coverage + cross-app matrix passed`);


