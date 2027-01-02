// Hợp đồng an toàn giữa Edge Function platform-self-heal (dispatch/scan) và workflow tms-self-heal-worker.yml.
// Chạy: node --test .github/scripts/self-heal-worker-contract.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workerPath = process.env.SELF_HEAL_WORKFLOW_PATH ?? path.join(root, '.github/workflows/tms-self-heal-worker.yml');
const worker = fs.readFileSync(workerPath, 'utf8');
const edge = fs.readFileSync(path.join(root, 'supabase/functions/platform-self-heal/index.ts'), 'utf8');
const showcase = fs.readFileSync(path.join(root, 'web/src/screens/SelfHealingModeShowcase.tsx'), 'utf8');
const screen = fs.readFileSync(path.join(root, 'web/src/screens/SuperAdminSelfHealing.tsx'), 'utf8');
const historyHelper = fs.readFileSync(path.join(root, 'web/src/lib/selfHealRepairHistory.ts'), 'utf8');
const retentionMigration = fs.readFileSync(path.join(root, 'supabase/migrations/20270128010000_sa05_transient_run_cleanup_and_repair_history.sql'), 'utf8');
const ciWorkflow = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');

function stepBlock(stepName) {
  const marker = `- name: ${stepName}`;
  const start = worker.indexOf(marker);
  assert.notEqual(start, -1, `missing step: ${stepName}`);
  // Khối step kết thúc ở step tiếp theo (cùng mức `- name:`) hoặc cuối file.
  const next = worker.indexOf('\n      - name:', start + marker.length);
  return worker.slice(start, next === -1 ? worker.length : next);
}

test('worker khai báo input scope với mặc định source_ci và không cho chọn source_only ở mặc định', () => {
  assert.match(worker, /^\s{6}scope:\s*$/m, 'scope input missing');
  assert.match(worker, /Phạm vi sửa được phép \(source_ci\/source_only\/ci_only\)/);
  const scopeBlock = worker.slice(worker.indexOf('scope:'), worker.indexOf('permissions:'));
  assert.match(scopeBlock, /default:\s*"source_ci"/, 'scope default must be source_ci');
});

test('cả hai bước sửa đều validate scope fail-closed: source_only và giá trị lạ bị từ chối', () => {
  const loop = stepBlock('Analyze, repair and retest until passing (bounded loop)');
  const followUp = stepBlock('Theo dõi CI và đọc log để tự sửa tiếp');
  for (const [name, block] of [['repair loop', loop], ['follow-up loop', followUp]]) {
    assert.ok(block.includes('REPAIR_SCOPE: ${{ inputs.scope }}'), `${name}: missing REPAIR_SCOPE env`);
    assert.ok(/\[\[ "\$scope" =~ \^\(source_ci\|ci_only\)\$\ \]\]/.test(block) || block.includes('[[ "$scope" =~ ^(source_ci|ci_only)$ ]]'),
      `${name}: missing scope validation regex`);
    assert.ok(block.includes('source_only không được giao sửa'), `${name}: must reject source_only explicitly`);
  }
});

test('prompt của agent nhận dòng phạm vi sửa (ci_only giới hạn theo lỗi CI trong log)', () => {
  const loop = stepBlock('Analyze, repair and retest until passing (bounded loop)');
  assert.ok(loop.includes('if [[ "$scope" == "ci_only" ]]; then'), 'ci_only scope line missing');
  assert.ok(loop.includes('Phạm vi sửa được giao: ci_only'), 'ci_only prompt line missing');
  assert.ok(loop.includes('Phạm vi sửa được giao: source_ci'), 'source_ci prompt line missing');
});

test('worker không tự merge, không deploy Production, không nới lỏng kiểm soát', () => {
  assert.ok(!/gh pr merge/.test(worker), 'worker must never run gh pr merge');
  assert.ok(!/--auto\b/.test(worker), 'worker must never enable auto-merge');
  assert.ok(!/\/merge\b/.test(worker), 'worker must never call the PR merge API');
  assert.ok(/--draft/.test(worker), 'repair PR must be draft');
  assert.match(worker, /cancel-in-progress:\s*false/, 'concurrency must not cancel in progress');
});

