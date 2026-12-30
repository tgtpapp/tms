// Kiểm thử hồi quy SA05: concurrency, Emergency Stop, slot sweep, checkpoint Deep Scan.
// Chạy: deno test supabase/tests/unit/ (không phụ thuộc thư viện ngoài).
import { dispatchOpenCodeTaskCore, type OpenCodeDeps } from "../../functions/platform-self-heal/dispatch-core.ts";
import {
  decideSlotReleases,
  isStaleSlot,
  normalizeBranchScope,
  normalizeOpenCodeTaskScope,
  SLOT_NO_RUN_GRACE_MINUTES,
  SLOT_TTL_MINUTES,
  summarizeStopEvidence,
  type ActiveSlotView,
} from "../../functions/platform-self-heal/slots.ts";
import {
  canAdoptCheckpoint,
  collectIncompleteReasons,
  decideScanContinuation,
  finalizeScanOutcome,
  filterRemainingFiles,
  hasPermanentCoverageBlocker,
  mergeCheckpointProgress,
  scanLeaseActive,
  scanLeaseRetryAfterMs,
  shouldPersistProgress,
  MAX_SCAN_INVOCATIONS,
  SCAN_PERSIST_EVERY,
} from "../../functions/platform-self-heal/scan-checkpoint.ts";

function assert(condition: unknown, message?: string): void {
  if (!condition) throw new Error(message ?? "assertion failed");
}
function assertEquals(actual: unknown, expected: unknown, message?: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(message ?? `expected ${e}, got ${a}`);
}

const VALID_PROMPT = "Rà soát và sửa lỗi đặt chỗ slot SA05 theo giới hạn đồng thời đã cấu hình.";

type FakeState = {
  stopRequested: boolean;
  activeSlots: Map<string, { issueNumber?: number }>;
  maxOpenCode: number;
  issues: Array<{ number: number; open: boolean }>;
  nextIssueNumber: number;
  dispatched: number[];
  cancelledRuns: number[];
  activeGitHubRuns: number;
  githubReadable: boolean;
  identityOk: boolean;
  issueCreateFails: boolean;
  dispatchFails: boolean;
  settingsReads: number;
  failSettingsAfterRead: number | null;
};

function fakeDeps(state: FakeState): OpenCodeDeps {
  return {
    async getSettings() {
      state.settingsReads++;
      if (state.failSettingsAfterRead !== null && state.settingsReads > state.failSettingsAfterRead) return null;
      return { stop_requested: state.stopRequested, max_concurrent_opencode_runs: state.maxOpenCode };
    },
    async verifyIdentity() { return state.identityOk ? { ok: true as const } : { ok: false as const, status: 502, error: "Không xác minh được danh tính GitHub của token giao việc." }; },
    async countActiveRuns() { return state.githubReadable ? state.activeGitHubRuns : null; },
    // Mô phỏng ngữ nghĩa SQL của platform_self_heal_slot_claim: toàn bộ check + insert
    // nằm trong một bước "nguyên tử" (JS đơn luồng ↔ khóa hàng FOR UPDATE).
    async claimSlot(scope, max) {
      if (state.stopRequested) return "stopped";
      for (const active of state.activeSlots.values()) {
        if (active === undefined) continue;
      }
      if (state.activeSlots.has(scope)) return "duplicate";
      const activeCount = state.activeSlots.size;
      if (activeCount >= max) return "at_capacity";
      state.activeSlots.set(scope, {});
      return "claimed";
    },
    async attachSlotDispatchInfo(scope, issueNumber) {
      const slot = state.activeSlots.get(scope);
      if (slot) slot.issueNumber = issueNumber;
    },
    async releaseSlot(scope) { state.activeSlots.delete(scope); },
    async createIssue(draft) {
      if (state.issueCreateFails) return { ok: false as const, status: 500, detail: "boom" };
      const number = state.nextIssueNumber++;
      state.issues.push({ number, open: true });
      void draft;
      return { ok: true as const, number, url: `https://github.com/tgtpapp/tms/issues/${number}` };
    },
    async dispatchWorkflow(issueNumber) {
      if (state.dispatchFails) return { ok: false as const, status: 422, detail: "no runner" };
      state.dispatched.push(issueNumber);
      state.activeGitHubRuns++;
      return { ok: true as const };
    },
    async closeIssue(issueNumber) {
      const issue = state.issues.find(item => item.number === issueNumber);
      if (issue) issue.open = false;
    },
    async findRunForIssue(issueNumber) {
      return state.dispatched.includes(issueNumber) ? { id: 420000 + issueNumber } : undefined;
    },
    async cancelRun(runId) { state.cancelledRuns.push(runId); },
  };
}

