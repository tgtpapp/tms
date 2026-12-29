#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { globToRegExp } from './classify-module-scope.mjs';

const modules = JSON.parse(process.argv[2] ?? '[]');
if (!Array.isArray(modules) || modules.some((m) => !/^(M(0[1-9]|10)|SA(0[1-9]|1[01]))$/.test(m))) throw new Error('Expected JSON array of module IDs');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, '.github/module-ownership.json'), 'utf8'));
const selectedScopes = new Set(modules);
if (['M07', 'SA03', 'SA08'].every((scope) => selectedScopes.has(scope))) selectedScopes.add('shared-auth');
const tenantAll = Array.from({ length: 10 }, (_, i) => 'M' + String(i + 1).padStart(2, '0')).every((scope) => selectedScopes.has(scope));
const adminAll = Array.from({ length: 11 }, (_, i) => 'SA' + String(i + 1).padStart(2, '0')).every((scope) => selectedScopes.has(scope));
if (tenantAll || modules.length === 21) selectedScopes.add('shared-core');
const patterns = manifest.rules.filter((rule) => selectedScopes.has(rule.scope)).flatMap((rule) => rule.paths.map(globToRegExp));
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const specs = tracked.filter((file) => /^web\/e2e\/.*\.spec\.(?:ts|js|mjs)$/.test(file)
  && !/^web\/e2e\/admin\//.test(file)
  // Vexere extension has its own dedicated test/build workflow; never pull it into TMS shared E2E.
  && !/^(?:web\/)?e2e\/vexere-.*\.spec\.(?:ts|js|mjs)$/.test(file)
  && patterns.some((pattern) => pattern.test(file))).sort();
const relativeSpecs = specs.map((file) => file.startsWith('web/') ? file.slice(4) : file);
process.stdout.write(relativeSpecs.join('\n') + (relativeSpecs.length ? '\n' : ''));
