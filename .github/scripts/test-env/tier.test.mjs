import assert from 'node:assert/strict';
import test from 'node:test';
import {
  describePlan, isValidTier, planTier, TIERS, tierNeedsBrowser, tierNeedsDatabase, tierNeedsDeno
} from './lib/tier.mjs';
import { REPO_ROOT } from './helpers.mjs';

test('chỉ nhận tầng đã khai báo', () => {
  for (const tier of Object.keys(TIERS)) assert.equal(isValidTier(tier), true);
  assert.equal(isValidTier('e2e-admin'), false);
  assert.equal(isValidTier(''), false);
});

test('tầng unit không chọn module → chạy toàn bộ unit test', () => {
  const steps = planTier({ tier: 'unit', repoRoot: REPO_ROOT });
  assert.equal(steps.length, 1);
  assert.deepEqual(steps[0].args, ['run', 'test:unit']);
  assert.equal(steps[0].cwd, `${REPO_ROOT}/web`);
});

test('tầng unit có module → chỉ chạy runner module tương ứng (không chạy cả bộ)', () => {
  const steps = planTier({ tier: 'unit', repoRoot: REPO_ROOT, modules: ['M03', 'SA05'] });
  assert.equal(steps.length, 2);
  assert.match(steps[0].args.join(' '), /run-module-unit-tests\.mjs M03/);
  assert.match(steps[1].args.join(' '), /run-module-unit-tests\.mjs SA05/);
});

test('tầng db bắt buộc có workdir (không chạy nhầm database mặc định)', () => {
  assert.throws(() => planTier({ tier: 'db', repoRoot: REPO_ROOT }), /cần môi trường Supabase đã start/);
  const steps = planTier({ tier: 'db', repoRoot: REPO_ROOT, workdir: '/tmp/env', dbUrl: 'postgresql://postgres:postgres@127.0.0.1:26151/postgres' });
  assert.equal(steps[0].command, 'supabase');
  assert.deepEqual(steps[0].args, ['test', 'db']);
  assert.equal(steps[0].cwd, '/tmp/env');
  assert.match(steps[1].command, /bash/);
  assert.ok(steps[1].env.DB_URL.includes('26151'), 'race test phải dùng đúng cổng của môi trường');
});

test('tầng e2e truyền cổng preview và database riêng cho Playwright', () => {
  const steps = planTier({
    tier: 'e2e',
    repoRoot: REPO_ROOT,
    workdir: '/tmp/env',
    specs: ['e2e/dang-nhap-phan-quyen.spec.ts'],
    dbUrl: 'postgresql://postgres:postgres@127.0.0.1:26151/postgres',
    previewPort: 26157
  });
  const playwright = steps.find((step) => step.command === 'npx');
  assert.deepEqual(playwright.args, ['playwright', 'test', 'e2e/dang-nhap-phan-quyen.spec.ts']);
  assert.equal(playwright.env.TMS_TEST_DB, 'postgresql://postgres:postgres@127.0.0.1:26151/postgres');
  assert.equal(playwright.env.TMS_E2E_PORT, '26157');
});

test('tầng edge kiểm tra kiểu và chạy Deno test', () => {
  const steps = planTier({ tier: 'edge', repoRoot: REPO_ROOT });
  assert.ok(steps.some((step) => step.command === 'deno' && step.args[0] === 'test'));
  assert.ok(steps.some((step) => step.args.join(' ').includes('deno check')));
});

test('tầng all chạy đủ bốn nhóm theo thứ tự an toàn', () => {
  const steps = planTier({
    tier: 'all',
    repoRoot: REPO_ROOT,
    workdir: '/tmp/env',
    dbUrl: 'postgresql://postgres:postgres@127.0.0.1:26151/postgres',
    specs: [],
    previewPort: 26157
  });
  const names = steps.map((step) => step.name);
  assert.ok(names.some((name) => name.startsWith('unit')));
  assert.ok(names.includes('pgTAP'));
  assert.ok(names.includes('playwright'));
  assert.ok(names.some((name) => name.startsWith('deno')));
});

test('describePlan in lệnh thật để log truy vết được', () => {
  const plan = describePlan(planTier({ tier: 'unit', repoRoot: REPO_ROOT, modules: ['M01'] }));
  assert.match(plan[0], /^unit M01: /);
  assert.match(plan[0], /run-module-unit-tests\.mjs M01/);
});

test('tầng nào cần database / trình duyệt / Deno được khai báo rõ', () => {
  assert.equal(tierNeedsDatabase('db'), true);
  assert.equal(tierNeedsDatabase('unit'), false);
  assert.equal(tierNeedsBrowser('e2e'), true);
  assert.equal(tierNeedsBrowser('db'), false);
  assert.equal(tierNeedsDeno('edge'), true);
  assert.equal(tierNeedsDeno('e2e'), false);
});