function freshState(overrides: Partial<FakeState> = {}): FakeState {
  return {
    stopRequested: false,
    activeSlots: new Map(),
    maxOpenCode: 1,
    issues: [],
    nextIssueNumber: 101,
    dispatched: [],
    cancelledRuns: [],
    activeGitHubRuns: 0,
    githubReadable: true,
    identityOk: true,
    issueCreateFails: false,
    dispatchFails: false,
    settingsReads: 0,
    failSettingsAfterRead: null,
    ...overrides,
  };
}

Deno.test("hai dispatch OpenCode đồng thời không vượt max_concurrent_opencode_runs (slot claim nguyên tử)", async () => {
  const state = freshState({ maxOpenCode: 1 });
  const deps = fakeDeps(state);
  const results = await Promise.all([
    dispatchOpenCodeTaskCore({ module: "SA05", prompt: VALID_PROMPT }, deps),
    dispatchOpenCodeTaskCore({ module: "SA05", prompt: "Kiểm tra giới hạn agent đồng thời trong SA05 bằng hai request song song." }, deps),
  ]);
  const accepted = results.filter(result => result.status === 202);
  const rejected = results.filter(result => result.status === 409);
  assertEquals(accepted.length, 1, "chỉ đúng một dispatch được nhận khi max=1");
  assertEquals(rejected.length, 1, "request thứ hai bị từ chối 409");
  assertEquals(state.dispatched.length, 1, "chỉ đúng một workflow được kích hoạt");
  assertEquals(state.issues.filter(issue => issue.open).length, 1, "một Issue hợp lệ còn mở");
});

Deno.test("hành vi cũ count-then-act cho phép hai dispatch vượt hạn mức (tái hiện lỗi gốc)", async () => {
  // Mô phỏng luồng CŨ: mỗi request tự đếm run GitHub (vẫn 0 vì run materialize chậm)
  // rồi tự dispatch — hai request đều "qua cửa". Test này chốt lý do phải dùng slot.
  let githubRuns = 0;
  let dispatched = 0;
  const maxOpenCode = 1;
  const legacyDispatch = async () => {
    const active = githubRuns; // đếm rồi hành động (TOCTOU)
    if (active >= maxOpenCode) return 409;
    await Promise.resolve();
    githubRuns = active + 0; // GitHub chưa kịp phản ánh run vừa dispatch
    dispatched++;
    return 202;
  };
  const statuses = await Promise.all([legacyDispatch(), legacyDispatch()]);
  assertEquals(statuses, [202, 202]);
  assertEquals(dispatched, 2, "hai dispatch cùng vượt max=1 — đúng lỗi gốc đã bị khóa lại bằng slot");
});

Deno.test("nhiệm vụ trùng (cùng module + prompt) bị chặn khi slot còn hoạt động", async () => {
  const state = freshState();
  const deps = fakeDeps(state);
  const first = await dispatchOpenCodeTaskCore({ module: "SA05", prompt: VALID_PROMPT }, deps);
  assertEquals(first.status, 202);
  const second = await dispatchOpenCodeTaskCore({ module: "SA05", prompt: `  ${VALID_PROMPT.replace(/\s+/g, " ")}  ` }, deps);
  assertEquals(second.status, 409);
  assert(String(second.body.error).includes("trùng"), "thông báo phải nói rõ nhiệm vụ trùng");
  assertEquals(state.issues.length, 1, "không tạo Issue thứ hai cho nhiệm vụ trùng");
  assertEquals(state.dispatched.length, 1);
});

