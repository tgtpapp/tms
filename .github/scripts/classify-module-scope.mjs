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

  // Shared Core chỉ mở rộng các module thuộc app thực sự bị ảnh hưởng.
  // Không được để thay đổi shared-core của Super Admin kéo theo M01–M10 (hoặc ngược lại).
  if (scopes.has('shared-core')) {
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

  // Package metadata is part of icon artwork when it is the only shared-ci-owned
  // path in an otherwise icon-only change. Keep real workflow/tooling changes shared-ci.
  const iconOnlyFiles = new Set([
    'web/src/components/IconPackArtwork.tsx',
    'web/scripts/check-icons.mjs',
    'web/scripts/generate-ai-icon-pngs.mjs',
    'docs/AI_ICON_ARTWORK_ACCEPTANCE.md',
    'web/package.json',
    'web/src/components/IconPackSettings.tsx',
    'web/src/lib/iconPack.ts',
    'web/tests/unit/iconPack.test.ts'
  ]);
  const isIconOnlyFile = (file) => iconOnlyFiles.has(file) || file.startsWith('web/public/assets/ai-icon-packs/');
  if (scopes.has('icon-artwork') && normalized.every(isIconOnlyFile)) {
    // Dedicated icon artwork assets are consumed by both apps, but are not shared runtime code.
    // Keep the icon-artwork checks while avoiding unrelated shared-core/shared-ci suites.
    scopes.delete('shared-core');
    apps.delete('shared-core');
    scopes.delete('shared-ci');
    apps.delete('shared-ci');
  }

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

  return {
    files: normalized,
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