test('coordinator chốt cap toàn cục cho worker nhánh và fail-closed khi không đọc được trạng thái', () => {
  assert.match(edge, /readActiveWorkflowRuns\(WORKFLOW\)/, 'must read active branch worker runs');
  assert.match(edge, /readActiveWorkflowRuns\("tms-ai-auto-repair\.yml"\)/, 'must read active PR repair runs before branch dispatch');
  assert.match(edge, /readActivePrQueueLocks\(\)/, 'branch dispatch must read durable active PR queue labels');
  assert.match(edge, /issues\?state=open&labels=self-healing-active/, 'branch dispatch must honor PR locks after PR workers finish');
  assert.match(edge, /activeWorkerRuns\.length > 0 \|\| activePrRepairRuns\.length > 0 \|\| activePrQueueLocks\.length > 0/, 'branch worker must respect both active workers and the durable PR queue lock');
  assert.match(edge, /branch_worker_concurrency_cap/, 'cap-hit result marker missing');
  assert.match(edge, /Không đọc được trạng thái đầy đủ của worker nhánh\/PR; từ chối dispatch \(fail-closed\)/, 'fail-closed message missing');
  assert.match(edge, /branches_already_being_repaired/, 'per-branch dedupe result marker missing');
  assert.match(edge, /candidates\.filter\(candidate => !activeBranches\.has\(candidate\.name\)\)/, 'must dedupe branches already owned by an active worker');
  assert.match(worker, /group: tms-ai-auto-repair-global/, 'branch worker must share the PR worker global concurrency group');
});

test('coordinator đếm đủ trạng thái pre-queue (requested/waiting) khi chốt cap', () => {
  const block = edge.slice(edge.indexOf('async function readActiveWorkflowRuns'), edge.indexOf('async function countActiveOpenCodeRuns'));
  for (const status of ['requested', 'waiting', 'queued', 'in_progress']) {
    assert.ok(block.includes(`"${status}"`), `missing status ${status}`);
  }
});

test('coordinator không bao giờ dispatch khi repair_scope = source_only', () => {
  assert.match(edge, /if \(repairScope === "source_only"\)/, 'source_only gate missing');
  assert.match(edge, /source_only_scope_no_dispatch/, 'source_only result marker missing');
  // Input scope gửi cho worker phải đúng giá trị cấu hình (worker sẽ validate lại).
  assert.match(edge, /scope: repairScope/, 'scope input must be forwarded to worker');
});

test('gate complete của quét chỉ phản ánh độ phủ; tín hiệu CI/Dependabot tách riêng', () => {
  assert.match(edge, /coverage_complete: scan\.complete/, 'coverage gate must come from scan.complete');
  assert.match(edge, /main_ci_healthy/, 'main_ci_healthy gate missing');
  assert.match(edge, /dependency_advisories_clean/, 'dependency_advisories_clean gate missing');
  assert.match(edge, /ci_result_verified/, 'coverage.ci_result_verified must be reported');
  assert.doesNotMatch(edge, /const complete =.*ciResultVerified/, 'complete gate must not depend on main CI state');
  assert.doesNotMatch(edge, /const complete =.*dependencyAdvisories/, 'complete gate must not depend on Dependabot readability');
});

test('catch-path của scan giữ nguyên Emergency Stop (không ghi đè cancelled bằng failure)', () => {
  assert.match(edge, /const catchStopReason = await stopReason\(service, runId\)/, 'catch path must re-check stop');
  // executeScanStep: nhánh cancelled (reason emergency_stop) phải chốt TRƯỚC mọi nhánh
  // failure trong catch — Emergency Stop không bao giờ bị ghi đè thành failure.
  const stepStart = edge.indexOf('async function executeScanStep');
  const catchStart = edge.indexOf('} catch (error) {', stepStart);
  assert.ok(stepStart > 0 && catchStart > stepStart, 'executeScanStep phải có catch');
  const catchBlock = edge.slice(catchStart, edge.indexOf('} finally {', catchStart));
  const cancelledAt = catchBlock.indexOf('cancel_reason: "emergency_stop"');
  const failureAt = catchBlock.indexOf('status: "failure"');
  assert.ok(cancelledAt > 0, 'catch phải ghi cancel_reason emergency_stop');
  assert.ok(failureAt > cancelledAt, 'nhánh cancelled phải chốt trước nhánh failure trong catch');
  assert.match(catchBlock, /scan_state: "cancelled"/, 'catch path must keep cancelled scan_state');
});

