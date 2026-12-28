// Hợp đồng giữa Edge Function platform-self-heal (giao việc SA05) và workflow opencode-issue-agent.yml.
// Chạy: node --test .github/scripts/opencode-dispatch-contract.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflowPath = process.env.OPENCODE_WORKFLOW_PATH ?? path.join(root, '.github/workflows/opencode-issue-agent.yml');
const workflow = fs.readFileSync(workflowPath, 'utf8');
const edgeTask = fs.readFileSync(path.join(root, 'supabase/functions/platform-self-heal/opencode-task.ts'), 'utf8');

const SA05_MARKER = '<!-- tms-opencode-sa05-dispatch -->';
const FREE_MARKER = '<!-- tms-opencode-free-task -->';

// Lấy khối `if:` cấp job (không phải của step).
function jobIf(text) {
  const start = text.indexOf('\n    if: >-');
  assert.notEqual(start, -1, 'missing job-level if');
  const end = text.indexOf('\n    runs-on:', start);
  return text.slice(start, end);
}

test('workflow không còn trigger issues/đường ISSUE_REQUEST: chỉ workflow_dispatch (shared-ci #634)', () => {
  const condition = jobIf(workflow);
  const onBlock = workflow.slice(workflow.indexOf('\non:'), workflow.indexOf('\npermissions:'));
  assert.ok(!/^  issues:/m.test(onBlock), 'issues trigger must be removed (no ISSUE_REQUEST route)');
  assert.ok(!workflow.includes(FREE_MARKER), 'free-task marker must not appear anywhere in workflow');
  assert.ok(condition.includes("github.event_name == 'workflow_dispatch'"), 'job must only run on workflow_dispatch');
  assert.ok(condition.includes('inputs.task_scope'), 'job must gate on the chosen task_scope');
});

test('workflow_dispatch task_scope gồm đúng SA05 + M01–M10 + SYSTEM (validator enforce từng scope)', () => {
  const match = workflow.match(/options:\n((?: {10}- .+\n)+)/);
  assert.ok(match, 'task_scope options block missing');
  const options = match[1].split('\n').map((l) => l.trim().replace(/^- /, '')).filter(Boolean);
  assert.deepEqual(options, ['SA05', 'M01', 'M02', 'M03', 'M04', 'M05', 'M06', 'M07', 'M08', 'M09', 'M10', 'SYSTEM']);
  assert.ok(workflow.includes('scope violation'), 'validator must reject out-of-scope paths per chosen scope');
});

test('bước xác thực Issue bắt marker dispatch SA05 + dòng TMS_TASK_SCOPE khớp scope đã chọn', () => {
  const block = workflow.slice(workflow.indexOf('Resolve and validate owner task'), workflow.indexOf('Exchange GitHub OIDC'));
  assert.ok(block.includes(`REQUIRED_MARKER='${SA05_MARKER}'`), 'dispatch marker missing in resolver');
  assert.ok(!block.includes(FREE_MARKER), 'resolver must not accept the free-task marker');
  assert.ok(block.includes('TASK_SCOPE_INPUT'), 'resolver must read the chosen scope input');
  assert.ok(block.includes('contains("TMS_TASK_SCOPE=" + $scope)'), 'scope line check missing');
  assert.ok(block.includes('task_scope=$TASK_SCOPE_INPUT'), 'resolver must output the enforced scope');
});

test('marker SA05 trong workflow khớp đúng marker mà Edge Function ghi vào Issue', () => {
  assert.ok(edgeTask.includes(`export const OPENCODE_DISPATCH_MARKER = "${SA05_MARKER}";`),
    'edge marker must equal workflow marker');
  assert.ok(edgeTask.includes('TMS_TASK_SCOPE=${OPENCODE_TASK_SCOPE}'), 'edge must write TMS_TASK_SCOPE line');
  assert.ok(!edgeTask.includes(FREE_MARKER), 'edge dispatch issue must not carry the free-task marker');
});

test('khối permissions không đổi (không tự nới quyền GitHub/OIDC)', () => {
  const match = workflow.match(/\npermissions:\n((?:  .+\n)+)/);
  assert.ok(match, 'permissions block missing');
  const normalized = match[1].split('\n').map((line) => line.trim()).filter(Boolean);
  assert.deepEqual(normalized, ['contents: write', 'id-token: write', 'pull-requests: write', 'issues: write']);
});

// Trích mọi khối `run: |` và kiểm tra cú pháp bash sau khi dedent theo chuẩn YAML block scalar.
// Bắt đúng lỗi heredoc có terminator bị thụt lề (PR #573 từng mắc: "unexpected end of file").
function runBlocks(text) {
  const lines = text.split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^(\s*)run:\s*\|\s*$/);
    if (!match) continue;
    const indent = match[1].length;
    const body = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j];
      if (line.trim() !== '' && line.match(/^\s*/)[0].length <= indent) break;
      body.push(line);
    }
    const nonBlank = body.filter((line) => line.trim() !== '');
    const base = Math.min(...nonBlank.map((line) => line.match(/^\s*/)[0].length));
    blocks.push({ line: i + 1, script: body.map((line) => line.slice(Math.min(base, line.length))).join('\n') });
  }
  return blocks;
}

