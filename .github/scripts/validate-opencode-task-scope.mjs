#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { globToRegExp } from './classify-module-scope.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.resolve(here, '../module-ownership.json');
const VALID_SCOPES = new Set([
  ...Array.from({ length: 10 }, (_, i) => 'M' + String(i + 1).padStart(2, '0')),
  'SA05',
  'SYSTEM'
]);

export function validateTaskScope(scope, files, manifest) {
  if (!VALID_SCOPES.has(scope)) {
    return { ok: false, reason: 'unsupported_scope', rejected: [...files] };
  }

  const rules = manifest.rules.filter((rule) =>
    scope === 'SYSTEM' ? rule.scope.startsWith('shared-') : rule.scope === scope
  );
  if (rules.length === 0) {
    return { ok: false, reason: 'missing_ownership_rule', rejected: [...files] };
  }

  const patterns = rules.flatMap((rule) => rule.paths ?? []);
  const normalized = [...new Set(files.map((file) =>
    file.replaceAll('\\', '/').replace(/^\.\//, '')
  ))];
  const rejected = normalized.filter((file) =>
    !patterns.some((pattern) => globToRegExp(pattern).test(file))
  );

  return {
    ok: normalized.length > 0 && rejected.length === 0,
    reason: normalized.length === 0 ? 'empty_patch' : rejected.length ? 'ownership_violation' : null,
    rejected,
    checked: normalized
  };
}

function main() {
  const [, , scope, listPath] = process.argv;
  if (!scope || !listPath) {
    process.stderr.write('Usage: node validate-opencode-task-scope.mjs <scope> <changed-files.txt>\n');
    process.exitCode = 2;
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const files = fs.readFileSync(listPath, 'utf8').split(/\r?\n/).filter(Boolean);
  const result = validateTaskScope(scope, files, manifest);
  if (!result.ok) {
    process.stderr.write('OpenCode scope validation failed (' + result.reason + '): ' + result.rejected.join(', ') + '\n');
    process.exitCode = 1;
    return;
  }
  process.stdout.write('OpenCode scope validated: ' + scope + ' (' + result.checked.length + ' file(s))\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
