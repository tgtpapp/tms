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
  // Expansion must follow the apps declared by the rules that actually matched,
  // not every app seen for unrelated scopes (CLAUDE.md 7A: TMS tenant and
  // Super Admin stay isolated even for shared-core / app-shell changes).
  const appShellApps = new Set();
  const sharedCoreApps = new Set();
  const normalized = [...new Set(paths.map((p) => p.replaceAll('\\', '/').replace(/^\.\//, '')))].sort();

  for (const file of normalized) {
    let matched = false;
    for (const rule of manifest.rules) {
      if (!rule.paths.some((pattern) => globToRegExp(pattern).test(file))) continue;
      matched = true;
      scopes.add(rule.scope);
      if (rule.app) apps.add(rule.app);
      for (const app of rule.apps ?? []) apps.add(app);
      if (rule.scope === 'app-shell' || rule.scope === 'shared-core') {
        const target = rule.scope === 'app-shell' ? appShellApps : sharedCoreApps;
        if (rule.app) target.add(rule.app);
        for (const app of rule.apps ?? []) target.add(app);
        // A rule without an app restriction is treated as affecting both apps.
        if (!rule.app && !(rule.apps ?? []).length) { target.add('tms-tenant'); target.add('super-admin'); }
      }
      if (/^M\d{2}$/.test(rule.scope) || /^SA\d{2}$/.test(rule.scope)) modules.add(rule.scope);
    }
    if (!matched) unmatched.push(file);
  }

  // An application entrypoint change expands only that application's module family.
  if (scopes.has('app-shell')) {
    if (appShellApps.has('tms-tenant')) {
      for (let i = 1; i <= 10; i += 1) {
        const m = 'M' + String(i).padStart(2, '0');
        scopes.add(m); modules.add(m);
      }
    }
    if (appShellApps.has('super-admin')) {
      for (let i = 1; i <= 10; i += 1) {
        const sa = 'SA' + String(i).padStart(2, '0');
        scopes.add(sa); modules.add(sa);
      }
    }
  }

  // Authentication is a cross-app contract shared only by tenant RBAC and platform accounts.
  if (scopes.has('shared-auth')) {
    for (const scope of ['M07', 'SA03', 'SA08']) scopes.add(scope), modules.add(scope);
  }

  // Shared contracts can affect every dependent module of the apps their
  // matched rules declare, so expand only that app's matrix. A tenant-only
  // shared file must not select Super Admin modules (and vice versa).
  if (scopes.has('shared-core')) {
    if (sharedCoreApps.has('tms-tenant')) {
      for (let i = 1; i <= 10; i += 1) {
        const m = 'M' + String(i).padStart(2, '0');
        scopes.add(m); modules.add(m);
      }
    }
    if (sharedCoreApps.has('super-admin')) {
      for (let i = 1; i <= 10; i += 1) {
        const sa = 'SA' + String(i).padStart(2, '0');
        scopes.add(sa); modules.add(sa);
      }
    }
  }

  if (unmatched.length) {
    // Fail closed: unknown paths expand to all modules, apps and shared gates.
    scopes.add('unknown');
    for (let i = 1; i <= 10; i += 1) {
      const m = 'M' + String(i).padStart(2, '0');
      const sa = 'SA' + String(i).padStart(2, '0');
      scopes.add(m); scopes.add(sa); modules.add(m); modules.add(sa);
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
