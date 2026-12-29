import assert from 'node:assert/strict';
import test from 'node:test';
import { fingerprint } from './lib/fingerprint.mjs';
import { makeRepo } from './helpers.mjs';

const BASE = {
  'web/package.json': '{"name":"tms-web"}',
  'web/package-lock.json': '{"lockfileVersion":3,"packages":{"node_modules/@playwright/test":{"version":"1.50.0"}}}',
  'web/src/App.tsx': 'export const app = 1;\n',
  'web/index.html': '<div id="root"></div>\n',
  'supabase/config.toml': 'project_id = "tms"\n[db]\nport = 54322\n',
  'supabase/migrations/001_a.sql': 'select 1;\n',
  'supabase/functions/lenh/index.ts': 'Deno.serve(() => new Response("ok"));\n',
  'deno.json': '{}\n',
  '.github/scripts/test-env/lib/util.mjs': '// tool\n'
};

function repoWith(overrides = {}) {
  return makeRepo({ ...BASE, ...overrides });
}

test('cùng đầu vào → cùng khóa; khóa ổn định giữa hai lần tính', () => {
  const repo = repoWith();
  try {
    const first = fingerprint(repo.root);
    const second = fingerprint(repo.root);
    assert.deepEqual(first.keys, second.keys);
    assert.deepEqual(first.cacheKeys, second.cacheKeys);
  } finally {
    repo.cleanup();
  }
});

test('đổi lockfile chỉ làm mất hiệu lực khóa dependency + trình duyệt, không đụng database/build', () => {
  const before = repoWith();
  let baseline;
  try {
    baseline = fingerprint(before.root);
  } finally {
    before.cleanup();
  }
  const after = repoWith({
    'web/package-lock.json': '{"lockfileVersion":3,"packages":{"node_modules/@playwright/test":{"version":"1.51.0"}}}'
  });
  try {
    const changed = fingerprint(after.root);
    assert.notEqual(changed.keys.deps, baseline.keys.deps, 'khóa dependency phải đổi');
    assert.notEqual(changed.keys.browsers, baseline.keys.browsers, 'khóa trình duyệt phải đổi khi phiên bản Playwright đổi');
    assert.equal(changed.keys.database, baseline.keys.database, 'khóa database không phụ thuộc lockfile npm');
    // Build phải đổi theo lockfile: dependency mới có thể làm đổi bundle đã dựng.
    assert.notEqual(changed.keys.build, baseline.keys.build, 'khóa build phải đổi khi dependency đổi');
    assert.equal(changed.keys.edge, baseline.keys.edge, 'khóa Edge Function không phụ thuộc lockfile npm của web');
  } finally {
    after.cleanup();
  }
});

test('thêm migration chỉ làm mất hiệu lực khóa database', () => {
  const before = repoWith();
  let baseline;
  try {
    baseline = fingerprint(before.root);
  } finally {
    before.cleanup();
  }
  const after = repoWith({ 'supabase/migrations/002_b.sql': 'select 2;\n' });
  try {
    const changed = fingerprint(after.root);
    assert.notEqual(changed.keys.database, baseline.keys.database);
    assert.equal(changed.keys.deps, baseline.keys.deps);
    assert.equal(changed.keys.build, baseline.keys.build);
    assert.equal(changed.keys.edge, baseline.keys.edge, 'migration SQL không làm đổi khóa Edge Function');
  } finally {
    after.cleanup();
  }
});

test('đổi mã nguồn web chỉ làm mất hiệu lực khóa build', () => {
  const before = repoWith();
  let baseline;
  try {
    baseline = fingerprint(before.root);
  } finally {
    before.cleanup();
  }
  const after = repoWith({ 'web/src/App.tsx': 'export const app = 2;\n' });
  try {
    const changed = fingerprint(after.root);
    assert.notEqual(changed.keys.build, baseline.keys.build);
    assert.equal(changed.keys.deps, baseline.keys.deps);
    assert.equal(changed.keys.database, baseline.keys.database);
  } finally {
    after.cleanup();
  }
});

test('node_modules, dist và .tms-test-env không tham gia khóa build', () => {
  const repo = repoWith();
  try {
    const before = fingerprint(repo.root);
    repo.write('web/node_modules/vite/index.js', 'noise');
    repo.write('web/dist/index.html', 'noise');
    repo.write('.tms-test-env/envs/local/state.json', '{"noise":true}');
    const after = fingerprint(repo.root);
    assert.equal(after.keys.build, before.keys.build);
    assert.equal(after.keys.deps, before.keys.deps);
  } finally {
    repo.cleanup();
  }
});

test('khóa cache dùng đúng tiền tố đang có để không làm mất cache Playwright hiện tại', () => {
  const repo = repoWith();
  try {
    const result = fingerprint(repo.root);
    assert.match(result.cacheKeys.playwright, /^playwright-(Linux|macOS|Windows)-[0-9a-f]{12}$/);
    assert.match(result.cacheKeys.nodeModules, /^tms-node-modules-[a-z0-9]+-[a-z0-9]+-[0-9a-f]{12}$/);
    assert.equal(result.version, 'v1');
  } finally {
    repo.cleanup();
  }
});

test('thiếu tệp bắt buộc vẫn tạo khóa xác định (không rỗng, không trùng với trạng thái đủ)', () => {
  const repo = makeRepo({ 'web/package.json': '{"name":"tms-web"}' });
  try {
    const result = fingerprint(repo.root);
    assert.equal(result.inputs.deps.files, 2, 'vẫn băm cả tệp thiếu để khóa khác trạng thái đủ');
    assert.match(result.keys.deps, /^[0-9a-f]{12}$/);
  } finally {
    repo.cleanup();
  }
});
