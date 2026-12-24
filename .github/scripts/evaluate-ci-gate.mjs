#!/usr/bin/env node
const expected = {
  'scope-contract': true,
  security: process.env.EXPECT_SECURITY === 'true',
  'test-full': process.env.EXPECT_FULL === 'true',
  'module-unit': process.env.EXPECT_MODULE_UNIT === 'true',
  'app-build': process.env.EXPECT_APP_BUILD === 'true',
  'shared-core': process.env.EXPECT_SHARED_CORE === 'true',
  'shared-ci': process.env.EXPECT_SHARED_CI === 'true',
  'shared-db': process.env.EXPECT_SHARED_DB === 'true',
  'shared-edge': process.env.EXPECT_SHARED_EDGE === 'true',
  e2e: process.env.EXPECT_E2E === 'true',
  supabase_e2e: process.env.EXPECT_SUPABASE_E2E === 'true',
  'extension-tests': process.env.EXPECT_EXTENSION === 'true',
};
const results = {
  'scope-contract': process.env.RESULT_SCOPE_CONTRACT,
  security: process.env.RESULT_SECURITY,
  'test-full': process.env.RESULT_FULL,
  'module-unit': process.env.RESULT_MODULE_UNIT,
  'app-build': process.env.RESULT_APP_BUILD,
  'shared-core': process.env.RESULT_SHARED_CORE,
  'shared-ci': process.env.RESULT_SHARED_CI,
  'shared-db': process.env.RESULT_SHARED_DB,
  'shared-edge': process.env.RESULT_SHARED_EDGE,
  e2e: process.env.RESULT_E2E,
  supabase_e2e: process.env.RESULT_SUPABASE_E2E,
  'extension-tests': process.env.RESULT_EXTENSION,
};
let failed = false;
for (const [job, mustRun] of Object.entries(expected)) {
  const result = results[job] || 'missing';
  const valid = mustRun ? result === 'success' : ['success', 'skipped'].includes(result);
  process.stdout.write((valid ? 'PASS ' : 'FAIL ') + job + ': expected=' + (mustRun ? 'success' : 'success|skipped') + ', actual=' + result + '\n');
  if (!valid) failed = true;
}
if (failed) process.exitCode = 1;
else process.stdout.write('CI gate: all selected jobs passed; every skipped job is excluded by classifier output.\n');