Deno.test("dispatch GitHub thất bại → giải phóng slot + đóng Issue (không mồ côi)", async () => {
  const state = freshState({ dispatchFails: true });
  const deps = fakeDeps(state);
  const result = await dispatchOpenCodeTaskCore({ module: "SA05", prompt: VALID_PROMPT }, deps);
  assertEquals(result.status, 502);
  assertEquals(state.activeSlots.size, 0, "slot phải được giải phóng");
  assertEquals(state.issues[0].open, false, "Issue phải được đóng");
  assertEquals(state.dispatched.length, 0);
});

Deno.test("tạo Issue thất bại → giải phóng slot, không dispatch", async () => {
  const state = freshState({ issueCreateFails: true });
  const deps = fakeDeps(state);
  const result = await dispatchOpenCodeTaskCore({ module: "SA05", prompt: VALID_PROMPT }, deps);
  assertEquals(result.status, 502);
  assertEquals(state.activeSlots.size, 0);
  assertEquals(state.dispatched.length, 0);
});

Deno.test("Emergency Stop chen giữa claim và dispatch → không dispatch, đóng Issue, giải phóng slot", async () => {
  const state = freshState();
  const deps = fakeDeps(state);
  const originalGet = deps.getSettings;
  let reads = 0;
  deps.getSettings = async () => {
    reads++;
    if (reads >= 2) state.stopRequested = true; // Stop chen sau khi claim (flip trước lần đọc thứ 2)
    return originalGet();
  };
  const result = await dispatchOpenCodeTaskCore({ module: "SA05", prompt: VALID_PROMPT }, deps);
  assertEquals(result.status, 409);
  assertEquals(state.dispatched.length, 0, "không được dispatch khi Stop đã bật");
  assertEquals(state.issues[0].open, false, "Issue phải được đóng");
  assertEquals(state.activeSlots.size, 0, "slot phải được giải phóng");
});

Deno.test("Emergency Stop chen ngay sau dispatch → hủy run vừa kích hoạt + đóng Issue + giải phóng slot", async () => {
  const state = freshState();
  const deps = fakeDeps(state);
  const originalGet = deps.getSettings;
  let reads = 0;
  deps.getSettings = async () => {
    reads++;
    if (reads >= 3) state.stopRequested = true; // Stop chen sau khi dispatch (flip trước lần đọc thứ 3)
    return originalGet();
  };
  const result = await dispatchOpenCodeTaskCore({ module: "SA05", prompt: VALID_PROMPT }, deps);
  assertEquals(result.status, 409);
  assertEquals(state.dispatched.length, 1, "dispatch đã được GitHub nhận");
  assertEquals(state.cancelledRuns.length, 1, "run vừa kích hoạt phải bị hủy");
  assertEquals(state.issues[0].open, false);
  assertEquals(state.activeSlots.size, 0);
  assert(String(result.body.error).includes("Emergency Stop"));
});

Deno.test("không đọc được Emergency Stop NGAY TRƯỚC dispatch (null) → fail-closed: không dispatch, đóng Issue, giải phóng slot", async () => {
  const state = freshState();
  const deps = fakeDeps(state);
  let reads = 0;
  deps.getSettings = async () => {
    reads++;
    if (reads === 2) return null; // lần đọc trước dispatch lỗi/không xác minh được
    return { stop_requested: state.stopRequested, max_concurrent_opencode_runs: state.maxOpenCode };
  };
  const result = await dispatchOpenCodeTaskCore({ module: "SA05", prompt: VALID_PROMPT }, deps);
  assertEquals(result.status, 409);
  assert(String(result.body.error).includes("Không xác minh được Emergency Stop"), "phải báo fail-closed khi không xác minh được trạng thái dừng");
  assertEquals(state.dispatched.length, 0, "tuyệt đối không dispatch khi chưa xác minh được Emergency Stop");
  assertEquals(state.issues[0].open, false, "Issue phải được đóng");
  assertEquals(state.activeSlots.size, 0, "slot phải được giải phóng");
});

