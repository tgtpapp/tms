// Hợp đồng giữa công cụ môi trường, workflow và tài liệu.
// Mục tiêu: không thể "làm rơi" bước bắt buộc, không thể tài liệu hoá chức năng
// chưa triển khai, và không thể quay lại tình trạng workflow không nạp được.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { REPO_ROOT } from './helpers.mjs';
import { globToRegExp } from '../classify-module-scope.mjs';

const workflowDir = path.join(REPO_ROOT, '.github/workflows');
const workflowFiles = fs.readdirSync(workflowDir).filter((file) => /\.ya?ml$/.test(file)).sort();
const ci = fs.readFileSync(path.join(workflowDir, 'ci.yml'), 'utf8');
const testEnvWorkflow = fs.readFileSync(path.join(workflowDir, 'tms-test-env.yml'), 'utf8');
const action = fs.readFileSync(path.join(REPO_ROOT, '.github/actions/tms-node-setup/action.yml'), 'utf8');
const cli = fs.readFileSync(path.join(REPO_ROOT, '.github/scripts/test-env/cli.mjs'), 'utf8');
const docs = fs.readFileSync(path.join(REPO_ROOT, 'docs/TEST_ENVIRONMENT.md'), 'utf8');
const gitignore = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.github/module-ownership.json'), 'utf8'));

function cliCommands() {
  const block = cli.match(/const COMMANDS = \{([\s\S]*?)\n\};/);
  assert.ok(block, 'không tìm thấy bảng lệnh trong cli.mjs');
  // Khóa có thể có dấu '-' nên phải cho phép cả dạng `'env-id': cmdEnvId`.
  return [...block[1].matchAll(/^\s{2}'?([a-z][a-z-]*)'?:/gm)].map((match) => match[1]);
}

test('mọi workflow đều có cấu trúc bước hợp lệ (không có hai bước bị gộp trên một dòng)', () => {
  for (const file of workflowFiles) {
    const text = fs.readFileSync(path.join(workflowDir, file), 'utf8');
    // Lỗi từng làm 2 workflow không nạp được: `cache-dependency-path: x      - name: ...`
    assert.doesNotMatch(text, /\S {2,}- (name|uses|run|if|with):/, `${file} có hai bước bị gộp trên một dòng`);
    assert.match(text, /^name:/m, `${file} thiếu name`);
    assert.match(text, /\non:/, `${file} thiếu khối on:`);
    assert.match(text, /\njobs:/, `${file} thiếu khối jobs:`);
    assert.doesNotMatch(text, /\t/, `${file} không được dùng tab trong YAML`);
  }
});

test('workflow môi trường kiểm thử chạy đủ vòng đời bootstrap → start → health → test → reset → stop', () => {
  for (const command of ['bootstrap', 'start', 'health', 'test', 'reset', 'stop', 'plan', 'fingerprint', 'doctor']) {
    assert.match(testEnvWorkflow, new RegExp(`cli\\.mjs ${command}\\b`), `workflow phải gọi cli.mjs ${command}`);
  }
  assert.match(testEnvWorkflow, /bootstrap --assert-reuse/, 'phải chứng minh tái sử dụng bằng lần chạy thứ hai');
  assert.match(testEnvWorkflow, /cli\.mjs fingerprint/, 'phải xuất dấu vân tay/khóa cache để đối chiếu');
  assert.ok(testEnvWorkflow.includes('workflow_call'), 'phải gọi lại được từ workflow khác');
  assert.match(testEnvWorkflow, /permissions:\n  contents: read/, 'quyền tối thiểu');
  assert.doesNotMatch(testEnvWorkflow, /secrets\./, 'môi trường thử nghiệm không được dùng secret (đặc biệt là Production)');
});

