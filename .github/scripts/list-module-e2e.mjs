#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { globToRegExp } from './classify-module-scope.mjs';

const raw = process.argv[2] ?? '[]';
const modules = JSON.parse(raw);
if (!Array.isArray(modules) || modules.some((m) => !/^(M(0[1-9]|10)|SA(0[1-9]|10))$/.test(m))) {
  throw new Error('Expected JSON array of module IDs');
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, '.github/module-ownership.json'), 'utf8'));
const rules = manifest.rules.filter((rule) => modules.includes(rule.scope));
const patterns = rules.flatMap((rule) => rule.paths.map(globToRegExp));
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\\0').filter(Boolean);
const specs = tracked.filter((file) => /^web\/e2e\/.*\.spec\.(?:ts|js|mjs)$/.test(file) && patterns.some((pattern) => pattern.test(file))).sort();
process.stdout.write(specs.join('\\n') + (specs.length ? '\\n' : ''));
