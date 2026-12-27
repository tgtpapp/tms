import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const selfHeal = readFileSync(".github/workflows/tms-main-self-heal.yml", "utf8");
const selfHealEdge = readFileSync("supabase/functions/platform-self-heal/index.ts", "utf8");
const autoRepair = readFileSync(".github/workflows/tms-ai-auto-repair.yml", "utf8");

function jobBlock(name, nextJob) {
  const start = ci.indexOf("\n  " + name + ":");
  assert.notEqual(start, -1, `missing job ${name}`);
  const end = nextJob ? ci.indexOf("\n  " + nextJob + ":", start + 1) : ci.length;
  assert.notEqual(end, -1, `missing following job ${nextJob}`);
  return ci.slice(start, end);
}

test("module-only tenant deploy accepts skipped Shared regression only behind ci-gate", () => {
  const block = jobBlock("web-fast", null);
  assert.match(block, /always\(\) && github\.event_name == 'workflow_dispatch'/);
  assert.match(block, /needs\.ci-gate\.result == 'success'/);
  assert.match(block, /needs\.test\.result == 'success' \|\| needs\.test\.result == 'skipped'/);
});

test("module-only Super Admin deploy accepts skipped Shared regression only behind ci-gate", () => {
  const block = jobBlock("admin-deploy", "web");
  assert.match(block, /always\(\) && github\.event_name == 'workflow_dispatch'/);
  assert.match(block, /needs\.ci-gate\.result == 'success'/);
  assert.match(block, /needs\.test\.result == 'success' \|\| needs\.test\.result == 'skipped'/);
});

test("a skipped Shared regression is accepted only when the aggregate gate validates its scope", () => {
  const gate = jobBlock("ci-gate", "test");
  assert.match(gate, /TEST_RESULT.*success.*skipped/s);
  assert.match(gate, /FULL\/shared regression không PASS|Full\/shared regression không PASS/);
  const sharedRequired = ({ core, database, integration, sharedCi, e2e, backend, unknown }) =>
    [core, database, integration, sharedCi, e2e, backend, unknown].some(Boolean);
  const gateAccepts = (result, scope) =>
    sharedRequired(scope) ? result === "success" : result === "success" || result === "skipped";
  assert.equal(gateAccepts("skipped", { core:false, database:false, integration:false, sharedCi:false, e2e:false, backend:false, unknown:false }), true);
  assert.equal(gateAccepts("skipped", { core:true, database:false, integration:false, sharedCi:false, e2e:false, backend:false, unknown:false }), false);
  assert.equal(gateAccepts("failure", { core:false, database:false, integration:false, sharedCi:false, e2e:false, backend:false, unknown:false }), false);
});

test("tenant deploys fail closed when the Cloudflare token is missing", () => {
  const web = jobBlock("web", "web-fast");
  const fast = jobBlock("web-fast", null);
  for (const block of [web, fast]) {
    assert.match(block, /Thiếu secret CLOUDFLARE_API_TOKEN/);
    assert.match(block, /exit 1/);
    assert.doesNotMatch(block, /ok=false.*exit 0/);
  }
});