test('mọi khối run của worker có cú pháp bash hợp lệ (bash -n, heredoc đóng đúng)', () => {
  const yaml = fs.readFileSync(workerPath, 'utf8');
  const blocks = [...yaml.matchAll(/run: \|\n((?: {10}.*\n| {10}\n)+)/g)].map(match => match[1]);
  assert.ok(blocks.length >= 10, `expected run blocks, found ${blocks.length}`);
  for (const raw of blocks) {
    const script = raw.replace(/^ {10}/gm, '');
    const file = path.join(os.tmpdir(), `worker-step-${Math.random().toString(36).slice(2)}.sh`);
    fs.writeFileSync(file, script);
    try {
      const result = spawnSync('bash', ['-n', file], { encoding: 'utf8' });
      assert.equal(result.status, 0, `bash -n failed:\n${result.stderr}`);
    } finally {
      fs.rmSync(file, { force: true });
    }
  }
});

test('worker cấp đủ timeout cho cả hai model miễn phí và dừng sớm khi deadline không đủ', () => {
  const loop = stepBlock('Analyze, repair and retest until passing (bounded loop)');
  const followUp = stepBlock('Theo dõi CI và đọc log để tự sửa tiếp');
  for (const [name, block] of [['repair loop', loop], ['follow-up loop', followUp]]) {
    assert.ok(block.includes('--model-timeout 150'), `${name}: mỗi model phải có tối đa 150 giây`);
    assert.ok(block.includes('remaining < 420'), `${name}: phải giữ ít nhất 7 phút cho hai lượt model và biên an toàn`);
  }
  assert.doesNotMatch(worker, /--model-timeout 60\\b/, 'không được để timeout 60 giây gây cắt lượt model quá sớm');
});

test("CI auto-repair OIDC accepts proactive workflow_dispatch only from its exact main workflow", () => {
  const start = edge.indexOf("async function isTrustedCiAutoRepairWorker");
  const end = edge.indexOf("\n}\n", start);
  assert.ok(start >= 0 && end > start, "trusted CI auto-repair identity validator missing");
  const block = edge.slice(start, end);
  assert.match(block, /payload\.repository === REPO/);
  assert.match(block, /payload\.ref === "refs\/heads\/main"/);
  assert.match(block, /payload\.event_name === "workflow_run" \|\| payload\.event_name === "workflow_dispatch"/);
  assert.match(block, /tgtpapp\/tms\/\.github\/workflows\/tms-ai-auto-repair\.yml@refs\/heads\/main/);
});


test('Super Admin E2E remains a required result in both PR and aggregate CI gates', () => {
  const adminGateStart = ciWorkflow.indexOf('  admin-ci-gate:');
  const adminGateEnd = ciWorkflow.indexOf('  shared-ci-gate:', adminGateStart);
  assert.ok(adminGateStart >= 0 && adminGateEnd > adminGateStart, 'Super Admin CI gate must exist');
  const adminGate = ciWorkflow.slice(adminGateStart, adminGateEnd);
  assert.ok(adminGate.includes('E2E_RESULT: ${{ needs.admin-e2e.result }}'));
  assert.ok(adminGate.includes('[ "$E2E_RESULT" = success ]'));
  assert.doesNotMatch(adminGate, /if \[ "\$E2E" = true \]/, 'PR gate must not conditionally ignore Super Admin E2E');

  const aggregateStart = ciWorkflow.indexOf('  ci-gate:');
  const aggregateEnd = ciWorkflow.indexOf('  test:', aggregateStart);
  assert.ok(aggregateStart >= 0 && aggregateEnd > aggregateStart, 'aggregate CI gate must exist');
  const aggregateGate = ciWorkflow.slice(aggregateStart, aggregateEnd);
  assert.ok(aggregateGate.includes('ADMIN_E2E_RESULT: ${{ needs.admin-e2e.result }}'));
  assert.ok(aggregateGate.includes('[ "$ADMIN_E2E_RESULT" = success ]'));
  assert.doesNotMatch(aggregateGate, /if \[ "\$E2E" = true \]/, 'aggregate gate must not conditionally ignore Super Admin E2E');
});