Deno.test("không đọc được Emergency Stop NGAY SAU dispatch (null) → hủy run vừa kích hoạt + đóng Issue + giải phóng slot", async () => {
  const state = freshState();
  const deps = fakeDeps(state);
  let reads = 0;
  deps.getSettings = async () => {
    reads++;
    if (reads === 3) return null; // lần đọc sau dispatch lỗi/không xác minh được
    return { stop_requested: state.stopRequested, max_concurrent_opencode_runs: state.maxOpenCode };
  };
  const result = await dispatchOpenCodeTaskCore({ module: "SA05", prompt: VALID_PROMPT }, deps);
  assertEquals(result.status, 409);
  assert(String(result.body.error).includes("Không xác minh được Emergency Stop"), "phải báo fail-closed khi không xác minh được trạng thái dừng");
  assertEquals(state.dispatched.length, 1, "dispatch đã được GitHub nhận");
  assertEquals(state.cancelledRuns.length, 1, "run vừa kích hoạt phải bị hủy thay vì chạy tiếp khi chưa xác minh được trạng thái dừng");
  assertEquals(state.issues[0].open, false);
  assertEquals(state.activeSlots.size, 0);
});

Deno.test("giới hạn đồng thời từ cấu hình bị ép về tối đa 3 ở server (quota không bị nới bởi giá trị DB hỏng)", async () => {
  const state = freshState({ maxOpenCode: 999 });
  const deps = fakeDeps(state);
  const prompts = [
    "Kiểm tra ép giới hạn đồng thời ở server cho nhiệm vụ SA05 số một.",
    "Kiểm tra ép giới hạn đồng thời ở server cho nhiệm vụ SA05 số hai.",
    "Kiểm tra ép giới hạn đồng thời ở server cho nhiệm vụ SA05 số ba.",
    "Kiểm tra ép giới hạn đồng thời ở server cho nhiệm vụ SA05 số bốn.",
  ];
  const results = await Promise.all(prompts.map((prompt) => dispatchOpenCodeTaskCore({ module: "SA05", prompt }, deps)));
  assertEquals(results.filter((result) => result.status === 202).length, 3, "chỉ đúng 3 dispatch được nhận dù cấu hình ghi 999");
  assertEquals(results.filter((result) => result.status === 409).length, 1);
  assertEquals(state.dispatched.length, 3);
});

Deno.test("không đọc được trạng thái GitHub → fail-closed 502, không tạo Issue, không claim", async () => {
  const state = freshState({ githubReadable: false });
  const deps = fakeDeps(state);
  const result = await dispatchOpenCodeTaskCore({ module: "SA05", prompt: VALID_PROMPT }, deps);
  assertEquals(result.status, 502);
  assertEquals(state.issues.length, 0);
  assertEquals(state.activeSlots.size, 0, "chưa claim slot nào");
});

Deno.test("danh tính token sai → từ chối trước khi claim slot hoặc tạo Issue", async () => {
  const state = freshState({ identityOk: false });
  const deps = fakeDeps(state);
  const result = await dispatchOpenCodeTaskCore({ module: "SA05", prompt: VALID_PROMPT }, deps);
  assertEquals(result.status, 502);
  assert(String(result.body.error).includes("danh tính"), "thông báo danh tính phải rõ ràng");
  assertEquals(state.issues.length, 0);
  assertEquals(state.activeSlots.size, 0);
});

Deno.test("scope chuẩn hóa: cùng nội dung khác khoảng trắng là một; khác nội dung là hai", async () => {
  const a = await normalizeOpenCodeTaskScope("SA05", "  Kiểm tra   slot  ");
  const b = await normalizeOpenCodeTaskScope("SA05", "Kiểm tra slot");
  const c = await normalizeOpenCodeTaskScope("SA05", "Kiểm tra slot khác hoàn toàn");
  assertEquals(a, b);
  assert(a !== c);
  assertEquals(normalizeBranchScope(" ai/self-heal-x "), "ai/self-heal-x");
});