test('mọi khối run của workflow có cú pháp bash hợp lệ (heredoc đóng đúng)', () => {
  const blocks = runBlocks(workflow);
  assert.ok(blocks.length > 5, 'expected run blocks to be extracted');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-workflow-'));
  try {
    for (const block of blocks) {
      // Biểu thức GitHub `${{ ... }}` được thay bằng giá trị giả trước khi kiểm tra bash.
      const script = block.script.replace(/\$\{\{[^}]*\}\}/g, 'PLACEHOLDER');
      const file = path.join(dir, `run-${block.line}.sh`);
      fs.writeFileSync(file, script + '\n');
      const result = spawnSync('bash', ['-n', file], { encoding: 'utf8' });
      assert.equal(result.status, 0, `bash -n failed for run block at line ${block.line}: ${result.stderr}`);
      assert.equal(result.stderr, '', `bash warning for run block at line ${block.line}: ${result.stderr}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('mọi lần dispatch xếp hàng theo từng scope (không chạy song song cùng module)', () => {
  const match = workflow.match(/^concurrency:\n((?:  .*\n?)+)/m);
  assert.ok(match, 'missing top-level concurrency block');
  const block = match[1];
  assert.ok(block.includes("format('opencode-dispatch-{0}', inputs.task_scope"),
    'dispatch route must serialize per chosen scope');
  assert.ok(/cancel-in-progress:\s*false/.test(block), 'must not cancel a running OpenCode task');
});

test('CLAUDE.md có §20.6 và §20.7 (governance AI worker) và vẫn giữ §18.11 (không xóa quy ước đã có)', () => {
  const claude = fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8');
  assert.ok(claude.includes('### 20.6. Tiêu chuẩn giao việc và vòng tự sửa cho MỌI AI WORKER'), 'missing §20.6');
  assert.ok(claude.includes('### 20.7. ỔN ĐỊNH HỆ THỐNG VÀ KIỂM SOÁT LỖI PHÁT SINH'), 'missing §20.7');
  assert.ok(claude.includes('### 18.11. Quy ước lệnh dấu chấm'), '§18.11 must remain');
  assert.ok(claude.indexOf('### 20.6.') < claude.indexOf('## 19. SỬA GỌN'), '§20.6 must precede section 19 block');
});

const edgeIndex = fs.readFileSync(path.join(root, 'supabase/functions/platform-self-heal/index.ts'), 'utf8');
const moduleTaskEdge = fs.readFileSync(path.join(root, 'supabase/functions/platform-self-heal/module-task.ts'), 'utf8');

test('module-task (M01–M10/SYSTEM) giao thật qua workflow theo scope, không phát Issue marker cũ', () => {
  // Không dùng đường ISSUE_REQUEST không giới hạn module (shared-ci #634 đã mở workflow theo scope).
  assert.ok(!moduleTaskEdge.includes(FREE_MARKER), 'module-task must not emit the free-task marker');
  assert.ok(!edgeIndex.includes(FREE_MARKER), 'platform-self-heal index must not emit the free-task marker');
  assert.ok(moduleTaskEdge.includes('WORKFLOW_ENFORCED_SCOPES'), 'enforced-scope list missing in module-task');
  assert.ok(moduleTaskEdge.includes('isWorkflowScopeEnforced'), 'scope-enforcement gate missing in module-task');
  assert.ok(edgeIndex.includes('BLOCKED_SCOPE_UNSUPPORTED'), 'dispatch must keep the fail-closed guard for unenforced scopes');
  assert.ok(edgeIndex.includes('"module_task_dispatch"'), 'module_task_dispatch action missing');
  assert.ok(edgeIndex.includes('"module_task_status"'), 'module_task_status action missing');
  const dispatchBlock = edgeIndex.slice(
    edgeIndex.indexOf('async function dispatchModuleTask('),
    edgeIndex.indexOf('async function refreshModuleTaskStatus('),
  );
  assert.ok(dispatchBlock.length > 0, 'dispatchModuleTask block missing');
  assert.ok(dispatchBlock.includes('buildModuleTaskIssue(task'), 'module dispatch must build the scoped issue payload');
  assert.ok(dispatchBlock.includes('platform_self_heal_slot_claim'), 'module dispatch must claim a slot before creating the issue');
  assert.ok(dispatchBlock.includes('${OPENCODE_WORKFLOW_FILE}/dispatches'), 'module dispatch must trigger workflow_dispatch');
  assert.ok(dispatchBlock.includes('task_scope: task.moduleCode'), 'workflow_dispatch must carry the chosen module scope');
});

test('module-task status chỉ báo draft_pr_ready sau khi xác minh live Draft PR', () => {
  assert.ok(moduleTaskEdge.includes('findOpenDraftModuleTaskPullRequest'), 'live Draft PR verifier missing');
  const refreshBlock = edgeIndex.slice(edgeIndex.indexOf('async function refreshModuleTaskStatus('));
  assert.ok(refreshBlock.includes('findOpenDraftModuleTaskPullRequest(pulls, issueNumber)'), 'refresh must verify live PR before ready');
  assert.ok(refreshBlock.includes('draft_pr_ready'), 'refresh must report draft_pr_ready only from verified evidence');
});
