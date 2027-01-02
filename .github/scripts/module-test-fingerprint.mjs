#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { globToRegExp } from './classify-module-scope.mjs';

const moduleId = process.argv[2];
if (!/^(M(0[1-9]|10)|SA(0[1-9]|1[01]))$/.test(moduleId ?? '')) {
  console.error('Usage: node module-test-fingerprint.mjs M01|...|M10|SA01|...|SA11');
  process.exit(2);
}
const root = process.cwd();
const manifestPath = path.join(root, '.github/module-ownership.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const rules = manifest.rules.filter((rule) => rule.scope === moduleId);
if (!rules.length) throw new Error(`Missing ownership rule for ${moduleId}`);
const patterns = rules.flatMap((rule) => rule.paths.map(globToRegExp));
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const owned = tracked.filter((file) => patterns.some((pattern) => pattern.test(file))).sort();
const hash = crypto.createHash('sha256');
hash.update(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch }));
const inputs = [
  '.github/module-ownership.json',
  '.github/scripts/classify-module-scope.mjs',
  '.github/scripts/run-module-unit-tests.mjs',
  '.github/scripts/select-module-sql-tests.mjs',
  '.github/scripts/module-test-fingerprint.mjs',
  '.github/workflows/ci.yml',
  '.github/actions/tms-node-setup/action.yml',
  'web/package.json',
  'web/package-lock.json',
  'deno.json',
  'deno.lock',
  ...owned
];
for (const file of [...new Set(inputs)].sort()) {
  hash.update(file);
  hash.update('\0');
  const fullPath = path.join(root, file);
  hash.update(fs.existsSync(fullPath) ? fs.readFileSync(fullPath) : '<deleted>');
  hash.update('\0');
}
console.log(`hash=${hash.digest('hex')}`);
