import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Chạy thật MỌI lệnh chỉ đọc của công cụ. Bài học từ đợt nghiệm thu: `cli.mjs plan`
// từng gọi một hàm đã bị xoá (`depsValid`) nên chỉ đỏ khi CI chạy tới — bộ kiểm thử
// đơn vị không chạm tới đường chạy đó. Nay mỗi lệnh đều được chạy ít nhất một lần.
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const cli = path.join(repoRoot, '.github/scripts/test-env/cli.mjs');

function run(args) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-cmd-'));
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, TMS_TEST_ENV_ROOT: root, TMS_TEST_ENV_ID: 'local' },
    timeout: 120_000
  });
  return { ...result, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

const readOnlyCommands = [
  ['plan'],
  ['plan', '--tier', 'unit'],
  ['plan', '--tier', 'db'],
  ['plan', '--tier', 'edge'],
  ['plan', '--tier', 'e2e'],
  ['plan', '--tier', 'db', '--env-id', 'pr-1'],
  ['fingerprint'],
  ['config'],
  ['doctor'],
  ['status'],
  ['status', '--json'],
  ['env-id'],
  ['stop']
];

for (const args of readOnlyCommands) {
  test(`lệnh \`${args.join(' ')}\` chạy được và không lỗi tham chiếu`, () => {
    const result = run(args);
    assert.equal(result.status, 0, `exit ${result.status}: ${result.output.slice(-800)}`);
    assert.doesNotMatch(result.output, /is not defined|undefined is not|cannot read/i);
    assert.doesNotMatch(result.output, /::error::/);
  });
}

test('verify-deps kết luận bằng mã thoát 0/1, không bao giờ nổ', () => {
  const result = run(['verify-deps']);
  assert.ok([0, 1].includes(result.status), `exit lạ ${result.status}: ${result.output.slice(-500)}`);
  assert.doesNotMatch(result.output, /is not defined|cannot read/i);
  // Không có node_modules thì phải nói rõ lý do để người đọc log biết vì sao đỏ.
  if (result.status === 1) assert.match(result.output, /node_modules/);
});

test('plan --json trả về đúng cấu trúc cho CI đọc', () => {
  const result = run(['plan', '--json']);
  assert.equal(result.status, 0, result.output.slice(-800));
  const plan = JSON.parse(result.stdout);
  assert.ok(Array.isArray(plan.steps), 'plan phải có danh sách bước');
  assert.ok(plan.steps.length > 0, 'plan rỗng nghĩa là không có gì để chạy');
  // CI đọc `steps` dưới dạng danh sách mô tả (chuỗi) — giữ đúng kiểu đó.
  for (const step of plan.steps) assert.equal(typeof step, 'string');
});