test('Super Admin worker activity reads every SA05 workflow and exposes real job steps', () => {
  assert.match(edge, /body\?\.action === "worker_activity"/, 'worker_activity action must be explicitly routed');
  assert.match(edge, /if \(action === "worker_activity"\)/, 'worker activity endpoint missing');
  assert.match(edge, /listRuns\("status=queued&per_page=100"\)/, 'queued Actions runs must be queried separately');
  assert.match(edge, /listRuns\("status=in_progress&per_page=100"\)/, 'in-progress Actions runs must be queried separately');
  assert.match(edge, /SA05_WORKFLOW_FILES\.includes\(workflowFile as typeof SA05_WORKFLOW_FILES\[number\]\)/, 'must include every registered SA05 workflow');
  assert.match(edge, /split\("@", 1\)/, 'must normalize GitHub workflow path suffix @ref');
  assert.match(edge, /workflowFileForRun\(run\)/, 'workflow filtering and labels must use normalized path');
  assert.match(edge, /actions\/runs\/".*run\.id.*\/jobs\?per_page=100/, 'must fetch live job/step detail');
  assert.match(edge, /stage: currentStep\?\.name/, 'must expose the actual current step name');
  assert.match(edge, /Đang chờ lượt đồng bộ chi tiết worker/, 'active workers outside the five-run detail budget must be shown as deferred, not failed');
  assert.match(edge, /detailsState: jobResult\?\.error \? "error"/, 'detail state must distinguish API errors from deferred metadata');
  assert.match(edge, /activityError: jobResult\?\.error/, 'only real GitHub job-fetch errors may be shown as activity errors');
  assert.match(edge, /pull_requests\?\.find\(item => Number\.isInteger\(item\.number\)\)/, 'must use GitHub associated PR metadata when run title has no PR number');
  assert.match(edge, /pulls\/" \+ prNumber/, 'must resolve the actual target PR branch for workflow_dispatch runs');
  assert.match(edge, /workflowBranch: run\.head_branch/, 'must keep workflow branch distinct from target PR branch');
  assert.match(edge, /TMS AI Auto Repair CI · \(\.\+\) · \[0-9a-f\]\{7,40\}/, 'must parse the target PR branch from workflow_run display title');
  assert.match(edge, /Self-heal \(\.\+\) · \[0-9a-f-\]\{36\}/, 'must parse source branch from branch worker run-name');
  assert.match(edge, /head: "tgtpapp:" \+ branchName/, 'must resolve workflow_run title branch to an open PR');
  assert.doesNotMatch(edge, /run\.event === "workflow_run" \? run\.head_branch/, 'must never show main as the target PR branch for workflow_run');
  assert.match(showcase, /nhánh nguồn/, 'UI must label branch-worker source branch accurately');
  const adminGate = edge.indexOf('is_platform_admin?: boolean');
  const activityEndpoint = edge.indexOf('if (action === "worker_activity")');
  const runIdValidation = edge.indexOf('if (action !== "stop" && !isUuid(runId))');
  assert.ok(adminGate >= 0 && adminGate < activityEndpoint, 'worker activity endpoint must be after the authenticated Super Admin gate');
  assert.ok(activityEndpoint < runIdValidation, 'global activity endpoint must not require a legacy run_id');
  assert.match(showcase, /Trạng thái AI Worker theo GitHub Actions/, 'activity feed must be visible in the animation screen');
  assert.match(screen, /30000\)/, 'telemetry polling must be bounded to 30 seconds');
  assert.match(screen, /void refreshWorkerActivity\(\)\.catch/, 'telemetry must start immediately when the screen opens');
  const loadStart = screen.indexOf('const load = useCallback');
  const loadEnd = screen.indexOf('useEffect(()=>{ void load()', loadStart);
  assert.ok(loadStart >= 0 && loadEnd > loadStart, 'legacy run refresh function must be present');
  assert.doesNotMatch(screen.slice(loadStart, loadEnd), /refreshWorkerActivity\(\)/, 'legacy run refresh must not multiply GitHub telemetry polling');
  assert.match(screen, /statusRefreshAt\.current>=30_000/, 'legacy GitHub status refresh must be bounded to 30 seconds');
  assert.match(screen, /\.slice\(0,3\)/, 'each status refresh may query at most three runs');
  assert.match(screen, /statusRefreshCursor\.current/, 'status refresh must rotate fairly across active runs');
  assert.match(edge, /Math\.min\(5, activeCandidates\.length\)/, 'job and PR detail lookups must be bounded to five active workers');
  assert.match(edge, /requestedDetailOffset/, 'active worker detail window must accept a bounded rotation offset');
  assert.match(edge, /next_detail_offset/, 'backend must return the next fair detail window offset');
  assert.match(screen, /workerDetailOffset\.current/, 'frontend must carry the detail rotation cursor between polls');
  assert.match(showcase, /Bước thực tế:/, 'screen must show the actual job step');
  assert.match(showcase, /Đang chờ dữ liệu bước chạy/, 'UI fallback must remain status-aware and neutral');
  assert.doesNotMatch(showcase, /Chưa lấy được thông tin bước chạy/, 'UI must not invent a step-fetch failure when stage metadata is absent');
  assert.match(showcase, /workerSyncError\?<div role="alert"/, 'sync failures must be visibly rendered, not merely passed as an unused prop');
  assert.match(showcase, /workerFetchedAt \? "Đồng bộ lúc "/, 'last successful telemetry sync time must be visible');
  assert.match(showcase, /worker\.activityError\?<div/, 'per-worker job detail errors must be visible');
  assert.match(showcase, /worker\.url\?<a href=\{worker\.url\}/, 'each workflow run must link to its GitHub Actions page');
  assert.match(showcase, /BỎ QUA · KHÔNG CHẠY WORKER/, 'skipped GitHub Actions workflows must not look like completed AI work');
  assert.match(screen, /action:'worker_activity'/, 'frontend must request live worker activity');
  assert.match(screen, /workerSyncError/, 'frontend must disclose sync failures');
});

test('SA05 stores only verified completed repairs and keeps execution logs transient', () => {
  assert.match(retentionMigration, /r\.status in \('success','failure','cancelled'\)/);
  assert.match(retentionMigration, /r\.completed_at <= now\(\) - interval '1 minute'/);
  assert.match(retentionMigration, /coalesce\(w\.item ->> 'conclusion',''\) = 'success'/);
  assert.match(retentionMigration, /module_task_status' = 'draft_pr_ready'/);
  assert.match(retentionMigration, /if not app\.is_platform_admin\(\) then/);
  assert.match(retentionMigration, /cron\.schedule\([\s\S]*?'\* \* \* \* \*'/);
  assert.match(retentionMigration, /delete from public\.audit_logs[\s\S]*?entity = 'platform_self_heal_run'[\s\S]*?action = 'request'/);
  assert.match(screen, /setRuns\(\(refreshed \?\? \[\]\)\.filter\(x=>\['queued','dispatching','running'\]\.includes\(x\.status\)\)\)/);
  assert.match(historyHelper, /platform_self_heal_repair_history_list/);
  assert.match(screen, /fetchSelfHealRepairHistory\(rpc,50,0\)/);
  assert.match(screen, /setRepairHistory\(h \?\? \[\]\)/);
});


test('dashboard retains terminal Self-Healing workers for history and verification counters', () => {
  const start = screen.indexOf('const workforceWorkers: GoldMinerWorker[]');
  const end = screen.indexOf(';', start);
  assert.ok(start >= 0 && end > start, 'workforceWorkers projection missing');
  const projection = screen.slice(start, end + 1);
  assert.match(projection, /\[\.\.\.legacyWorkers,\.\.\.workerActivity\]/, 'must retain GitHub worker activity rows');
  assert.doesNotMatch(projection, /\.filter\(worker=>\['queued','in_progress','running'\]/, 'must not discard completed/failed/cancelled/timed_out workers');
});
