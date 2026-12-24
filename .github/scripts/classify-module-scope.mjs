#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.resolve(here, '../module-ownership.json');
const ALL_MODULES = [
  ...Array.from({ length: 10 }, (_, i) => 'M' + String(i + 1).padStart(2, '0')),
  ...Array.from({ length: 10 }, (_, i) => 'SA' + String(i + 1).padStart(2, '0')),
];
const ALL_APPS = ['super-admin', 'tms-tenant'];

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
  const tests = new Set();
  const unmatched = [];
  const normalized = [...new Set(paths.map((p) => p.replaceAll('\\', '/').replace(/^\.\//, '')))].sort();

  for (const file of normalized) {
    let matched = false;
    for (const rule of manifest.rules) {
      if (!rule.paths.some((pattern) => globToRegExp(pattern).test(file))) continue;
      matched = true;
      scopes.add(rule.scope);
      const isAppSource = file.startsWith('web/src/') || file.startsWith('web/public/') || ['web/index.html', 'web/admin.html'].includes(file);
      if (isAppSource && ALL_APPS.includes(rule.app)) apps.add(rule.app);
      if (isAppSource) for (const app of rule.apps ?? []) apps.add(app);
      if (/^M\d{2}$/.test(rule.scope) || /^SA\d{2}$/.test(rule.scope)) modules.add(rule.scope);
      for (const testPath of rule.tests ?? []) tests.add(testPath);
    }
    if (!matched) unmatched.push(file);
  }

  const knownApps = [...apps].sort();
  const unknown = unmatched.length > 0;
  if (unknown) {
    scopes.add('unknown');
    for (const module of ALL_MODULES) modules.add(module);
    for (const app of ALL_APPS) apps.add(app);
  }

  const databaseFiles = normalized.filter((file) =>
    file.startsWith('supabase/migrations/') ||
    file === 'supabase/config.toml' ||
    file === 'supabase/seed.sql' ||
    file.startsWith('supabase/tests/database/') ||
    file.startsWith('supabase/tests/concurrency/'));
  const migrationChanged = normalized.some((file) => file.startsWith('supabase/migrations/') || file === 'supabase/config.toml' || file === 'supabase/seed.sql');
  const edgeFiles = normalized.filter((file) => file.startsWith('supabase/functions/'));
  const denoTests = unknown
    ? ['ALL']
    : normalized.filter((file) => file.startsWith('supabase/tests/unit/') && file.endsWith('.ts'));
  const concurrencyTests = normalized.filter((file) => file.startsWith('supabase/tests/concurrency/') && file.endsWith('.sh'));
  const selectedConcurrencyTests = unknown || migrationChanged ? ['ALL'] : concurrencyTests;
  const sharedEdgeChanged = edgeFiles.some((file) => file.startsWith('supabase/functions/_shared/'));
  const edgeFunctions = new Set();
  for (const file of edgeFiles) {
    const match = file.match(/^supabase\/functions\/([^/]+)\//);
    if (match && match[1] !== '_shared') edgeFunctions.add(match[1]);
  }
  if (sharedEdgeChanged || unknown) {
    for (const rule of manifest.rules) {
      for (const pattern of rule.paths) {
        const match = pattern.match(/^supabase\/functions\/([^/*]+)\/\*\*$/);
        if (match) edgeFunctions.add(match[1]);
      }
    }
  }

  const e2eChanged = normalized.some((file) => file.startsWith('web/e2e/'));
  const runPlaywrightE2E = unknown || e2eChanged || normalized.includes('web/playwright.config.ts');
  const e2eSpecs = normalized.filter((file) => file.startsWith('web/e2e/') && file.endsWith('.spec.ts'));
  const selectedE2eSpecs = !runPlaywrightE2E ? [] : unknown || normalized.includes('web/playwright.config.ts') || (e2eChanged && e2eSpecs.length === 0) ? ['ALL'] : e2eSpecs;
  const supabaseE2eTests = unknown ? ['ALL'] : normalized.filter((file) => file.startsWith('supabase/tests/e2e/') && file.endsWith('.ts'));
  const runE2E = runPlaywrightE2E || supabaseE2eTests.length > 0;
  const packageChanged = normalized.some((file) =>
    ['web/package.json', 'web/package-lock.json', 'web/tsconfig.json', 'web/vite.config.ts'].includes(file));
  const changedApps = packageChanged ? ALL_APPS : knownApps;
  const sharedCore = scopes.has('shared-core') || packageChanged;
  const sharedCi = scopes.has('shared-ci') || scopes.has('unknown');
  const sharedDatabase = databaseFiles.length > 0 || unknown;
    const sharedCoreRules = manifest.rules.filter((rule) => rule.scope === 'shared-core');
  const sharedCoreTests = [...new Set(sharedCoreRules.flatMap((rule) => rule.tests ?? []))];
  const sharedCoreSources = normalized.filter((file) => file.startsWith('web/src/') && /\.tsx?$/.test(file)
    && sharedCoreRules.some((rule) => rule.paths.some((pattern) => globToRegExp(pattern).test(file))));
  const sharedCiRules = manifest.rules.filter((rule) => rule.scope === 'shared-ci');
  const sharedCiTests = unknown || normalized.some((file) => file.startsWith('.github/workflows/'))
    ? [...new Set(sharedCiRules.flatMap((rule) => rule.tests ?? []))]
    : normalized.filter((file) => sharedCiRules.some((rule) => (rule.tests ?? []).includes(file)));
  const selectedModules = unknown ? ALL_MODULES : [...modules].sort();
  const selectedApps = unknown || packageChanged ? ALL_APPS : [...apps].sort();

  const moduleMatrix = unknown ? ALL_MODULES.map((scope) => {
    const tests = [...new Set(manifest.rules.filter((rule) => rule.scope === scope).flatMap((rule) => rule.tests ?? []))].filter((test) => !test.startsWith('extension/'));
    return { scope, tests, sources: [], has_tests: tests.length > 0, has_sources: false };
  }).filter((entry) => entry.has_tests) : selectedModules.map((scope) => {
    const ownerRules = manifest.rules.filter((rule) => rule.scope === scope);
    const moduleSourceChanged = normalized.some((file) =>
      (file.startsWith('web/src/') || file.startsWith('web/tests/unit/') || file.startsWith('extension/vexere-tab-reader/'))
      && ownerRules.some((rule) => rule.paths.some((pattern) => globToRegExp(pattern).test(file))));
    const tests = moduleSourceChanged ? [...new Set(ownerRules.flatMap((rule) => rule.tests ?? []))].filter((test) => !test.startsWith('extension/')) : [];
    const sources = normalized.filter((file) => {
      if (!file.startsWith('web/src/') || !/\.tsx?$/.test(file)) return false;
      const primaryOwner = manifest.rules.find((rule) => /^M\d{2}$|^SA\d{2}$/.test(rule.scope)
        && rule.paths.some((pattern) => globToRegExp(pattern).test(file)))?.scope;
      const isSharedCore = sharedCoreRules.some((rule) => rule.paths.some((pattern) => globToRegExp(pattern).test(file)));
      return primaryOwner === scope && !isSharedCore;
    });
    return { scope, tests, sources, has_tests: tests.length > 0, has_sources: sources.length > 0 };
  }).filter((entry) => entry.has_tests || entry.has_sources);
  const appMatrix = selectedApps.map((app) => ({ app, build: app === 'super-admin' ? 'admin' : 'tenant' }));
  const edgeMatrix = [...edgeFunctions].sort().map((name) => ({ name }));
  const dbTests = migrationChanged || unknown
    ? ['ALL']
    : databaseFiles.filter((file) => file.startsWith('supabase/tests/database/') && file.endsWith('.sql'));

  return {
    files: normalized,
    scopes: [...scopes].sort(),
    modules: selectedModules,
    apps: selectedApps,
    changed_apps: changedApps,
    unknown,
    unmatched,
    safe_to_skip_unmatched: false,
    run_full: false,
    run_shared_core: unknown || sharedCore,
    shared_core_sources: sharedCoreSources,
    shared_core_full_typecheck: unknown || packageChanged,
    run_shared_ci: unknown || sharedCi,
    shared_ci_tests: sharedCiTests,
    shared_ci_test_count: sharedCiTests.length,
    run_shared_database: sharedDatabase,
    run_edge_checks: edgeMatrix.length > 0,
    deno_tests: denoTests,
    deno_test_count: denoTests.length,
    concurrency_tests: selectedConcurrencyTests,
    run_e2e: runE2E,
    run_playwright_e2e: runPlaywrightE2E,
    e2e_specs: selectedE2eSpecs,
    supabase_e2e_tests: supabaseE2eTests,
    supabase_e2e_test_count: supabaseE2eTests.length,
    shared_core_tests: sharedCoreTests,
    db_tests: dbTests,
    module_matrix: { include: moduleMatrix },
    module_test_count: moduleMatrix.length,
    app_matrix: { include: appMatrix },
    app_count: appMatrix.length,
    edge_count: edgeMatrix.length,
    edge_matrix: { include: edgeMatrix },
    run_extension_tests: unknown || (selectedModules.includes('M10') && normalized.some((file) => file.startsWith('extension/vexere-tab-reader/'))),
  };
}

function main() {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const input = fs.readFileSync(0, 'utf8').trim();
  const files = input ? input.split(/\r?\n/).filter(Boolean) : [];
  const result = classifyPaths(files, manifest);
  const isFullRun = process.env.CI_FULL_RUN === 'true';
  if (isFullRun) {
    result.run_full = true;
    result.modules = ALL_MODULES;
    result.apps = ALL_APPS;
    result.run_shared_core = true;
    result.run_shared_ci = true;
    result.run_shared_database = true;
    result.run_edge_checks = true;
    result.run_e2e = true;
    result.run_playwright_e2e = true;
    result.e2e_specs = ['ALL'];
    result.supabase_e2e_tests = ['ALL'];
    result.supabase_e2e_test_count = 1;
    result.shared_core_tests = [...new Set(manifest.rules.filter((rule) => rule.scope === 'shared-core').flatMap((rule) => rule.tests ?? []))];
    result.shared_core_sources = ['ALL'];
    result.shared_core_full_typecheck = true;
    result.shared_ci_tests = [...new Set(manifest.rules.filter((rule) => rule.scope === 'shared-ci').flatMap((rule) => rule.tests ?? []))];
    result.shared_ci_test_count = result.shared_ci_tests.length;
    result.db_tests = ['ALL'];
    result.module_matrix = { include: ALL_MODULES.map((scope) => ({
      scope, tests: [...new Set(manifest.rules.filter((rule) => rule.scope === scope).flatMap((rule) => rule.tests ?? []))].filter((test) => !test.startsWith('extension/')),
    })).filter((entry) => entry.tests.length > 0) };
    result.module_test_count = result.module_matrix.include.length;
    result.app_matrix = { include: ALL_APPS.map((app) => ({ app, build: app === 'super-admin' ? 'admin' : 'tenant' })) };
    result.edge_matrix = { include: [...new Set(manifest.rules.flatMap((rule) => rule.paths
      .map((pattern) => pattern.match(/^supabase\/functions\/([^/*]+)\/\*\*$/)?.[1]).filter(Boolean)))].sort().map((name) => ({ name })) };
    result.edge_count = result.edge_matrix.include.length;
    result.deno_tests = ['ALL'];
    result.deno_test_count = result.deno_tests.length;
    result.concurrency_tests = ['ALL'];
    result.app_count = result.app_matrix.include.length;
    result.run_extension_tests = true;
  }
  process.stdout.write(JSON.stringify(result) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
