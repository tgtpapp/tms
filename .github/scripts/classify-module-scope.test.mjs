import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyPaths, globToRegExp } from './classify-module-scope.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.resolve(here, '../module-ownership.json'), 'utf8'));
const ALL_MODULES = [
  ...Array.from({ length: 10 }, (_, i) => 'M' + String(i + 1).padStart(2, '0')),
  ...Array.from({ length: 10 }, (_, i) => 'SA' + String(i + 1).padStart(2, '0')),
];
const get = (files) => classifyPaths(files, manifest);
const exact = (actual, expected, label) => assert.deepEqual(actual, expected, label);

for (const scope of ALL_MODULES) {
  assert.ok(manifest.rules.some((rule) => rule.scope === scope && rule.paths.length > 0), scope + ' must have explicit ownership paths');
}

const m01 = get(['web/src/screens/Staff.tsx']);
exact(m01.modules, ['M01'], 'M01-only change must not select other modules');
exact(m01.apps, ['tms-tenant'], 'M01 belongs only to tenant app');
exact(m01.changed_apps, ['tms-tenant'], 'M01 deploy ownership stays tenant-only');
assert.equal(m01.unknown, false);
assert.equal(m01.run_shared_database, false);
assert.equal(m01.run_e2e, false);
exact(m01.module_matrix.include.map((item) => item.scope), ['M01'], 'M01 source change gets only M01 compile check');
exact(m01.module_matrix.include[0].sources, ['web/src/screens/Staff.tsx'], 'M01 typecheck is limited to changed source and imports');

const m03 = get(['web/tests/unit/tripAssignment.test.ts']);
exact(m03.modules, ['M03'], 'M03 unit test must not select another module');
exact(m03.module_matrix.include.map((item) => item.scope), ['M03'], 'only M03 unit-test matrix entry is allowed');
assert.equal(m03.module_matrix.include[0].has_tests, true);

const m04 = get(['web/tests/unit/businessDraft.test.ts']);
exact(m04.modules, ['M04'], 'M04 test must stay isolated from M01-M03 and M05-M10');

const m08 = get(['web/src/components/BannerDesigner.tsx']);
exact(m08.modules, ['M08'], 'M08 banner change must not pull AI Center M09');

const sa05 = get(['web/src/screens/SuperAdminSelfHealing.tsx']);
exact(sa05.modules, ['SA05'], 'SA05 self-healing must not pull tenant M09');
exact(sa05.apps, ['super-admin'], 'SA05 belongs only to Super Admin');
exact(sa05.changed_apps, ['super-admin'], 'SA05 deploy ownership stays Super Admin-only');
assert.equal(sa05.run_shared_database, false);

const tenantAdminOverlap = get(['web/src/screens/SuperAdminTenants.tsx']);
exact(tenantAdminOverlap.modules, ['SA01', 'SA02'], 'shared tenant/subscription screen selects only SA01 and SA02');

const packageChange = get(['web/package-lock.json']);
exact(packageChange.changed_apps, ['super-admin', 'tms-tenant'], 'shared package changes affect both app artifacts');
assert.equal(packageChange.shared_core_full_typecheck, true);
assert.equal(packageChange.run_shared_ci, false);
exact(packageChange.shared_ci_tests, [], 'package/build config change must not run CI deployment inventory tests');

const sharedCore = get(['web/src/App.tsx']);
exact(sharedCore.modules, [], 'Shared Core must not be mislabeled as a business module');
exact(sharedCore.apps, ['super-admin', 'tms-tenant'], 'cross-app core explicitly selects both apps');
exact(sharedCore.shared_core_sources, ['web/src/App.tsx'], 'Shared Core typecheck follows only changed source entry');
assert.equal(sharedCore.shared_core_full_typecheck, false);
assert.equal(sharedCore.run_shared_core, true);

