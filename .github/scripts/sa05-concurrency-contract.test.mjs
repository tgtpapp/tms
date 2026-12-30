// Hợp đồng SA05 chống race: slot nguyên tử, Emergency Stop toàn diện, checkpoint quét sâu.
// Khóa lại các sửa gốc rễ vào CI — mọi thay đổi phá vỡ các ràng buộc này phải FAIL.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../", import.meta.url).pathname;
const edgeFunction = readFileSync(`${root}supabase/functions/platform-self-heal/index.ts`, "utf8");
const slotsModule = readFileSync(`${root}supabase/functions/platform-self-heal/slots.ts`, "utf8");
const dispatchCore = readFileSync(`${root}supabase/functions/platform-self-heal/dispatch-core.ts`, "utf8");
const scanCheckpoint = readFileSync(`${root}supabase/functions/platform-self-heal/scan-checkpoint.ts`, "utf8");
const migration = readFileSync(`${root}supabase/migrations/20270115000000_sa05_slot_reservations_and_scan_checkpoints.sql`, "utf8");

const ALL_SA05_WORKFLOWS = [
  "tms-self-heal-worker.yml",
  "tms-main-self-heal.yml",
  "tms-ai-auto-repair.yml",
  "opencode-issue-agent.yml",
];

test("worker phải chốt trạng thái run khi workflow kết thúc kể cả khi UI đã đóng", () => {
  const finalizeStart = edgeFunction.indexOf('if (action === "worker_finalize") {');
  const finalizeEnd = edgeFunction.indexOf('if (action === "cron") {', finalizeStart);
  const finalize = edgeFunction.slice(finalizeStart, finalizeEnd);
  assert.ok(finalize.includes("https://api.github.com/repos/${REPO}/actions/runs/${workerRunId}"),
    "finalize phải xác minh metadata của GitHub run ID");
  assert.match(finalize, /display_title.*endsWith/,
    "finalize phải ràng buộc display_title với run_id SA05");
  assert.match(finalize, /isTrustedSelfHealWorkerRun\(oidcToken, workerRunId\)/,
    "finalize phải ràng buộc worker_run_id với run_id trong GitHub OIDC");
  assert.match(finalize, /isTrustedSelfHealWorker/,
    "finalize phải xác minh GitHub OIDC worker");
  assert.match(finalize, /\.in\("status", \["queued", "dispatching", "running"\]\)/,
    "finalize phải CAS và bảo toàn terminal state như Emergency Stop");
  assert.match(finalize, /terminal_state_preserved: true/,
    "finalize phải phản hồi khi trạng thái terminal đã được chốt trước đó");
  const statusStart = edgeFunction.indexOf('if (action === "status") {');
  const statusEnd = edgeFunction.indexOf('if (action === "scan") {', statusStart);
  const status = edgeFunction.slice(statusStart, statusEnd);
  assert.match(status, /\.in\("status", \["queued", "dispatching", "running"\]\)/,
    "status poll không được ghi đè terminal state do finalize/Stop đã chốt");
  assert.match(status, /terminal_state_preserved: true/,
    "status poll phải đọc lại và bảo toàn terminal state khi thua race");
  const workflow = readFileSync(`${root}.github/workflows/tms-self-heal-worker.yml`, "utf8");
  assert.match(workflow, /name: Report terminal worker status to SA05\s+if: always\(\)/,
    "workflow phải gọi finalize kể cả khi repair job thất bại/hủy");
  assert.match(workflow, /action:"worker_finalize"/,
    "workflow phải gửi callback terminal tới SA05");
  assert.match(workflow, /WORKER_RESULT: \$\{\{ job\.status \}\}/,
    "callback phải chuyển trạng thái thực tế của job");
});

