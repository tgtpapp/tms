#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.resolve(here, '../module-ownership.json');

export function globToRegExp(pattern) {
  let source = '^';
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === '*' && pattern[i + 1] === '*') {
      source += '.*';
      i += 1;
    } else if (char === '*') {
      source += '[^/]*';
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += '\\^$+?.()|{}[]'.includes(char) ? '\\' + char : char;
    }
  }
  return new RegExp(source + '$');
}

export function classifyPaths(paths, manifest) {
  const scopes = new Set();
  const apps = new Set();
  const modules = new Set();
  const unmatched = [];
  const normalized = [...new Set(paths.map((p) => p.replaceAll('\\', '/').replace(/^\.\//, '')))].sort();

  for (const file of normalized) {
    let matched = false;
    for (const rule of manifest.rules) {
      if (!rule.paths.some((pattern) => globToRegExp(pattern).test(file))) continue;
      // AI icon-pack assets are data files, not shared runtime code. The broad
      // web/public/** Shared Core ownership must not fan icon-only PRs out to
      // every tenant and Super Admin module. Other explicit owners still apply.
      const isAiIconPackAsset = file.startsWith('web/public/assets/ai-icon-packs/');
      if (isAiIconPackAsset && rule.scope === 'shared-core'
        && rule.paths.includes('web/public/**')) { matched = true; continue; }
      matched = true;
      scopes.add(rule.scope);
      if (rule.app) apps.add(rule.app);
      for (const app of rule.apps ?? []) apps.add(app);
      if (/^M\d{2}$/.test(rule.scope) || /^SA\d{2}$/.test(rule.scope)) modules.add(rule.scope);
    }
    if (!matched) unmatched.push(file);
  }

  // An application entrypoint change expands only that application's module family.
  if (scopes.has('app-shell')) {
    if (apps.has('tms-tenant')) {
      for (let i = 1; i <= 10; i += 1) {
        const m = 'M' + String(i).padStart(2, '0');
        scopes.add(m); modules.add(m);
      }
    }
    if (apps.has('super-admin')) {
      for (let i = 1; i <= 11; i += 1) {
        const sa = 'SA' + String(i).padStart(2, '0');
        scopes.add(sa); modules.add(sa);
      }
    }
  }

  // Authentication is a cross-app contract shared only by tenant RBAC and platform accounts.
  if (scopes.has('shared-auth')) {
    for (const scope of ['M07', 'SA03', 'SA08']) scopes.add(scope), modules.add(scope);
  }

  // Shared Core là một scope độc lập. App membership chỉ quyết định build app;
  // tuyệt đối không suy diễn rằng mọi module trong app đều phụ thuộc mọi file Shared Core.
  // Consumer/module tests chỉ được thêm bằng ownership rule tường minh ở manifest.

  if (unmatched.length) {
    // Fail closed: unknown paths expand to all modules, apps and shared gates.
    scopes.add('unknown');
    for (let i = 1; i <= 10; i += 1) {
      const m = 'M' + String(i).padStart(2, '0');
      scopes.add(m); modules.add(m);
    }
    for (let i = 1; i <= 11; i += 1) {
      const sa = 'SA' + String(i).padStart(2, '0');
      scopes.add(sa); modules.add(sa);
    }
    for (const scope of ['shared-core', 'shared-database', 'shared-edge', 'shared-ci']) scopes.add(scope);
    for (const app of ['tms-tenant', 'super-admin', 'shared-database', 'shared-integration', 'shared-ci', 'unknown']) apps.add(app);
  }

  // Pure stylesheet edits are presentation-only: retain app build ownership,
  // but do not fan out into business-module unit/E2E matrices.
  const styleOnly = normalized.length > 0
    && unmatched.length === 0
    && normalized.every((file) => /\.(?:css|scss|sass|less)$/i.test(file));
  if (styleOnly) {
    for (const scope of [...scopes]) {
      if (/^(?:M|SA)\d{2}$/.test(scope) || scope === 'app-shell' || scope === 'shared-core') scopes.delete(scope);
    }
    modules.clear();
    scopes.add('style-only');
  }

  return {
    files: normalized,
    style_only: styleOnly,
    scopes: [...scopes].sort(),
    modules: [...modules].sort(),
    apps: [...apps].sort(),
    unknown: unmatched.length > 0,
    unmatched,
    safe_to_skip_unmatched: false
  };
}

function main() {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const input = fs.readFileSync(0, 'utf8').trim();
  const files = input ? input.split(/\r?\n/).filter(Boolean) : [];
  process.stdout.write(JSON.stringify(classifyPaths(files, manifest)) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