const db = get(['supabase/migrations/20261224090000_example.sql']);
exact(db.modules, [], 'database migration is not assigned to a UI module');
assert.equal(db.run_shared_database, true);
exact(db.apps, [], 'Shared Database must not trigger either app build');
exact(db.changed_apps, [], 'database-only change must not deploy either frontend');
exact(db.db_tests, ['ALL'], 'migration change must run the full database suite');

const dbTest = get(['supabase/tests/database/19_gui_hang.test.sql']);
exact(dbTest.modules, ['M04'], 'M04 database test retains M04 ownership');
assert.equal(dbTest.run_shared_database, true);
exact(dbTest.db_tests, ['supabase/tests/database/19_gui_hang.test.sql'], 'only changed pgTAP file is selected');
exact(dbTest.apps, [], 'pgTAP-only change must not build either frontend');
exact(dbTest.module_matrix.include, [], 'pgTAP-only change must not run frontend unit tests');

const edge = get(['supabase/functions/ai-chat/index.ts']);
exact(edge.modules, ['M09'], 'AI Edge Function belongs to M09 only');
exact(edge.edge_matrix.include.map((item) => item.name), ['ai-chat'], 'only changed Edge Function is typechecked');
exact(edge.apps, [], 'Edge Function-only change must not build a frontend');
exact(edge.changed_apps, [], 'Edge Function-only change must not deploy a frontend');
exact(edge.module_matrix.include, [], 'Edge Function-only change must not run frontend unit tests');

const m10 = get(['web/src/lib/tabCommand.ts']);
exact(m10.modules, ['M10'], 'browser bridge change must not select Shared Core or other modules');
exact(m10.module_matrix.include.map((item) => item.scope), ['M10'], 'M10 receives its own unit-test matrix');

const sharedEdge = get(['supabase/functions/_shared/http.ts']);
assert.equal(sharedEdge.run_edge_checks, true);
exact(sharedEdge.apps, [], 'Shared Edge Core must not masquerade as an app build');
assert.ok(sharedEdge.edge_matrix.include.length >= 20, 'shared Edge dependency must select every consumer function');

const ci = get(['.github/workflows/ci.yml']);
exact(ci.modules, [], 'CI workflow change must not select business modules');
exact(ci.apps, [], 'CI workflow change must not trigger application builds');
assert.equal(ci.run_shared_ci, true);
exact(ci.shared_ci_tests, ['web/tests/unit/edgeFunctionDeploy.test.ts'], 'CI workflow changes run the deployment inventory contract test');
assert.equal(ci.shared_ci_test_count, 1);

const deployInventory = get(['web/tests/unit/edgeFunctionDeploy.test.ts']);
exact(deployInventory.modules, [], 'Edge deploy inventory test is Shared CI, not M10');
exact(deployInventory.shared_ci_tests, ['web/tests/unit/edgeFunctionDeploy.test.ts'], 'changed deployment inventory test runs in Shared CI');

const playwrightConfig = get(['web/playwright.config.ts']);
assert.equal(playwrightConfig.run_e2e, true);
assert.equal(playwrightConfig.run_playwright_e2e, true);
assert.equal(playwrightConfig.run_shared_ci, false);
exact(playwrightConfig.apps, [], 'Playwright config alone must not trigger app matrix builds');

const supabaseDbTest = get(['supabase/tests/database/13_doi_huy_hoan.test.sql']);
assert.ok(supabaseDbTest.modules.includes('M04'));
assert.ok(supabaseDbTest.scopes.includes('shared-database'));
exact(supabaseDbTest.db_tests, ['supabase/tests/database/13_doi_huy_hoan.test.sql'], 'only changed pgTAP test is selected');
exact(supabaseDbTest.apps, [], 'database test must not build an app');
exact(supabaseDbTest.module_matrix.include, [], 'database test must not run frontend unit tests');