test("Emergency Stop hủy TẤT CẢ workflow SA05 (kể cả OpenCode) và trả bằng chứng thực trạng thái", () => {
  const stopStart = edgeFunction.indexOf('if (action === "stop") {');
  assert.ok(stopStart > 0, "phải có action stop");
  const stopEnd = edgeFunction.indexOf('if (action === "stop_status")', stopStart);
  const stopBlock = edgeFunction.slice(stopStart, stopEnd);
  assert.match(stopBlock, /SA05_WORKFLOW_FILES/, "stop phải duyệt toàn bộ danh sách workflow SA05 (4 workflow, liệt kê trong slots.ts)");
  assert.match(stopBlock, /actions\/runs\/\$\{worker\.\id\}\/cancel/, "stop phải gọi API hủy từng run đang chạy");
  assert.match(stopBlock, /platform_self_heal_stop/, "stop phải gọi RPC nguyên tử trước khi hủy run");
  assert.match(stopBlock, /platform_self_heal_slot_release_all/, "stop phải thu hồi toàn bộ slot");
  assert.match(stopBlock, /verified_clear/, "stop phải trả bằng chứng verified_clear");
  assert.match(stopBlock, /summarizeStopEvidence/, "stop phải tổng hợp bằng chứng qua bộ chung (remaining_active_runs, cancelled_runs, active_slots)");
  assert.match(stopBlock, /status !== "completed"/, "stop phải đọc lại trạng thái run thực tế sau khi hủy");
});

test("stop_status trả bằng chứng trạng thái worker thực tế cho Super Admin", () => {
  const start = edgeFunction.indexOf('if (action === "stop_status") {');
  assert.ok(start > 0, "phải có action stop_status");
  const block = edgeFunction.slice(start, edgeFunction.indexOf("if (action === \"status\")", start));
  assert.match(block, /SA05_WORKFLOW_FILES/, "stop_status phải quét mọi workflow SA05");
  assert.match(block, /activeRunIds/, "stop_status phải trả run id đang hoạt động theo workflow");
  assert.match(block, /platform_self_heal_slot_active_count/, "stop_status phải trả số slot hoạt động");
  assert.match(block, /summarizeStopEvidence/, "stop_status phải dùng bộ tổng hợp bằng chứng chung");
});

test("slots.ts liệt kê đủ 4 workflow SA05 cho bằng chứng dừng", () => {
  for (const workflow of ALL_SA05_WORKFLOWS) {
    assert.ok(slotsModule.includes(`"${workflow}"`), `SA05_WORKFLOW_FILES thiếu ${workflow}`);
  }
});