Deno.test("slot TTL và quyết định sweep: stale, no-run, worker-not-active, run terminal", () => {
  const now = Date.parse("2027-01-15T10:00:00Z");
  const slots: ActiveSlotView[] = [
    { kind: "opencode", scope: "s-stale", issue_number: 1, claimed_at: new Date(now - (SLOT_TTL_MINUTES + 5) * 60_000).toISOString() },
    { kind: "opencode", scope: "s-success", issue_number: 2, claimed_at: new Date(now - 10 * 60_000).toISOString() },
    { kind: "opencode", scope: "s-running", issue_number: 3, claimed_at: new Date(now - 10 * 60_000).toISOString() },
    { kind: "opencode", scope: "s-norun-fresh", issue_number: 4, claimed_at: new Date(now - 5 * 60_000).toISOString() },
    { kind: "opencode", scope: "s-norun-stale", issue_number: 5, claimed_at: new Date(now - (SLOT_NO_RUN_GRACE_MINUTES + 2) * 60_000).toISOString() },
    { kind: "branch", scope: "ai/active-branch", claimed_at: new Date(now - 20 * 60_000).toISOString() },
    { kind: "branch", scope: "ai/dead-branch", claimed_at: new Date(now - 20 * 60_000).toISOString() },
    { kind: "branch", scope: "ai/fresh-branch", claimed_at: new Date(now - 5 * 60_000).toISOString() },
  ];
  const opencodeRuns = [
    { id: 1, display_title: "TMS AI Code Agent · 2", status: "completed", conclusion: "success", created_at: "2027-01-15T09:55:00Z" },
    { id: 2, display_title: "TMS AI Code Agent · 3", status: "in_progress", conclusion: null, created_at: "2027-01-15T09:56:00Z" },
  ];
  const decisions = decideSlotReleases({
    slots,
    opencodeRuns,
    activeBranchNames: new Set(["ai/active-branch"]),
    nowMs: now,
  });
  const byScope = Object.fromEntries(decisions.map(item => [item.scope, item.reason]));
  assertEquals(byScope["s-stale"], "stale_ttl");
  assertEquals(byScope["s-success"], "run_success");
  assertEquals(byScope["s-running"], undefined, "run đang chạy phải giữ slot");
  assertEquals(byScope["s-norun-fresh"], undefined, "chưa quá hạn trễ phải giữ slot");
  assertEquals(byScope["s-norun-stale"], "no_run_materialized");
  assertEquals(byScope["ai/active-branch"], undefined, "worker còn chạy phải giữ slot");
  assertEquals(byScope["ai/dead-branch"], "worker_not_active");
  assertEquals(byScope["ai/fresh-branch"], undefined, "nhánh mới claim chưa quá hạn trễ");
  assert(isStaleSlot(new Date(now - (SLOT_TTL_MINUTES * 60 + 1) * 1000).toISOString(), now));
  assert(!isStaleSlot(new Date(now - 30 * 60_000).toISOString(), now));
});

Deno.test("slot sweep: malformed claimed_at must not release a slot while its worker is still active", () => {
  const now = Date.parse("2027-01-15T10:00:00Z");
  const decisions = decideSlotReleases({
    slots: [
      { kind: "opencode", scope: "s-opencode-active", issue_number: 42, claimed_at: "not-a-date" },
      { kind: "branch", scope: "ai/branch-active", claimed_at: "not-a-date" },
      { kind: "opencode", scope: "s-opencode-dead", issue_number: 43, claimed_at: "not-a-date" },
      { kind: "branch", scope: "ai/branch-dead", claimed_at: "not-a-date" },
    ],
    opencodeRuns: [
      { id: 42, display_title: "TMS AI Code Agent · 42", status: "in_progress", conclusion: null, created_at: "2027-01-15T09:59:00Z" },
    ],
    activeBranchNames: new Set(["ai/branch-active"]),
    opencodeRunsReadable: true,
    nowMs: now,
  });
  const byScope = Object.fromEntries(decisions.map(item => [item.scope, item.reason]));
  assertEquals(byScope["s-opencode-active"], undefined, "run OpenCode còn chạy phải giữ slot dù timestamp hỏng");
  assertEquals(byScope["ai/branch-active"], undefined, "worker nhánh còn chạy phải giữ slot dù timestamp hỏng");
  assertEquals(byScope["s-opencode-dead"], "stale_ttl");
  assertEquals(byScope["ai/branch-dead"], "stale_ttl");
  const unreadable = decideSlotReleases({
    slots: [{ kind: "opencode", scope: "s-unknown", issue_number: 44, claimed_at: "not-a-date" }],
    opencodeRuns: [], activeBranchNames: new Set(), opencodeRunsReadable: false, nowMs: now,
  });
  assertEquals(unreadable, [], "timestamp hỏng + GitHub unreadable không đủ bằng chứng để thu hồi slot");
});