const supabaseUnitTest = get(['supabase/tests/unit/doc_reader.test.ts']);
assert.ok(supabaseUnitTest.modules.includes('M06'));
assert.ok(supabaseUnitTest.modules.includes('M09'));
assert.ok(supabaseUnitTest.scopes.includes('shared-edge'));
exact(supabaseUnitTest.deno_tests, ['supabase/tests/unit/doc_reader.test.ts'], 'only changed Deno unit test is selected');
assert.equal(supabaseUnitTest.run_shared_database, false);

const supabaseE2E = get(['supabase/tests/e2e/admin_users.e2e.ts']);
assert.ok(supabaseE2E.scopes.includes('shared-e2e'));
assert.ok(supabaseE2E.modules.includes('SA03'));
assert.ok(supabaseE2E.modules.includes('SA08'));
assert.equal(supabaseE2E.run_e2e, true);
assert.equal(supabaseE2E.run_playwright_e2e, false);
exact(supabaseE2E.e2e_specs, [], 'Supabase E2E-only change must not run Playwright');
exact(supabaseE2E.supabase_e2e_tests, ['supabase/tests/e2e/admin_users.e2e.ts'], 'only changed Supabase E2E script is selected');
assert.equal(supabaseE2E.app_count, 0);

const webE2E = get(['web/e2e/dang-nhap-phan-quyen.spec.ts']);
assert.equal(webE2E.run_playwright_e2e, true);
exact(webE2E.e2e_specs, ['web/e2e/dang-nhap-phan-quyen.spec.ts'], 'only the changed Playwright spec is selected');
exact(webE2E.supabase_e2e_tests, [], 'Playwright-only change must not run Supabase Deno E2E');

const docs = get(['docs/MODULE-OWNERSHIP-MAP.md']);
exact(docs.modules, [], 'documentation-only change must not trigger module tests');
exact(docs.apps, [], 'documentation-only change must not trigger app builds');
assert.equal(docs.unknown, false);
exact(docs.changed_apps, [], 'docs-only change must not trigger deployment');

const unknown = get(['web/src/components/NewUnmappedFeature.tsx']);
assert.equal(unknown.unknown, true);
exact(unknown.modules, ALL_MODULES, 'unknown path must fail safe to all modules');
exact(unknown.apps, ['super-admin', 'tms-tenant'], 'unknown path must fail safe to both apps for tests');
exact(unknown.changed_apps, [], 'unknown path must not infer production app deployment ownership');
assert.equal(unknown.run_shared_core, true);
assert.equal(unknown.run_shared_database, true);
assert.equal(unknown.run_shared_ci, true);
assert.equal(unknown.run_e2e, true);
assert.equal(unknown.run_extension_tests, true);
assert.equal(unknown.shared_core_full_typecheck, true);
assert.ok(unknown.module_matrix.include.length >= 6, 'unknown scope must run all registered module unit suites');
exact(unknown.shared_ci_tests, ['web/tests/unit/edgeFunctionDeploy.test.ts']);
assert.equal(unknown.safe_to_skip_unmatched, false);

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const ownedRoots = /^(web\/src\/|web\/public\/|web\/index\.html$|web\/admin\.html$|web\/tests\/|web\/e2e\/|supabase\/functions\/|supabase\/tests\/(database|concurrency|unit|e2e)\/|extension\/vexere-tab-reader\/)/;
const unowned = tracked.filter((file) => ownedRoots.test(file) && file !== 'supabase/functions/.gitkeep'
  && !manifest.rules.some((rule) => rule.paths.some((pattern) => globToRegExp(pattern).test(file))));
exact(unowned, [], 'all tracked app/module/test/edge/extension files must have explicit ownership');
const missingTests = manifest.rules.flatMap((rule) => (rule.tests ?? []).filter((testPath) => !tracked.includes(testPath)).map((testPath) => rule.scope + ':' + testPath));
exact(missingTests, [], 'every declared scoped test must exist in the repository');

console.log('module isolation matrix: 20 scopes, tracked path coverage, 22 scenarios passed');
