import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyPaths, globToRegExp } from './classify-module-scope.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.resolve(here, '../module-ownership.json'), 'utf8'));

const expectedModules = [
  ...Array.from({ length: 10 }, (_, i) => `M${String(i + 1).padStart(2, '0')}`),
  ...Array.from({ length: 10 }, (_, i) => `SA${String(i + 1).padStart(2, '0')}`)
];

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

const sharedAuth = classifyPaths(['web/e2e/dang-nhap-phan-quyen.spec.ts'], manifest);
assert.deepEqual(sharedAuth.modules, ['M07', 'SA03', 'SA08']);
assert.deepEqual(sharedAuth.apps, ['super-admin', 'tms-tenant']);

const sharedApp = classifyPaths(['web/src/App.tsx'], manifest);
has(sharedApp, 'shared-core');
assert.deepEqual(sharedApp.apps, ['super-admin', 'tms-tenant']);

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
assert.equal(unknown.modules.length, 20, 'unknown path must select all 20 modules');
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
assert.equal(sharedCoreOnly.modules.length, 20, 'Shared Core deliberately expands to all dependent modules');
assert.deepEqual(sharedCoreOnly.apps, ['super-admin', 'tms-tenant']);

const trackedFiles = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const trackedClassification = classifyPaths(trackedFiles, manifest);
assert.equal(trackedClassification.unknown, false,
  `all tracked repository files must have an owner; missing: ${trackedClassification.unmatched.join(', ')}`);
assert.equal(trackedClassification.files.length, trackedFiles.length,
  'every tracked file must be considered by the classifier');

// Cross-app isolation matrix: each module must have a real tracked representative.
// A module may share a screen/file with another module in the same app, but a
// tenant-only representative must never select Super Admin modules (and vice versa).
const isolationFixtures = {};
for (const scope of expectedModules) {
  const tenantScope = scope.startsWith('M');
  const ownedApp = tenantScope ? 'tms-tenant' : 'super-admin';
  const otherApp = tenantScope ? 'super-admin' : 'tms-tenant';
  let fixture = trackedFiles.find((file) => {
    if (!/\.(?:tsx?|jsx?|mjs)$/.test(file) || /\.test\.|\.spec\./.test(file)) return false;
    const result = classifyPaths([file], manifest);
    const shared = result.scopes.some((item) => ['shared-core', 'shared-database', 'shared-edge', 'shared-ci', 'app-shell', 'unknown'].includes(item));
    return result.modules.includes(scope)
      && !result.unknown
      && !shared
      && result.apps.includes(ownedApp)
      && !result.apps.includes(otherApp);
  });
  if (!fixture && scope === 'SA03') {
    // Platform login/account files are intentionally a cross-app auth contract.
    fixture = trackedFiles.find((file) => {
      const result = classifyPaths([file], manifest);
      return result.modules.includes('SA03') && result.scopes.includes('shared-auth');
    });
    assert.ok(fixture, 'SA03 needs a tracked shared-auth representative');
    const result = classifyPaths([fixture], manifest);
    assert.deepEqual(result.modules, ['M07', 'SA03', 'SA08']);
    assert.deepEqual(result.apps, ['super-admin', 'tms-tenant']);
    isolationFixtures[scope] = { fixture, selected: result.modules };
    continue;
  }
  assert.ok(fixture, `no cross-app-isolated representative file for ${scope}`);
  const result = classifyPaths([fixture], manifest);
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