test("OpenCode dispatch: slot claim nguyên tử TRƯỚC khi tạo Issue; chặn nhiệm vụ trùng", () => {
  const core = dispatchCore;
  const claimAt = core.indexOf("const claim = await deps.claimSlot(scope");
  const issueAt = core.indexOf("const issue = await deps.createIssue(issueDraft)");
  const dispatchAt = core.indexOf("const dispatch = await deps.dispatchWorkflow(issue.number)");
  assert.ok(claimAt > 0 && issueAt > 0 && dispatchAt > 0, "phải có đủ claim → issue → dispatch");
  assert.ok(claimAt < issueAt, "claim slot phải diễn ra TRƯỚC khi tạo Issue");
  assert.ok(issueAt < dispatchAt, "tạo Issue phải diễn ra TRƯỚC dispatch");
  assert.match(core, /"duplicate"/, "claim phải phân biệt nhiệm vụ trùng");
  assert.match(core, /scope = await normalizeOpenCodeTaskScope\(module/, "scope phải băm từ module + prompt");
  // Mọi nhánh thất bại sau khi tạo Issue đều phải đóng Issue + giải phóng slot (không mồ côi).
  assert.match(core, /releaseSlot\(scope, "issue_create_failed"\)/);
  assert.match(core, /closeIssue\(issue\.number, "dispatch_failed"\)/);
  assert.match(core, /releaseSlot\(scope, "dispatch_failed"\)/);
});

test("Emergency Stop chen giữa chừng trong dispatch OpenCode ở cả 3 điểm kiểm tra", () => {
  const core = dispatchCore;
  assert.match(core, /preDispatchSettings\?\.stop_requested/, "phải re-check stop ngay TRƯỚC dispatch");
  assert.match(core, /postDispatchSettings\?\.stop_requested/, "phải re-check stop ngay SAU dispatch");
  assert.match(core, /cancelRun\(run\.id\)/, "stop sau dispatch phải hủy run vừa kích hoạt");
  assert.match(core, /closeIssue\(issue\.number, "emergency_stop_before_dispatch"\)/);
  assert.match(core, /closeIssue\(issue\.number, "emergency_stop_after_dispatch"\)/);
});

test("dispatch worker nhánh: slot claim nguyên tử TRƯỚC GitHub dispatch; rollback khi lỗi", () => {
  const dispatchAt = edgeFunction.indexOf("actions/workflows/${WORKFLOW}/dispatches");
  const claimAt = edgeFunction.indexOf('platform_self_heal_slot_claim", {\n      p_kind: "branch"');
  assert.ok(claimAt > 0, "scanAndDispatch phải claim slot branch");
  const loopStart = edgeFunction.indexOf("for (const candidate of candidatesToDispatch)");
  assert.ok(loopStart > 0 && claimAt > loopStart && dispatchAt > claimAt, "claim phải nằm trong vòng dispatch và TRƯỚC GitHub dispatch");
  assert.match(edgeFunction, /releaseBranchSlot\(candidate\.name, `dispatch_http_\$\{response\.status\}`\)/, "dispatch lỗi phải nhả slot nhánh");
  assert.match(edgeFunction, /abortClaimedBranches\("dispatch_failed_rollback"\)/, "các slot đã claim phải được rollback");
  assert.match(edgeFunction, /p_kind: "branch", p_scope: candidate\.name/, "slot branch phải khóa theo đúng tên nhánh");
});

test("migration: unique partial index chặn trùng slot; claim khóa cùng hàng settings với stop", () => {
  assert.match(migration, /create unique index if not exists platform_self_heal_slots_active_scope_uidx[\s\S]*?where released_at is null/,
    "unique partial index (kind, scope) WHERE released_at IS NULL là ràng buộc chống trùng cuối cùng");
  assert.match(migration, /select stop_requested into v_stop from public\.platform_self_heal_settings where id = true for update/,
    "slot_claim phải khóa hàng settings FOR UPDATE (cùng ổ khóa với stop/worker_claim)");
  assert.match(migration, /exception when unique_violation then[\s\S]*?return 'duplicate'/,
    "xung đột index phải trả 'duplicate' thay vì lỗi 500");
  assert.match(migration, /platform_self_heal_slot_sweep[\s\S]*?claimed_at < now\(\) - make_interval/, "phải có TTL sweep");
  assert.match(migration, /revoke all on public\.platform_self_heal_slots from public, anon, authenticated/, "slot table phải cô lập khỏi client thường");
  assert.match(migration, /revoke all on public\.platform_self_heal_scan_checkpoints from public, anon, authenticated/, "checkpoint table phải cô lập khỏi client thường");
  for (const fn of ["platform_self_heal_slot_claim(text, text, smallint, uuid, bigint, integer)", "platform_self_heal_slot_release(text, text, text)", "platform_self_heal_slot_release_all(text)", "platform_self_heal_slot_sweep(integer)"]) {
    assert.ok(migration.includes(`grant execute on function public.${fn} to service_role`), `${fn} chỉ cấp service_role`);
  }
});

test("Deep Scan: checkpoint resume — không quét lại tệp đã hoàn thành, không xác nhận hoàn tất khi thiếu phạm vi", () => {
  assert.match(edgeFunction, /platform_self_heal_scan_checkpoint_adopt/, "phải adopt checkpoint cùng commit từ lượt khác");
  assert.match(edgeFunction, /platform_self_heal_scan_checkpoint_upsert/, "phải lưu checkpoint vào DB");
  assert.match(edgeFunction, /filterRemainingFiles\(selection\.files, processedSet\)/, "phải quét tiếp các tệp chưa xử lý");
  assert.match(edgeFunction, /shouldPersistProgress\(processedSet\.size\)/, "phải lưu tiến độ định kỳ trong lúc quét");
  assert.match(edgeFunction, /finalizeScanOutcome\(/, "kết quả phải qua bộ phân loại hoàn tất/một phần/thất bại/bị hủy");
  assert.match(scanCheckpoint, /checkpointStatus: "partial", scanState: "partial", runStatus: "failure"/,
    "thiếu phạm vi/không kịp thời gian phải là 'partial', tuyệt đối không complete");
  assert.match(scanCheckpoint, /complete = coverageFullyRead && input\.processedSuccessful === input\.eligibleFiles/,
    "complete chỉ khi mọi tệp đủ điều kiện đã đọc thành công");
  assert.match(edgeFunction, /isStopped: async \(\) => Boolean\(await stopReason\(service, runId\)\)/,
    "kết thúc quét phải kiểm tra Emergency Stop cuối cùng");
});

test("cron tick phải chạy slot sweep ở mọi nhánh return (trước kiểm tra lịch)", () => {
  const cronStart = edgeFunction.indexOf('if (action === "cron") {');
  const sweepAt = edgeFunction.indexOf("await sweepSelfHealSlots(service);", cronStart);
  const scheduleCheckAt = edgeFunction.indexOf("outside_schedule", cronStart);
  assert.ok(sweepAt > cronStart && scheduleCheckAt > sweepAt, "sweep phải chạy TRƯỚC các nhánh return theo lịch");
});

test("fail-closed khi không xác minh được trạng thái GitHub Actions (toàn cục)", () => {
  assert.match(edgeFunction, /activeWorkerRuns === null/, "không đọc được trạng thái worker → fail-closed");
  assert.match(edgeFunction, /từ chối dispatch \(fail-closed\)\./i, "thông điệp fail-closed phải rõ ràng");
  assert.match(dispatchCore, /activeRuns === null/, "opencode dispatch fail-closed khi không đọc được run");
});

// ---- Stale-run reconciliation + cron heartbeat (20270116000000) ----

test("cron tick phải ghi heartbeat + chạy reconcile stale runs ở mọi tick", () => {
  const cronStart = edgeFunction.indexOf('if (action === "cron") {');
  const block = edgeFunction.slice(cronStart, edgeFunction.indexOf('const auth = req.headers.get("Authorization")'));
  assert.match(block, /platform_self_heal_cron_heartbeat_record/, "mọi tick phải ghi heartbeat (cron health = staleness)");
  assert.match(block, /platform_self_heal_runs_reconcile_stale/, "mọi tick phải chạy đối soát run tồn đọng");
  assert.match(block, /unknown_schedule_mode/, "schedule_mode lạ phải fail-closed (không rơi nhánh date_range vô chủ)");
  // Heartbeat phải ghi TRƯỚC mọi nhánh return theo lịch (disabled/outside_schedule)
  const heartbeatAt = block.indexOf("platform_self_heal_cron_heartbeat_record");
  const scheduleCheckAt = block.indexOf("disabled_or_stopped");
  assert.ok(heartbeatAt >= 0 && scheduleCheckAt > heartbeatAt, "heartbeat phải trước các nhánh return lịch");
});

test("reconcile chỉ service_role; quy tắc không tự đánh dấu success nằm ở SQL + logic thuần", () => {
  const migration = readFileSync(`${root}supabase/migrations/20270116000000_sa05_stale_reconciliation_and_cron_heartbeat.sql`, "utf8");
  assert.ok(migration.includes("grant execute on function public.platform_self_heal_runs_reconcile_stale(integer, integer) to service_role"), "reconcile chỉ service_role");
  assert.ok(migration.includes("revoke all on public.platform_self_heal_cron_heartbeats from public, anon, authenticated"), "heartbeat table cô lập");
  assert.ok(!/set status = 'success'/.test(migration), "reconcile KHÔNG BAO GIỜ tự đánh dấu success");
  const reconcile = readFileSync(`${root}supabase/functions/platform-self-heal/reconcile.ts`, "utf8");
  assert.match(reconcile, /new_status: "failure"/, "quyết định đối soát chỉ chuyển sang failure");
  assert.match(reconcile, /stale_pending_no_dispatch/);
  assert.match(reconcile, /stale_worker_lost/);
  assert.match(reconcile, /stale_worker_no_heartbeat/);
});

test("stop_status phải trả cron_health (bằng chứng cron chạy/chết)", () => {
  const start = edgeFunction.indexOf('if (action === "stop_status") {');
  const block = edgeFunction.slice(start, edgeFunction.indexOf('if (action === "status")', start));
  assert.match(block, /platform_self_heal_cron_heartbeat_get/, "stop_status phải đọc heartbeat");
  assert.match(block, /evaluateCronHealth/, "stop_status phải đánh giá health theo ngưỡng");
  assert.match(block, /cron_health/, "response phải có cron_health");
});

test("Deep Scan tự tiếp tục: lease chống quét trùng, vòng lặp resumable, cron resume, Pause/Resume/Cancel/Rescan thật", () => {
  const selfHealing = readFileSync(`${root}web/src/screens/SuperAdminSelfHealing.tsx`, "utf8");
  const resumeMigration = readFileSync(`${root}supabase/migrations/20270118000000_sa05_scan_checkpoint_resume_failed.sql`, "utf8");
  assert.match(resumeMigration, /status in \('running', 'partial', 'failed'\)/, "adopt SQL phải gồm checkpoint failed còn tiến độ");
  assert.match(edgeFunction, /scan_lease_token/, "phải có lease chống hai tiến trình quét cùng run");
  assert.match(edgeFunction, /details->>scan_lease_token/, "claim lease phải CAS trên token cũ");
  assert.match(edgeFunction, /async function executeScanStep/, "mỗi lần gọi quét phải là một bước có lease");
  assert.match(edgeFunction, /resumable: true/, "bước chưa đủ coverage phải trả resumable để tự tiếp tục");
  assert.match(edgeFunction, /action === "scan_pause"/, "phải có Pause thật ở backend");
  assert.match(edgeFunction, /action === "scan_resume"/, "phải có Resume thật ở backend");
  assert.match(edgeFunction, /action === "scan_cancel"/, "phải có Cancel thật ở backend");
  assert.match(edgeFunction, /details->>scan_state", \["partial", "running"\]/, "cron phải tìm lượt quét partial/running dở để tiếp tục khi trình duyệt đã đóng");
  assert.match(edgeFunction, /scan_history/, "phải ghi lịch sử từng lượt quét");
  assert.match(edgeFunction, /existing\?\.processed_paths \?\? \[\]/, "checkpoint failed phải giữ tiến độ đã lưu, không xóa về rỗng");
  assert.match(scanCheckpoint, /MAX_SCAN_INVOCATIONS = 40/, "giới hạn lượt tiếp tục chống lặp vô hạn");
  assert.match(scanCheckpoint, /export function decideScanContinuation/, "quyết định tiếp tục/dừng phải là logic thuần có kiểm thử");
  assert.match(selfHealing, /while \(scanSteps<40/, "frontend phải tự lặp gọi scan đến đủ coverage thay vì một lần duy nhất");
  assert.match(selfHealing, /action:'scan_pause'/, "UI phải gọi được Pause thật");
  assert.match(selfHealing, /action:'scan_resume'/, "UI phải gọi được Resume thật");
  assert.match(selfHealing, /action:'scan_cancel'/, "UI phải gọi được Cancel thật");
  assert.match(selfHealing, /force_fresh:opts\?\.forceFresh===true/, "Rescan phải ép quét tươi không adopt checkpoint cũ");
});


test("status action không được suy diễn lỗi DB/checkpoint hoặc trang GitHub bị cắt thành kết quả thiếu", () => {
  const start = edgeFunction.indexOf('if (action === "status") {');
  const end = edgeFunction.indexOf('if (action === "scan")', start);
  const status = edgeFunction.slice(start, end);
  assert.match(status, /if \(existingError\) return json\(502/,
    "lỗi đọc run row phải khác 404 không tìm thấy");
  assert.match(status, /checkpointReadError/,
    "lỗi đọc checkpoint phải được nhận diện");
  assert.match(status, /if \(checkpointReadError\) return json\(502/,
    "không được đánh dấu scan failure khi chưa đọc được checkpoint");
  assert.match(status, /total_count\?: number/,
    "status worker phải đọc tổng số workflow run");
  assert.match(status, /page === 3 && pageRuns\.length === OPENCODE_STATUS_PAGE_SIZE/,
    "trang worker cuối bị cắt phải fail-closed");
  assert.ok(!status.includes("if (matching.length || pageRuns.length"),
    "không được dừng phân trang sau khi chỉ thấy một phần run khớp");
});