test("both TMS tenant deploy paths verify the production commit and hostname", () => {
  const web = jobBlock("web", "web-fast");
  const fast = jobBlock("web-fast", null);
  for (const block of [web, fast]) {
    assert.match(block, /deployment_trigger/);
    assert.match(block, /metadata\.get\("commit_hash"\)/);
    assert.match(block, /environment == "production"/);
    assert.match(block, /status == "success"/);
    assert.match(block, /https:\/\/thinhphat\.pages\.dev\//);
    assert.match(block, /<title>TMS<\/title>/);
  }
});

test("stale self-heal runs stop before OIDC, log collection, or OpenCode", () => {
  assert.match(selfHeal, /id: main_guard[\s\S]*current=false[\s\S]*current=true/);
  assert.ok(selfHeal.indexOf("id: main_guard") < selfHeal.indexOf("- name: Exchange GitHub OIDC token with OpenCode"), "main guard must run before OIDC token exchange");
  for (const name of [
    "Exchange GitHub OIDC token with OpenCode",
    "Configure OpenCode OIDC provider credential",
    "Thu thập log và artifacts của CI thất bại",
    "Cài OpenCode CLI",
    "AI phân tích và tự sửa theo vòng lặp",
    "Kiểm tra phạm vi, commit và tạo Draft PR sửa lỗi riêng",
  ]) {
    const marker = `- name: ${name}`;
    const at = selfHeal.indexOf(marker);
    assert.notEqual(at, -1, `missing step ${name}`);
    const stepHeader = selfHeal.slice(at, at + 240);
    assert.match(stepHeader, /if: steps\.main_guard\.outputs\.current == 'true'/);
  }
});

test("auto-repair checks out the immutable failed SHA rather than a moving branch", () => {
  const marker = "- name: Checkout exact failed PR head";
  const at = autoRepair.indexOf(marker);
  assert.notEqual(at, -1, "missing exact failed-head checkout step");
  const next = autoRepair.indexOf("\n      - name:", at + marker.length);
  const step = autoRepair.slice(at, next === -1 ? autoRepair.length : next);
  assert.ok(step.includes("ref: ${{ github.event.workflow_run.head_sha }}"), "checkout must pin the failed immutable SHA");
  assert.ok(!step.includes("ref: ${{ github.event.workflow_run.head_branch }}"), "checkout must not follow a moving branch");
});
test("auto-repair skips OIDC exchange and provider setup when retry budget disables repair", () => {
  for (const name of [
    "Exchange GitHub OIDC token with OpenCode",
    "Configure OpenCode OIDC provider credential",
  ]) {
    const marker = `- name: ${name}`;
    const at = autoRepair.indexOf(marker);
    assert.notEqual(at, -1, `missing step ${name}`);
    const stepHeader = autoRepair.slice(at, at + 240);
    assert.ok(
      stepHeader.includes("if: steps.target.outputs.repair == 'true'"),
      `step ${name} must be guarded by the repair decision`,
    );
  }
  assert.ok(autoRepair.includes("if (( attempts >= 8 )); then"), "retry exhaustion branch must remain explicit");
  assert.ok(autoRepair.includes('echo "repair=false" >> "$GITHUB_OUTPUT"'), "retry exhaustion must disable repair");
  assert.ok(
    autoRepair.indexOf('echo "repair=false"') < autoRepair.indexOf("- name: Exchange GitHub OIDC token with OpenCode"),
    "retry budget must be decided before any OIDC exchange",
  );
});

test("main self-heal enforces Emergency Stop before credentials, agent execution and Draft PR publication", () => {
  const gates = [
    "Emergency Stop gate before OpenCode credential exchange",
    "Emergency Stop recheck immediately before AI repair",
    "Emergency Stop recheck immediately before publishing Draft PR",
  ];
  const positions = gates.map(name => {
    const at = selfHeal.indexOf(`- name: ${name}`);
    assert.notEqual(at, -1, `missing ${name}`);
    const nextStep = selfHeal.indexOf("\n      - name:", at + 10);
    const step = selfHeal.slice(at, nextStep < 0 ? selfHeal.length : nextStep);
    assert.match(step, /main_worker_claim/);
    assert.match(step, /claimed == true/);
    return at;
  });
  assert.ok(positions[0] < selfHeal.indexOf("- name: Exchange GitHub OIDC token with OpenCode"));
  assert.ok(positions[1] < selfHeal.indexOf("- name: AI phân tích và tự sửa theo vòng lặp"));
  assert.ok(positions[2] < selfHeal.indexOf("- name: Kiểm tra phạm vi, commit và tạo Draft PR sửa lỗi riêng"));
  assert.match(selfHealEdge, /action === "main_worker_claim_v2"/);
  assert.match(selfHealEdge, /isTrustedMainSelfHealWorker\(oidcToken\)/);
  assert.match(selfHealEdge, /select\("enabled,stop_requested"\)/);
  assert.match(selfHealEdge, /settingsError \|\| !settings/);
  assert.match(selfHealEdge, /settings\.stop_requested/);
  assert.match(selfHealEdge, /settings\.enabled/);
  assert.ok(selfHealEdge.includes('workflow_ref === "tgtpapp/tms/.github/workflows/tms-main-self-heal.yml@refs/heads/main"'));
});

test("main self-heal accepts only a completed failed CI run for the exact main SHA and repository", () => {
  assert.ok(selfHeal.includes('repos/$GITHUB_REPOSITORY/actions/runs/$RUN_ID'), "must fetch the source CI run by immutable run ID");
  assert.ok(selfHeal.includes('run.get("path") == ".github/workflows/ci.yml"'), "source must be the canonical CI workflow");
  assert.ok(selfHeal.includes('run.get("status") == "completed"'), "source run must be completed");
  assert.ok(selfHeal.includes('run.get("conclusion") in {"failure", "timed_out", "startup_failure"}'), "source run must have failed");
  assert.ok(selfHeal.includes('run.get("event") in {"push", "workflow_dispatch"}'), "source event must be eligible");
  assert.ok(selfHeal.includes('run.get("head_branch") == "main"'), "source branch must be main");
  assert.ok(selfHeal.includes('run.get("head_sha") == expected_sha'), "source SHA must match the requested failed commit");
  assert.ok(selfHeal.includes('(run.get("repository") or {}).get("full_name") == repository'), "source repository must match");
  assert.ok(selfHeal.includes('(run.get("head_repository") or {}).get("full_name") == repository'), "head repository must match");
  assert.ok(selfHeal.includes('[[ "$RUN_ID" =~ ^[0-9]+$ ]]'), "run ID must be validated");
  assert.ok(selfHeal.includes('[[ "$EXPECTED_SHA" =~ ^[0-9a-f]{40}$ ]]'), "SHA must be validated");
  assert.ok(selfHeal.includes('[[ "$REPAIR_ID" =~ ^ci-[0-9a-f]{20}$ ]]'), "fingerprint must be validated");
  assert.ok(selfHeal.indexOf("source-ci-run.json") < selfHeal.indexOf("- name: Exchange GitHub OIDC token with OpenCode"), "source run must be validated before OIDC exchange");
});


test("PR auto-repair resumes on dispatched CI and resolves the exact open PR by branch and SHA", () => {
  assert.match(autoRepair, /github\.event\.workflow_run\.event == 'pull_request' \|\| github\.event\.workflow_run\.event == 'workflow_dispatch'/);
  assert.ok(autoRepair.includes('repos/$GITHUB_REPOSITORY/actions/runs/$RUN_ID'), "must validate the immutable source CI run");
  assert.ok(autoRepair.includes('run.get("path") == ".github/workflows/ci.yml"'), "only canonical CI failures are eligible");
  assert.ok(autoRepair.includes('run.get("conclusion") in {"failure", "timed_out", "startup_failure"}'), "source CI must actually have failed");
  assert.ok(autoRepair.includes('run.get("head_sha") == sha'), "source SHA must match exactly");
  assert.ok(autoRepair.includes('run.get("head_branch") == branch'), "source branch must match exactly");
  assert.ok(autoRepair.includes('head="$GITHUB_REPOSITORY_OWNER:$HEAD_BRANCH"'), "dispatched CI must resolve its PR from the branch when pull_requests metadata is absent");
  assert.ok(autoRepair.includes('pr.get("head", {}).get("sha") == sha'), "resolved PR head must still match the failed SHA");
  assert.ok(autoRepair.includes('echo "pr_number=$PR_NUMBER" >> "$GITHUB_OUTPUT"'), "resolved PR number must be exported for subsequent steps");
  assert.ok(!autoRepair.includes('github.event.workflow_run.pull_requests[0].number'), "later workflow_dispatch runs must not depend on missing pull_requests metadata");
  assert.ok(autoRepair.includes("attempts >= 8"), "PR retry budget must remain bounded at eight attempts");
  assert.ok(autoRepair.includes('echo "repair=false" >> "$GITHUB_OUTPUT"'), "ineligible or ambiguous branches must skip cleanly rather than fail the recovery workflow");
  assert.ok(autoRepair.includes("Không có đúng một PR nội bộ được phép"), "the skip path must be explicit and auditable");
  // Every user-facing statement of the budget (start-of-repair comment,
  // exhaustion notice, final comment) must equal the enforced limit, not
  // just one hard-coded sentence that can drift from the actual gate.
  const enforcedPrBudget = autoRepair.match(/attempts >= (\d+)/)?.[1];
  assert.ok(enforcedPrBudget, "enforced PR retry budget must be explicit");
  const reportedPrBudgets = [...autoRepair.matchAll(/(?:tối đa|hết|đã tự sửa)\s+(\d+)\s+(?:chu kỳ|lượt)/gi)].map((match) => match[1]);
  assert.ok(reportedPrBudgets.length >= 2, "auto-repair must report its retry budget when starting and when exhausted");
  assert.ok(
    reportedPrBudgets.every((value) => value === enforcedPrBudget),
    `user-facing retry report must match the enforced budget ${enforcedPrBudget}, got ${reportedPrBudgets.join(", ")}`,
  );
  assert.ok(autoRepair.includes(`Tối đa ${enforcedPrBudget} lượt tự sửa cho PR`), "final PR comment must state the enforced retry budget");
});

test("failed main push CI automatically dispatches the bounded main self-heal workflow", () => {
  const intake = readFileSync(".github/workflows/ci-auto-repair.yml", "utf8");
  assert.match(intake, /workflow_run:\s+workflows: \["CI"\]/);
  assert.match(intake, /branches: \[main\]/);
  assert.match(intake, /github\.event\.workflow_run\.event == 'push'/);
  assert.ok(intake.includes("actions/workflows/tms-main-self-heal.yml/dispatches"), "main CI intake must dispatch the dedicated main worker");
  assert.ok(intake.includes('--name ci-source-baseline'), "main repair must use the immutable CI baseline artifact");
  assert.ok(intake.includes('git diff --name-only "$base_sha" "$HEAD_SHA"'), "main repair must classify the original source diff");
  assert.ok(intake.includes('run.get("head_sha") == sha') === false, "main intake must not use PR-only metadata");
  assert.ok(intake.includes('"repair_id": os.environ["REPAIR_ID"]'), "dispatch must bind the normalized failure fingerprint");
  assert.ok(intake.includes('current" != "$HEAD_SHA"'), "stale main failures must stop before dispatch");
});

test("PR self-repair is limited to an exact open same-repository PR and guarded by SA05", () => {
  assert.ok(autoRepair.includes('and branch != "main"'), "main itself must use the dedicated main worker");
  assert.ok(autoRepair.includes('pr.get("head", {}).get("sha") == sha'), "repair must match the exact failed PR SHA");
  assert.ok(autoRepair.includes('"action":"ci_worker_claim"'), "PR worker must claim SA05 permission before running");
  assert.equal((autoRepair.match(/ci_worker_claim/g) || []).length >= 2, true, "SA05 Emergency Stop must be checked before OpenCode and before publishing");
  assert.ok(selfHealEdge.includes('action === "ci_worker_claim"'), "Edge Function must expose the guarded CI worker claim");
  assert.ok(selfHealEdge.includes('isTrustedCiAutoRepairWorker(oidcToken)'), "Edge Function must verify the exact auto-repair workflow OIDC identity");
  assert.ok(selfHealEdge.includes('workflow_ref === "tgtpapp/tms/.github/workflows/tms-ai-auto-repair.yml@refs/heads/main"'));
  assert.match(selfHealEdge, /settings\.enabled/);
  assert.match(selfHealEdge, /settings\.stop_requested/);
});

test("main retry budget paginates the complete commit history", () => {
  const intake = readFileSync(".github/workflows/ci-auto-repair.yml", "utf8");
  assert.match(intake, /gh api --paginate --slurp "repos\/\$GITHUB_REPOSITORY\/commits\?sha=main&per_page=100"/);
  assert.match(intake, /commits = \[item for page in pages for item in page\]/);
  const enforcedMainBudget = intake.match(/count >= (\d+)/)?.[1];
  assert.ok(enforcedMainBudget, "enforced main retry budget must be explicit");
  const reportedMainBudgets = [...intake.matchAll(/(?:tối đa|hết|đã tự sửa)\s+(\d+)\s+(?:chu kỳ|lượt)/gi)].map((match) => match[1]);
  assert.ok(reportedMainBudgets.length >= 1, "main intake must report its retry budget when exhausted");
  assert.ok(
    reportedMainBudgets.every((value) => value === enforcedMainBudget),
    `user-facing main retry report must match the enforced budget ${enforcedMainBudget}, got ${reportedMainBudgets.join(", ")}`,
  );
});

test("repair orchestrators queue by repair identity and recheck exact SHA before publishing", () => {
  const intake = readFileSync(".github/workflows/ci-auto-repair.yml", "utf8");
  const worker = readFileSync(".github/workflows/tms-self-heal-worker.yml", "utf8");
  // Each orchestrator serializes on its own repair identity; a queued run
  // revalidates its exact SHA/PR instead of being silently cancelled.
  assert.ok(autoRepair.includes("group: tms-ai-auto-repair-${{ github.event.workflow_run.head_branch }}"), "PR repair must queue per head branch");
  assert.ok(selfHeal.includes("group: tms-main-self-heal-${{ inputs.repair_id }}"), "main repair must queue per failure fingerprint");
  assert.ok(intake.includes("group: tms-ci-repair-intake-${{ github.event.workflow_run.id }}"), "main intake must queue per source CI run");
  assert.ok(worker.includes("group: tms-self-heal-${{ inputs.source_branch }}"), "branch worker must queue per source branch");
  for (const workflow of [autoRepair, selfHeal, intake, worker]) {
    assert.match(workflow, /cancel-in-progress: false/, "queued repairs must revalidate exact SHA/PR, not be cancelled silently");
  }
  // Publish-time guards: PR repair refuses a moved source branch, and main
  // repair refuses to overwrite an existing repair branch/PR for the same run.
  assert.ok(autoRepair.includes('if [[ "$remote_sha" != "$HEAD_SHA" ]]'), "PR repair must recheck the exact source SHA before pushing");
  assert.ok(selfHeal.includes('repair_branch="opencode/task-515-self-heal-${RUN_ID}"'), "main repair branch must stay keyed to the source CI run");
  assert.ok(selfHeal.includes("existing_pr="), "main repair must dedupe an existing Draft PR for the same repair branch");
});

test("both OpenCode repair agents explicitly exclude M07", () => {
  for (const workflow of [selfHeal, autoRepair]) {
    assert.match(workflow, /M07/);
    assert.match(workflow, /BLOCKED_M07/);
    assert.ok(workflow.includes("web/src/screens/Users.tsx"), "manifest-owned M07 paths must be explicitly guarded");
    assert.match(workflow, /M07 is explicitly out of scope while OpenCode is active/);
  }
});

test("OpenCode read/edit permissions and patch validation block every manifest-owned M07 path", () => {
  const manifest = JSON.parse(readFileSync(".github/module-ownership.json", "utf8"));
  const blocked = [...new Set(manifest.rules.filter((rule) => rule.scope === "M07").flatMap((rule) => rule.paths))];
  assert.ok(blocked.length > 0, "M07 ownership manifest must define protected paths");
  for (const workflow of [selfHeal, autoRepair]) {
    for (const path of blocked) {
      assert.ok(workflow.includes(`"action": "read", "resource": "${path}", "effect": "deny"`), `missing M07 read deny: ${path}`);
      assert.ok(workflow.includes(`"action": "edit", "resource": "${path}", "effect": "deny"`), `missing M07 edit deny: ${path}`);
      assert.ok(workflow.includes(path), `missing M07 patch validation path: ${path}`);
    }
  }
});

test("main self-heal binds retry fingerprint to the canonical failed CI log before OIDC", () => {
  const validation = selfHeal.indexOf("source-ci-failed.log");
  const oidc = selfHeal.indexOf("Exchange GitHub OIDC token with OpenCode");
  assert.ok(validation >= 0 && oidc > validation, "fingerprint validation must happen before OIDC");
  assert.match(selfHeal, /repair_id does not match the source CI failure fingerprint/);
  assert.match(selfHeal, /hashlib\.sha256\(raw\.encode\(\)\)\.hexdigest\(\)\[:20\]/);
});

test("Shared CI-only changes do not run unrelated app unit suites or Edge checks", () => {
  const unitStep = ci.match(/- name: Unit tests toàn bộ cho Shared Core \/ Shared CI\s+if: ([^\n]+)/);
  assert.ok(unitStep, "shared unit test step must remain explicit");
  assert.match(unitStep[1], /shared_core == 'true'/);
  assert.doesNotMatch(unitStep[1], /shared_ci/);
  const denoSetup = ci.match(/- uses: denoland\/setup-deno@v2\s+if: steps\.chg\.outputs\.functions[^\n]+/);
  assert.ok(denoSetup, "Shared Edge Deno setup condition must remain explicit");
  assert.doesNotMatch(denoSetup[0], /shared_ci/);
  const edgeCheck = ci.match(/- name: Kiểm tra kiểu Edge Function thuộc phạm vi thay đổi\s+if: ([^\n]+)/);
  assert.ok(edgeCheck, "Edge typecheck condition must remain explicit");
  assert.doesNotMatch(edgeCheck[1], /shared_ci/);
});


test("branch self-heal worker denies every current M07 path and rejects M07 patches", () => {
  const worker = readFileSync(".github/workflows/tms-self-heal-worker.yml", "utf8");
  const manifest = JSON.parse(readFileSync(".github/module-ownership.json", "utf8"));
  const blocked = [...new Set(manifest.rules.filter((rule) => rule.scope === "M07").flatMap((rule) => rule.paths))];
  assert.ok(blocked.length > 0, "M07 ownership manifest must define protected paths");
  const configMatch = worker.match(/cat > opencode\.json <<\x27JSON\x27\n([\s\S]*?)\n          JSON/);
  assert.ok(configMatch, "worker must define an explicit OpenCode permission config");
  const configText = configMatch[1].split("\n").map((line) => line.replace(/^          /, "")).join("\n");
  const permissions = JSON.parse(configText).permissions;
  for (const path of blocked) {
    assert.ok(permissions.some((item) => item.action === "read" && item.resource === path && item.effect === "deny"), `worker missing M07 read deny: ${path}`);
    assert.ok(permissions.some((item) => item.action === "edit" && item.resource === path && item.effect === "deny"), `worker missing M07 edit deny: ${path}`);
  }
  assert.match(worker, /classify-module-scope\.mjs/);
  assert.match(worker, /index\("M07"\)/);
  assert.match(worker, /BLOCKED_M07/);
  assert.match(worker, /unknown.*true/);
});

test("main self-heal preserves original CI baseline and blocks M07 source scope", () => {
  assert.match(selfHeal, /base_sha:[\s\S]*required: true/);
  assert.ok(selfHeal.includes('git merge-base --is-ancestor "$BASE_SHA" "$EXPECTED_SHA"'), "baseline must be an ancestor of failed SHA");
  assert.ok(selfHeal.includes('gh run download "$RUN_ID" --repo "$GITHUB_REPOSITORY" --name ci-source-baseline'), "main self-heal must re-fetch the exact source CI baseline artifact");
  assert.ok(selfHeal.includes('[[ "$artifact_base" == "$BASE_SHA" ]]'), "manual inputs must not override the source artifact baseline");
  assert.ok(selfHeal.includes('[tms-self-heal-base:$BASE_SHA]'), "repair commit must persist the original baseline");
  assert.ok(selfHeal.includes('gh workflow run ci.yml --repo "$GITHUB_REPOSITORY" --ref "$repair_branch" -f base_sha="$BASE_SHA"'), "revalidation must cover original diff plus repair patch on the isolated repair branch");
  assert.ok(selfHeal.includes('repair_branch="opencode/task-515-self-heal-${RUN_ID}"'), "repair candidate must use a dedicated OpenCode task branch");
  assert.ok(selfHeal.includes('gh pr create --repo "$GITHUB_REPOSITORY" --draft'), "repair candidate must be published as a Draft PR");
  assert.ok(selfHeal.includes("printf '%s\\n'"), "Draft PR body must use real newline separators");
  assert.ok(selfHeal.includes("pull-requests: write"), "self-heal workflow needs only the PR permission to open its Draft PR");
  assert.ok(!selfHeal.includes('push origin HEAD:refs/heads/main'), "self-heal must never push generated code directly to main");
  assert.ok(readFileSync(".github/workflows/ci-auto-repair.yml", "utf8").includes('RUN_ID: ${{ github.event.workflow_run.id }}'), "intake must pass the source CI run ID to the baseline download step");
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  assert.ok(ci.includes("name: ci-source-baseline"), "every CI run must publish its exact event baseline");
  assert.ok(ci.includes("base_sha: ${{ steps.chg.outputs.base_sha }}"), "CI must expose the baseline output");
  const intake = readFileSync(".github/workflows/ci-auto-repair.yml", "utf8");
  assert.ok(intake.includes("--name ci-source-baseline"), "re-entry must retrieve the original CI baseline artifact");
  assert.ok(intake.includes('git diff --name-only "$base_sha" "$HEAD_SHA"'), "source scope must be recomputed from original baseline");
  assert.ok(intake.includes("BLOCKED_M07"), "M07 source scope must stop before another agent or M07 tests");
  assert.ok(intake.includes("steps.scope.outputs.eligible == 'true'"), "M07 guard must gate dispatch");
  assert.ok(intake.includes('"base_sha": os.environ["BASE_SHA"]'), "baseline must be forwarded to next repair cycle");
});


test("branch self-heal worker enforces the complete bounded repair lifecycle without auto-merge or deploy", () => {
  const worker = readFileSync(".github/workflows/tms-self-heal-worker.yml", "utf8");
  const postRepairScanner = readFileSync("supabase/functions/platform-self-heal/scan-local.ts", "utf8");
  const orderedSteps = [
    "Validate target branch and immutable source SHA",
    "Baseline deep scan before AI repair",
    "Recheck emergency stop before AI repair",
    "Analyze, repair and retest until passing (bounded loop)",
    "Deep re-scan changed files and compare with baseline",
    "Recheck emergency stop before publishing repair PR",
    "Create isolated repair branch and Draft PR to source branch",
    "Theo dõi CI và đọc log để tự sửa tiếp",
  ];
  let previous = -1;
  for (const name of orderedSteps) {
    const position = worker.indexOf(`- name: ${name}`);
    assert.ok(position > previous, `worker lifecycle step missing or out of order: ${name}`);
    previous = position;
  }
  assert.match(worker, /SOURCE_SHA: \$\{\{ inputs\.source_sha \}\}/);
  assert.match(worker, /git checkout --detach "\$SOURCE_SHA"/);
  assert.match(worker, /actual" != "\$SOURCE_SHA"/);
  assert.match(worker, /rounds="\$\{MAX_ROUNDS:-3\}"/);
  assert.match(worker, /\[\[ "\$rounds" =~ \^\[1-5\]\$ \]\]/);
  assert.match(worker, /deadline=\$\(\(started \+ minutes \* 60\)\)/);
  assert.match(worker, /claimed == true/);
  assert.match(worker, /baseline-scan\.json/);
  assert.match(worker, /post-repair-scan\.json/);
  const followUpStart = worker.indexOf("- name: Theo dõi CI và đọc log để tự sửa tiếp");
  const followUp = worker.slice(followUpStart);
  assert.ok(followUp.includes('--baseline="$RUNNER_TEMP/baseline-scan.json"'), "every CI follow-up patch must compare against the original deep-scan baseline");
  assert.ok(followUp.includes('RUN_ID: ${{ inputs.run_id }}'), "follow-up Emergency Stop request must use the current run id");
  assert.ok(followUp.includes('--changed-files="$RUNNER_TEMP/follow-up-changed-files.txt"'), "follow-up scan must cover the complete changed-file list");
  assert.ok(followUp.indexOf("scan-local.ts") < followUp.indexOf('git push origin "HEAD:refs/heads/$REPAIR_BRANCH"'), "follow-up deep scan must pass before push");
  assert.ok(followUp.lastIndexOf("claimed == true") < followUp.indexOf('git push origin "HEAD:refs/heads/$REPAIR_BRANCH"'), "Emergency Stop must be rechecked immediately before each follow-up push");
  assert.match(postRepairScanner, /uncovered_changed_source_files/);
  assert.match(postRepairScanner, /new_critical_or_high/);
  assert.match(postRepairScanner, /baseline\.complete !== true \|\| uncovered\.length > 0/);
  assert.match(postRepairScanner, /newBlocking > 0/);
  assert.match(worker, /classify-module-scope\.mjs/);
  assert.match(worker, /BLOCKED_M07/);
  assert.match(worker, /unknown.*true/);
  const moduleScopeGuard = worker.indexOf('node .github/scripts/classify-module-scope.mjs < "$RUNNER_TEMP/module-test-paths.txt"');
  const moduleTestRunner = worker.indexOf('node .github/scripts/run-module-unit-tests.mjs "$module"');
  const passedGate = worker.indexOf("passed=true", moduleTestRunner);
  assert.ok(moduleScopeGuard > 0 && moduleTestRunner > moduleScopeGuard, "repair must classify ownership and run the affected module's unit suite");
  assert.ok(worker.indexOf('index("M07")', moduleScopeGuard) < moduleTestRunner, "M07 scope must be rejected before any module test is selected");
  assert.ok(worker.indexOf(".unknown == true", moduleScopeGuard) < moduleTestRunner, "unknown ownership must fail closed before module tests");
  assert.ok(moduleTestRunner < passedGate, "unit tests must pass before the repair round is accepted");
  assert.match(worker, /git add -N -- "\$test_file"/);
  assert.match(worker, /run-module-unit-tests\.mjs "\$module"/);
  assert.ok(worker.includes('module_test_list="$(node .github/scripts/run-module-unit-tests.mjs "$module" --list)"'), "module test list must be discovered before execution");
  assert.ok(worker.includes("grep -q '^web/tests/unit/' <<< \"$module_test_list\""), "web unit dependencies must be installed when selected");
  assert.match(worker, /BLOCKED_M07/);
  assert.match(worker, /UNKNOWN_SCOPE/);
  assert.match(worker, /gh pr create[^\n]*--draft/);
  assert.match(worker, /workflowName == \\"CI\\"/);
  assert.match(worker, /headSha == \\"\$sha\\"/);
  assert.match(worker, /conclusion.*success/);
  assert.match(worker, /conclusion.*failure/);
  assert.doesNotMatch(worker, /gh pr merge|gh workflow run .*deploy|wrangler deploy|supabase db push/i);
});
