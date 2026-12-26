import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const screenPath = new URL('../../src/screens/SuperAdminSelfHealing.tsx', import.meta.url);
const source = readFileSync(screenPath, 'utf8');
const edgePath = new URL('../../../supabase/functions/platform-self-heal/index.ts', import.meta.url);
const edgeSource = readFileSync(edgePath, 'utf8');
const workerPath = new URL('../../../.github/workflows/tms-self-heal-prompt-worker.yml', import.meta.url);
const workerSource = readFileSync(workerPath, 'utf8');

test('SA05 prompt library defines every TMS and Super Admin module', () => {
  assert.match(source, /export const MODULE_PROMPTS/);
  assert.match(source, /Thư viện prompt theo module/);
  assert.match(source, /data-testid="sa05-module-prompt-library"/);
  assert.match(source, /TMS tenant \(M01–M10\)/);
  assert.match(source, /Super Admin \(SA01–SA10\)/);
  for (const code of [
    'M01','M02','M03','M04','M05','M06','M07','M08','M09','M10',
    'SA01','SA02','SA03','SA04','SA05','SA06','SA07','SA08','SA09','SA10',
  ]) {
    assert.ok(source.includes(`code:'${code}'`), `missing prompt for ${code}`);
  }
  assert.match(source, /Sao chép prompt/);
  assert.match(source, /navigator\.clipboard\.writeText/);
  assert.match(source, /Chưa sao chép tự động được/);
});

test('SA05 sends the selected module prompt through the authenticated backend', () => {
  assert.match(source, /async function dispatchPrompt\(\)/);
  assert.match(source, /action: 'prompt_dispatch'/);
  assert.match(source, /module_code: selectedPrompt\.code/);
  assert.match(source, /prompt: selectedPromptText/);
  assert.match(source, /Giao OpenCode thực hiện/);
  assert.match(source, /M07/);
  assert.match(source, /55vh/);
  assert.match(source, /overflowY:'auto'/);
  assert.match(source, /platform_self_heal_run_now/);
  assert.match(source, /Quét nhanh mã nguồn/);
  assert.match(source, /Dừng khẩn cấp/);
  assert.match(edgeSource, /isTrustedPromptWorker/);
  assert.match(edgeSource, /action === "prompt_dispatch"/);
  assert.match(edgeSource, /moduleCode === "M07"/);
  assert.match(edgeSource, /platform_self_heal_dispatch_claim/);
  assert.match(edgeSource, /PROMPT_WORKFLOW/);
  assert.match(workerSource, /prompt_worker_claim/);
  assert.match(workerSource, /classify-module-scope/);
  assert.match(workerSource, /--base main --head/);
  assert.match(workerSource, /--draft/);
  assert.match(workerSource, /echo \"TMS_OPENCODE_TOKEN=\\$token\" >> \"\\$GITHUB_ENV\"/);
  assert.doesNotMatch(workerSource, /TMS_OPENCODE_TOKEN:\\s*\\$\\{\\{\\s*env\\.TMS_OPENCODE_TOKEN/);
});