Deno.test("slot sweep: GitHub unreadable keeps no-run opencode slots; TTL still releases (regression §30)", () => {
  const now = Date.parse("2027-01-15T10:00:00Z");
  const decisions = decideSlotReleases({
    slots: [
      { kind: "opencode", scope: "s-norun-old", issue_number: 9, claimed_at: new Date(now - 30 * 60_000).toISOString() },
      { kind: "opencode", scope: "s-stale", issue_number: 10, claimed_at: new Date(now - (SLOT_TTL_MINUTES + 5) * 60_000).toISOString() },
    ],
    opencodeRuns: [],
    activeBranchNames: new Set<string>(),
    opencodeRunsReadable: false,
    nowMs: now,
  });
  const byScope = Object.fromEntries(decisions.map(item => [item.scope, item.reason]));
  assertEquals(byScope["s-norun-old"], undefined, "không đọc được GitHub thì không được kết luận no_run");
  assertEquals(byScope["s-stale"], "stale_ttl");
});

Deno.test("slot sweep: run with invalid created_at does not win over dated run (NaN guard parity)", () => {
  const now = Date.parse("2027-01-15T10:00:00Z");
  const decisions = decideSlotReleases({
    slots: [{ kind: "opencode", scope: "s-42", issue_number: 42, claimed_at: new Date(now - 5 * 60_000).toISOString() }],
    opencodeRuns: [
      { id: 1, display_title: "TMS AI Code Agent · 42", status: "completed", conclusion: "success", created_at: "không-phải-ngày" },
      { id: 2, display_title: "TMS AI Code Agent · 42", status: "completed", conclusion: "failure", created_at: "2027-01-15T09:55:00Z" },
    ],
    activeBranchNames: new Set<string>(),
    nowMs: now,
  });
  assertEquals(decisions, [{ kind: "opencode", scope: "s-42", reason: "run_failure" }]);
});

Deno.test("bằng chứng dừng khẩn cấp: verified_clear chỉ khi không còn run + không còn slot", () => {
  const clear = summarizeStopEvidence({
    stopRequested: true,
    workflowStates: [
      { workflow: "tms-self-heal-worker.yml", activeRunIds: [], cancelledRunIds: [11], cancelFailedRunIds: [] },
      { workflow: "opencode-issue-agent.yml", activeRunIds: [], cancelledRunIds: [22], cancelFailedRunIds: [] },
    ],
    activeSlotCount: { branch: 0, opencode: 0 },
  });
  assertEquals(clear.verified_clear, true);
  assertEquals(clear.cancelled_runs, [11, 22]);
  const notClear = summarizeStopEvidence({
    stopRequested: true,
    workflowStates: [
      { workflow: "tms-self-heal-worker.yml", activeRunIds: [33], cancelledRunIds: [], cancelFailedRunIds: [44] },
    ],
    activeSlotCount: { branch: 1, opencode: 0 },
  });
  assertEquals(notClear.verified_clear, false);
  assertEquals(notClear.remaining_active_runs, [{ workflow: "tms-self-heal-worker.yml", run_id: 33 }]);
});