test('workflow kiểm tra cách ly hai môi trường song song và phục hồi cache', () => {
  assert.match(testEnvWorkflow, /isolation_probe/);
  assert.match(testEnvWorkflow, /matrix:[\s\S]{0,120}fromJSON/, 'phải chạy ma trận môi trường');
  assert.match(testEnvWorkflow, /concurrency:/, 'phải có concurrency theo môi trường');
  assert.match(testEnvWorkflow, /recovery_probe/, 'phải có kịch bản phục hồi');
  assert.match(testEnvWorkflow, /state\.json", "\{corrupted"/, 'phải mô phỏng trạng thái hỏng');
  assert.match(testEnvWorkflow, /REUSE dependencies/, 'phải kiểm tra không tái sử dụng sai khi cache hỏng');
});

test('ci.yml dùng đúng một nguồn cấu hình Supabase và một tệp SQL bootstrap', () => {
  assert.match(ci, /cli\.mjs config --env-id ci --db-port 55432 --write supabase\/config\.toml/);
  assert.doesNotMatch(ci, /sed -i 's\/\^port = 54322/, 'không được quay lại kiểu sửa cấu hình bằng sed');
  assert.match(ci, /test-env\/sql\/ci-bootstrap-allowlist\.sql/);
  const inlineSql = ci.match(/create or replace function public\.ci_allow_first_platform_bootstrap_user/g) ?? [];
  assert.equal(inlineSql.length, 0, 'SQL bootstrap không được khai báo trùng trong nhiều bước');
});

test('ci.yml giữ kiểm thử bắt buộc và thêm health check fail-closed', () => {
  assert.match(ci, /node --test \.github\/scripts\/test-env\/\*\.test\.mjs/);
  assert.match(ci, /cli\.mjs health --expect-stack/);
  assert.match(ci, /--require supabase-api,supabase-db/);
  // Không được hạ cấp gate: các gate nghiệm thu phải còn nguyên.
  for (const gate of ['tenant-ci-gate', 'admin-ci-gate', 'shared-ci-gate', 'shared-gates-gate', 'ci-gate']) {
    assert.ok(ci.includes(`  ${gate}:`), `thiếu gate ${gate}`);
  }
});

test('job triển khai không dùng cache node_modules (thuần khiết khi phát hành)', () => {
  const deployJobs = ['  deploy:', '  preview:', '  admin-preview:', '  admin-deploy:', '  web:', '  web-fast:'];
  for (const header of deployJobs) {
    const start = ci.indexOf(header);
    assert.ok(start >= 0, `thiếu job ${header.trim()}`);
    const nextJob = ci.indexOf('\n  ', ci.indexOf('\n    runs-on:', start));
    const body = ci.slice(start, nextJob > start ? nextJob : undefined);
    assert.doesNotMatch(body, /tms-node-setup/, `${header.trim()} không được dùng cache dependency`);
  }
});

test('lệnh chạy toàn bộ unit test không dùng danh sách cứng (dễ bỏ sót tệp mới)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'web/package.json'), 'utf8'));
  const script = pkg.scripts['test:unit'] ?? '';
  // Danh sách cứng từng làm `npm run test:unit` bỏ sót tests/unit/parcels.test.ts
  // (405 test thay vì 408) và vẫn im lặng với tệp đã bị xoá.
  assert.match(script, /tests\/unit\/\*\.test\.ts/, 'phải dùng mẫu glob để tự nhận tệp mới');
  const hardcoded = script.match(/tests\/unit\/[\w.-]+\.test\.ts/g) ?? [];
  assert.ok(hardcoded.length <= 1, `không được liệt kê cứng từng tệp (đang có ${hardcoded.length})`);
});

test('không phát section Supabase đã bị CLI 3.x loại bỏ', () => {
  const ports = fs.readFileSync(path.join(REPO_ROOT, '.github/scripts/test-env/lib/ports.mjs'), 'utf8');
  const config = fs.readFileSync(path.join(REPO_ROOT, '.github/scripts/test-env/lib/supabase-config.mjs'), 'utf8');
  assert.doesNotMatch(ports, /inbucket:/, 'bộ cổng không được dùng lại tên inbucket');
  assert.doesNotMatch(config, /^\s*inbucket: 'inbucket'|\binbucket: 'inbucket'/m, 'không map cổng vào section inbucket');
  assert.match(config, /local_smtp: 'localSmtp'/);
  const startScript = fs.readFileSync(path.join(REPO_ROOT, '.github/scripts/supabase-start.sh'), 'utf8');
  assert.doesNotMatch(startScript, /-x [^\n]*\binbucket\b/, 'danh sách loại trừ container không được dùng tên inbucket (CLI 3.x: mailpit)');
});

test('action dùng chung khóa cache theo dấu vân tay và kiểm tra tính hợp lệ', () => {
  assert.match(action, /cli\.mjs fingerprint --github-output/);
  assert.match(action, /cache-key-node-modules/);
  assert.match(action, /cache-key-playwright/);
  assert.match(action, /tms-node-modules-key/, 'phải có marker để phát hiện cache hỏng');
  assert.match(action, /npm ls --depth=0/, 'phải xác minh cây dependency trước khi bỏ qua npm ci');
  assert.match(action, /npm ci --no-audit --no-fund/);
  const playwrightKey = action.match(/key: \$\{\{ steps\.fp\.outputs\.cache-key-playwright \}\}/);
  assert.ok(playwrightKey, 'khóa Playwright phải lấy từ fingerprint (cùng tiền tố khóa cũ)');
});

test('không tệp nào của công cụ chứa chuỗi mà bộ quét khóa bí mật của ci.yml coi là mật khẩu', () => {
  // Cùng biểu thức với bước "Không để lộ khóa bí mật" trong ci.yml.
  const secretPattern = /(sb_secret_[A-Za-z0-9_-]{10,})|(postgres(ql)?:\/\/[^:/\s]+:[^@\s]+@)|(eyJhbGciOi[A-Za-z0-9_-]{20,})/;
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(mjs|json|sql|md)$/.test(entry.name) && secretPattern.test(fs.readFileSync(full, 'utf8'))) {
        offenders.push(path.relative(REPO_ROOT, full));
      }
    }
  };
  walk(path.join(REPO_ROOT, '.github/scripts/test-env'));
  assert.deepEqual(offenders, [], `phải ghép chuỗi kết nối từng phần, không viết liền user:mật-khẩu@: ${offenders.join(', ')}`);
  assert.doesNotMatch(docs, /postgres(ql)?:\/\/[^:/\s]+:[^@\s]+@/, 'tài liệu không được chứa mẫu user:mật-khẩu@');
});

