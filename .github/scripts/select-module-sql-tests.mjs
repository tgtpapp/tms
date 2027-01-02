#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { globToRegExp } from './classify-module-scope.mjs';

const moduleIds = process.argv.slice(2);
if (!moduleIds.length || moduleIds.some((id) => !/^(M(0[1-9]|10)|SA(0[1-9]|1[01]))$/.test(id))) {
  console.error('Usage: node select-module-sql-tests.mjs M01|...|M10|SA01|...|SA11 [...]');
  process.exit(2);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, '.github/module-ownership.json'), 'utf8'));
const tracked = new Set(fs.readFileSync(path.join(root, '.git/index'), { flag: 'r' }) && []);
// Use Git's index as the source of tracked paths, including deleted-file detection.
import { execFileSync } from 'node:child_process';
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const trackedFiles = new Set(files);
const selected = new Set();
for (const moduleId of [...new Set(moduleIds)]) {
  const rules = manifest.rules.filter((rule) => rule.scope === moduleId);
  if (!rules.length) throw new Error(`Missing ownership rule for ${moduleId}`);
  const patterns = rules.flatMap((rule) => rule.paths.map(globToRegExp));
  for (const file of files) {
    if (/^supabase\/tests\/database\/.*\.test\.sql$/.test(file) && patterns.some((pattern) => pattern.test(file))) {
      selected.add(file);
    }
  }
  for (const rule of rules) for (const ownedPath of rule.paths) {
    if (/^supabase\/tests\/database\/.*\.test\.sql$/.test(ownedPath) && !ownedPath.includes('*') && !trackedFiles.has(ownedPath)) {
      throw new Error(`Manifest SQL contract is missing or untracked: ${moduleId} -> ${ownedPath}`);
    }
  }
}
for (const file of [...selected].sort()) {
  if (!fs.existsSync(path.join(root, file))) throw new Error(`Selected SQL contract does not exist: ${file}`);
  process.stdout.write(file + '\n');
}