Deno.test("checkpoint: adopt đúng commit+depth trong cửa sổ; skip tệp đã quét; hợp nhất tiến độ", () => {
  const now = Date.parse("2027-01-15T10:00:00Z");
  assert(canAdoptCheckpoint(
    { commit_sha: "a".repeat(40), depth: "deep", status: "partial", updated_at: new Date(now - 60_000).toISOString() },
    "a".repeat(40), "deep", now,
  ));
  assert(!canAdoptCheckpoint(
    { commit_sha: "b".repeat(40), depth: "deep", status: "partial", updated_at: new Date(now - 60_000).toISOString() },
    "a".repeat(40), "deep", now,
  ), "khác commit không được adopt");
  assert(!canAdoptCheckpoint(
    { commit_sha: "a".repeat(40), depth: "deep", status: "complete", updated_at: new Date(now - 60_000).toISOString() },
    "a".repeat(40), "deep", now,
  ), "checkpoint hoàn tất không cần adopt");
  assert(!canAdoptCheckpoint(
    { commit_sha: "a".repeat(40), depth: "deep", status: "partial", updated_at: new Date(now - 25 * 60 * 60 * 1000).toISOString() },
    "a".repeat(40), "deep", now,
  ), "checkpoint quá 24h không được adopt");

  const files = [{ path: "a.ts" }, { path: "b.ts" }, { path: "c.ts" }];
  assertEquals(filterRemainingFiles(files, new Set(["a.ts"])).map(file => file.path), ["b.ts", "c.ts"]);

  const merged = mergeCheckpointProgress({
    previousProcessed: ["a.ts"],
    previousFailed: ["b.ts"],
    previousFindings: [{ id: "f1" }, { id: "f2" }],
    newlyProcessed: ["b.ts"],
    newlyFailed: ["c.ts"],
    newFindings: [{ id: "f2" }, { id: "f3" }],
  });
  assertEquals(merged.processed, ["a.ts", "b.ts"]);
  assertEquals(merged.failed, ["c.ts"], "tệp retry thành công phải rời danh sách lỗi");
  assertEquals(merged.findings.map(finding => finding.id), ["f1", "f2", "f3"], "phát hiện khử trùng lặp theo id");

  assertEquals(shouldPersistProgress(SCAN_PERSIST_EVERY), true);
  assertEquals(shouldPersistProgress(SCAN_PERSIST_EVERY + 1), false);
  assertEquals(shouldPersistProgress(0), false);
});

Deno.test("finalizeScanOutcome: phân biệt hoàn tất / một phần / thất bại / bị hủy; không xác nhận hoàn tất khi thiếu phạm vi", () => {
  const base = {
    eligibleFiles: 10, processedSuccessful: 10, failedPaths: 0,
    selectionTruncated: false, treeTruncated: false, unownedSourceFiles: 0, oversizedSourceFiles: 0,
    blockingFindings: false, stopRequested: false, deadlineReached: false, hardError: false,
  };
  assertEquals(finalizeScanOutcome(base).complete, true);
  assertEquals(finalizeScanOutcome(base).checkpointStatus, "complete");
  assertEquals(finalizeScanOutcome(base).scanState, "no_blocking_findings");
  assertEquals(finalizeScanOutcome({ ...base, blockingFindings: true }).scanState, "issues_found");

  const partial = finalizeScanOutcome({ ...base, processedSuccessful: 6, deadlineReached: true });
  assertEquals(partial.complete, false, "quét dở không được tuyên bố hoàn tất");
  assertEquals(partial.checkpointStatus, "partial");
  assertEquals(partial.scanState, "partial");
  assertEquals(partial.runStatus, "failure");

  assertEquals(finalizeScanOutcome({ ...base, processedSuccessful: 9, failedPaths: 1 }).complete, false, "còn tệp đọc lỗi thì chưa đủ phạm vi");
  assertEquals(finalizeScanOutcome({ ...base, selectionTruncated: true }).complete, false);
  assertEquals(finalizeScanOutcome({ ...base, unownedSourceFiles: 1 }).complete, false);
  assertEquals(finalizeScanOutcome({ ...base, treeTruncated: true }).complete, false);

  const cancelled = finalizeScanOutcome({ ...base, stopRequested: true });
  assertEquals(cancelled.checkpointStatus, "cancelled");
  assertEquals(cancelled.runStatus, "cancelled");

  const failed = finalizeScanOutcome({ ...base, hardError: true });
  assertEquals(failed.checkpointStatus, "failed");
  assertEquals(failed.scanState, "failed");
  assertEquals(failed.runStatus, "failure");
});