test('.tms-test-env nằm ngoài git', () => {
  assert.match(gitignore, /^\.tms-test-env\/$/m);
});

test('mọi tệp mới được manifest ownership phân loại (không mở ma trận vô tội vạ)', () => {
  const newPaths = [
    '.github/actions/tms-node-setup/action.yml',
    '.github/scripts/test-env/cli.mjs',
    '.github/scripts/test-env/production-refs.json',
    '.github/workflows/tms-test-env.yml'
  ];
  for (const file of newPaths) {
    const matched = manifest.rules.some((rule) => rule.paths.some((pattern) => globToRegExp(pattern).test(file)));
    assert.ok(matched, `${file} chưa được phân loại trong module-ownership.json`);
  }
});

test('mọi lệnh của công cụ đều được tài liệu hoá và tài liệu không nói tới lệnh không có', () => {
  const commands = cliCommands();
  assert.ok(commands.length >= 10, `chỉ thấy ${commands.length} lệnh`);
  for (const command of commands) {
    assert.match(docs, new RegExp(`cli\\.mjs ${command}\\b|\\b${command}\\b`), `docs/TEST_ENVIRONMENT.md thiếu lệnh "${command}"`);
  }
  // Các tham chiếu lệnh trong tài liệu phải tồn tại trong CLI.
  const referenced = [...docs.matchAll(/cli\.mjs ([a-z][a-z-]*)/g)].map((match) => match[1]);
  for (const command of new Set(referenced)) {
    assert.ok(commands.includes(command), `tài liệu nhắc lệnh không tồn tại: ${command}`);
  }
});

test('tài liệu có đủ các mục bắt buộc của môi trường kiểm thử', () => {
  const required = [
    /#{2,3}\s+(?:\d+\.\s*)?Kiến trúc/i,
    /#{2,3}\s+(?:\d+\.\s*)?Công cụ/i,
    /#{2,3}\s+(?:\d+\.\s*)?Khởi tạo lần đầu/i,
    /#{2,3}\s+(?:\d+\.\s*)?Tái sử dụng/i,
    /#{2,3}\s+(?:\d+\.\s*)?Cache/i,
    /#{2,3}[^\n]*vô hiệu hóa cache/i,
    /#{2,3}\s+(?:\d+\.\s*)?Cô lập dữ liệu/i,
    /#{2,3}\s+(?:\d+\.\s*)?Reset/i,
    /#{2,3}\s+(?:\d+\.\s*)?Bảo vệ Production/i,
    /#{2,3}\s+(?:\d+\.\s*)?Xử lý lỗi/i,
    /#{2,3}\s+(?:\d+\.\s*)?Bảo trì/i,
    /#{2,3}\s+(?:\d+\.\s*)?Số liệu đo/i
  ];
  for (const pattern of required) assert.match(docs, pattern, `tài liệu thiếu mục ${pattern}`);
});

test('bảo vệ Production được khai báo trong công cụ và tài liệu', () => {
  const refs = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.github/scripts/test-env/production-refs.json'), 'utf8'));
  assert.ok(refs.projectRefs.length >= 1);
  assert.match(docs, /Production/);
  assert.match(cli, /assertLocalOnly/);
});

test('tài liệu không mô tả cơ chế chưa triển khai (đối chiếu tên tệp)', () => {
  const mentioned = [...docs.matchAll(/(\.github\/[A-Za-z0-9_./*-]+)/g)].map((match) => match[1]);
  for (const raw of new Set(mentioned)) {
    // Bỏ phần glob (ví dụ `*.test.mjs`) để kiểm tra thư mục/tệp gốc có thật.
    const candidates = [raw.replace(/\*[^/]*$/, '')];
    const exists = candidates.some((candidate) => {
      const target = path.join(REPO_ROOT, candidate);
      if (fs.existsSync(target)) return true;
      if (candidate.endsWith('/')) return fs.existsSync(candidate);
      return false;
    });
    assert.ok(exists, `tài liệu nhắc tệp không tồn tại: ${raw}`);
  }
});
