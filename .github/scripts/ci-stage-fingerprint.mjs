#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const stage = process.argv[2];
const common = [
  '.github/module-ownership.json',
  '.github/workflows/ci.yml',
  '.github/scripts/ci-stage-fingerprint.mjs',
  'web/package.json',
  'web/package-lock.json',
  'deno.lock',
  '.github/scripts/list-module-e2e.mjs',
  '.github/scripts/run-module-unit-tests.mjs',
  '.github/scripts/select-module-sql-tests.mjs',
];
const scopes = {
  'tenant-build': ['web/src/', 'web/public/', 'web/.env', 'web/index.html', 'web/vite.config.', 'web/tsconfig', 'web/postcss.config.', 'web/tailwind.config.'],
  'admin-build': ['web/src/', 'web/public/', 'web/.env', 'web/admin.html', 'web/vite.config.', 'web/tsconfig', 'web/postcss.config.', 'web/tailwind.config.'],
  'vexere-regression': ['extension/vexere-tab-reader/', 'web/e2e/vexere-', 'web/tests/unit/vexere', 'web/src/lib/vexere', 'web/src/lib/tabImport', 'web/src/components/Vexere', 'web/playwright.vexere.config.ts', 'web/scripts/build-extension.mjs', 'web/scripts/build-extension-zip.mjs'],
  'shared-database': ['supabase/migrations/', 'supabase/tests/database/', 'supabase/tests/integration/', 'supabase/config.toml', 'supabase/seed.sql', '.github/scripts/supabase-start.sh', '.github/scripts/test-env/', '.github/scripts/ci-stage-fingerprint.mjs'],
  'admin-e2e': ['web/e2e/admin/', 'web/playwright.admin.config.ts', 'web/src/', 'web/public/', 'web/.env', 'web/admin.html', 'web/vite.config.', 'web/tsconfig', 'web/postcss.config.', 'web/tailwind.config.'],
  'shared-core': ['web/src/', 'web/tests/unit/', 'supabase/tests/unit/', 'supabase/functions/', '.github/tests/'],
  'tenant-e2e': ['web/src/', 'web/public/', 'web/.env', 'web/index.html', 'web/e2e/', 'web/playwright.config.ts', 'web/vite.config.', 'web/tsconfig', 'web/postcss.config.', 'web/tailwind.config.', 'supabase/migrations/', 'supabase/tests/database/', 'supabase/functions/', 'supabase/config.toml', '.github/scripts/test-env/', '.github/scripts/list-module-e2e.mjs'],
};
if (!Object.hasOwn(scopes, stage)) {
  console.error(`Usage: node ci-stage-fingerprint.mjs ${Object.keys(scopes).join('|')}`);
  process.exit(2);
}
const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const selected = tracked.filter(file => common.includes(file) || scopes[stage].some(prefix => file === prefix || file.startsWith(prefix)));
if (!selected.length) throw new Error(`No fingerprint inputs selected for ${stage}`);
const hash = crypto.createHash('sha256');
hash.update(JSON.stringify({ stage, node: process.version, platform: process.platform, arch: process.arch }));
for (const file of [...new Set(selected)].sort()) {
  hash.update(file); hash.update('\0');
  hash.update(fs.existsSync(path.resolve(file)) ? fs.readFileSync(path.resolve(file)) : '<deleted>');
  hash.update('\0');
}
console.log(`hash=${hash.digest('hex')}`);
console.log(`inputs=${selected.length}`);
