#!/usr/bin/env node
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { globToRegExp } from './classify-module-scope.mjs';

const moduleId = process.argv[2];
const listOnly = process.argv.includes('--list');
if (!/^(M(0[1-9]|10)|SA(0[1-9]|1[01]))$/.test(moduleId ?? '')) {
  console.error('Usage: node run-module-unit-tests.mjs M01|...|M10|SA01|...|SA11 [--list]');
  process.exit(2);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, '.github/module-ownership.json'), 'utf8'));
const rules = manifest.rules.filter((rule) => rule.scope === moduleId);
if (!rules.length) throw new Error(`Missing ownership rule for ${moduleId}`);
const patterns = rules.flatMap((rule) => rule.paths.map(globToRegExp));
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const isTest = (file) =>
  /^web\/tests\/unit\/.*\.test\.(?:ts|js|mjs)$/.test(file) ||
  /^supabase\/tests\/unit\/.*\.test\.(?:ts|js|mjs)$/.test(file) ||
  /^extension\/vexere-tab-reader\/test\/.*\.mjs$/.test(file);
const selected = tracked.filter((file) => isTest(file) && patterns.some((pattern) => pattern.test(file))).sort();
if (listOnly) {
  process.stdout.write(selected.join('\n') + (selected.length ? '\n' : ''));
  process.exit(0);
}
const webTests = selected.filter((file) => file.startsWith('web/tests/unit/'));
const denoTests = selected.filter((file) => file.startsWith('supabase/tests/unit/'));
const extensionTests = selected.filter((file) => file.startsWith('extension/'));
console.log(`[${moduleId}] Selected ${selected.length} test file(s):`);
for (const file of selected) console.log(`  RUN ${file}`);
if (!selected.length) {
  const hasDatabaseContract = rules.some((rule) =>
    rule.paths.some((pattern) => /^supabase\/tests\/database\/.*\.test\.sql$/.test(pattern))
  );
  if (process.env.TMS_SHARED_DATABASE_REGRESSION === 'true' && hasDatabaseContract) {
    console.log(`[${moduleId}] NO MODULE UNIT TEST — database contract is covered by the shared database regression in this run.`);
    process.exit(0);
  }
  const hasAuthE2EContract = rules.some((rule) =>
    rule.paths.includes('supabase/tests/e2e/admin_users.e2e.ts')
  );
  if (process.env.TMS_AUTH_E2E_REGRESSION === 'true' && hasAuthE2EContract) {
    console.log(`[${moduleId}] NO MODULE UNIT TEST — admin account E2E contract is covered by the shared auth regression in this run.`);
    process.exit(0);
  }
  console.error(`::error::NOT COVERED — ${moduleId} chưa có unit test riêng và không có shared database regression bao phủ.`);
  process.exit(1);
}
function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
// Web unit tests resolve source fixtures relative to web/, matching npm run test:unit.
if (webTests.length) {
  run(process.execPath, ['--test', ...webTests.map((file) => file.slice('web/'.length))], path.join(root, 'web'));
}
if (denoTests.length) run('deno', ['test', ...(moduleId === 'SA05' ? ['--allow-read=supabase/functions/platform-self-heal/index.ts'] : []), ...denoTests]);
if (moduleId === 'SA05') run('deno', ['check', 'supabase/functions/platform-self-heal/scan-local.ts']);
if (moduleId === 'SA05') run('python3', ['.github/tests/test_self_heal_taxonomy.py']);
if (extensionTests.length) run(process.execPath, ['--experimental-default-type=module', '--test', ...extensionTests]);
console.log(`[${moduleId}] PASS — ${selected.length} module-owned test file(s)`);