Deno.test("tự tiếp tục quét: chưa đủ coverage thì tiếp tục; rào cản cố định/giới hạn lượt/tạm dừng/hủy thì dừng đúng trạng thái", () => {
  const base = {
    complete: false, checkpointStatus: "partial" as const, paused: false,
    stopped: false, permanentBlocker: false, invocationsUsed: 1,
  };
  assertEquals(decideScanContinuation(base), { resumable: true, action: "continue" });
  assertEquals(decideScanContinuation({ ...base, invocationsUsed: MAX_SCAN_INVOCATIONS }).action, "terminal_partial");
  assertEquals(decideScanContinuation({ ...base, invocationsUsed: MAX_SCAN_INVOCATIONS }).resumable, false);
  assertEquals(decideScanContinuation({ ...base, permanentBlocker: true }).action, "terminal_partial");
  assertEquals(decideScanContinuation({ ...base, paused: true }).action, "paused");
  assertEquals(decideScanContinuation({ ...base, paused: true }).resumable, false);
  assertEquals(decideScanContinuation({ ...base, complete: true, checkpointStatus: "complete" }).action, "complete");
  assertEquals(decideScanContinuation({ ...base, stopped: true }).action, "cancelled");
  assertEquals(decideScanContinuation({ ...base, checkpointStatus: "cancelled" }).action, "cancelled");
  assertEquals(decideScanContinuation({ ...base, checkpointStatus: "failed" }).action, "failed");
});

Deno.test("lý do chưa đủ phạm vi + rào cản cố định + checkpoint failed vẫn adopt được để resume", () => {
  assertEquals(collectIncompleteReasons({
    deadlineReached: true, failedPaths: 2, selectionTruncated: false, treeTruncated: false,
    unownedSourceFiles: 0, oversizedSourceFiles: 0, paused: false, attemptsExhausted: false, stopRequested: false,
  }), ["deadline_reached", "file_read_failures"]);
  assertEquals(collectIncompleteReasons({
    deadlineReached: false, failedPaths: 0, selectionTruncated: true, treeTruncated: true,
    unownedSourceFiles: 3, oversizedSourceFiles: 1, paused: true, attemptsExhausted: true, stopRequested: true,
  }), ["selection_truncated", "tree_truncated", "unowned_source_files", "oversized_source_files", "paused", "attempts_exhausted", "stopped"]);
  assertEquals(collectIncompleteReasons({
    deadlineReached: false, failedPaths: 0, selectionTruncated: false, treeTruncated: false,
    unownedSourceFiles: 0, oversizedSourceFiles: 0, paused: false, attemptsExhausted: false, stopRequested: false,
  }), []);
  assert(hasPermanentCoverageBlocker({ selectionTruncated: false, treeTruncated: false, unownedSourceFiles: 1, oversizedSourceFiles: 0 }));
  assert(hasPermanentCoverageBlocker({ selectionTruncated: true, treeTruncated: false, unownedSourceFiles: 0, oversizedSourceFiles: 0 }));
  assert(!hasPermanentCoverageBlocker({ selectionTruncated: false, treeTruncated: false, unownedSourceFiles: 0, oversizedSourceFiles: 0 }),
    "lỗi đọc tệp tạm thời không phải rào cản cố định — lượt sau retry được");

  const now = Date.parse("2027-01-15T10:00:00Z");
  assert(canAdoptCheckpoint(
    { commit_sha: "a".repeat(40), depth: "deep", status: "failed", updated_at: new Date(now - 60_000).toISOString() },
    "a".repeat(40), "deep", now,
  ), "checkpoint failed còn tiến độ phải resume được thay vì quét lại từ đầu");
  assert(!canAdoptCheckpoint(
    { commit_sha: "a".repeat(40), depth: "deep", status: "cancelled", updated_at: new Date(now - 60_000).toISOString() },
    "a".repeat(40), "deep", now,
  ), "checkpoint cancelled không được hồi sinh");
});

Deno.test("lease quét: còn hạn thì tiến trình khác phải chờ, hết hạn/mất lease thì nhận quyền", () => {
  const now = Date.parse("2027-01-15T10:00:00Z");
  assert(scanLeaseActive({ expiresAtMs: now + 1000 }, now));
  assert(!scanLeaseActive({ expiresAtMs: now - 1000 }, now), "lease hết hạn không còn chặn lượt sau");
  assert(!scanLeaseActive(null, now));
  assertEquals(scanLeaseRetryAfterMs({ expiresAtMs: now + 5000 }, now), 5000);
  assertEquals(scanLeaseRetryAfterMs({ expiresAtMs: now - 5000 }, now), 0);
  assertEquals(scanLeaseRetryAfterMs(null, now), 0);
});
