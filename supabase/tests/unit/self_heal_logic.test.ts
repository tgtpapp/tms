import { assertEquals } from "jsr:@std/assert@1";
import {
  activeSelfHealRunStatuses,
  collectCancellableWorkerIds,
  emergencyStopRequestStatuses,
  isCancellationResponseVerifiable,
  isCancellableWorkflowRunStatus,
  isTrustedWorkerClaims,
  isVerifiedCancellation,
  SELF_HEAL_ALLOWED_EVENT,
  SELF_HEAL_ALLOWED_REF,
  SELF_HEAL_ALLOWED_SUB,
  SELF_HEAL_AUDIENCE,
  SELF_HEAL_ISSUER,
  SELF_HEAL_REPO,
  SELF_HEAL_WORKFLOWS,
  SELF_HEAL_WORKFLOW_REFS,
  type OidcClaims,
  type SelfHealWorkflow,
} from "../../functions/platform-self-heal/self_heal_logic.ts";

function claimsFor(workflow: SelfHealWorkflow, overrides: Record<string, unknown> = {}): OidcClaims {
  return {
    repository: SELF_HEAL_REPO,
    ref: SELF_HEAL_ALLOWED_REF,
    sub: SELF_HEAL_ALLOWED_SUB,
    event_name: SELF_HEAL_ALLOWED_EVENT,
    workflow_ref: SELF_HEAL_WORKFLOW_REFS[workflow],
    ...overrides,
  };
}

Deno.test("OIDC gate accepts only the canonical claims for each self-heal workflow", () => {
  assertEquals(isTrustedWorkerClaims(claimsFor("tms-self-heal-worker.yml"), "tms-self-heal-worker.yml"), true);
  assertEquals(isTrustedWorkerClaims(claimsFor("tms-main-self-heal.yml"), "tms-main-self-heal.yml"), true);
});

Deno.test("OIDC gate rejects claims issued for the other workflow", () => {
  assertEquals(isTrustedWorkerClaims(claimsFor("tms-self-heal-worker.yml"), "tms-main-self-heal.yml"), false);
  assertEquals(isTrustedWorkerClaims(claimsFor("tms-main-self-heal.yml"), "tms-self-heal-worker.yml"), false);
});

Deno.test("OIDC gate fails closed when any canonical claim differs or is malformed", () => {
  const rejected: Array<Record<string, unknown>> = [
    { repository: "attacker/tms" },
    { repository: "TGTPAPP/TMS" },
    { repository: "tgtpapp/tms " },
    { repository: "tgtpapp/tms/.github" },
    { repository: undefined },
    { repository: null },
    { repository: 42 },
    { repository: ["tgtpapp/tms"] },
    { ref: "refs/heads/feature-branch" },
    { ref: "main" },
    { ref: "refs/pull/1/merge" },
    { ref: "" },
    { ref: undefined },
    { sub: "repo:attacker/tms:ref:refs/heads/main" },
    { sub: "repo:tgtpapp/tms:ref:refs/heads/feature-branch" },
    { sub: "repo:tgtpapp/tms:environment:production" },
    { sub: "repo:tgtpapp/tms:pull_request" },
    { sub: undefined },
    { event_name: "push" },
    { event_name: "pull_request" },
    { event_name: "schedule" },
    { event_name: undefined },
    { workflow_ref: "tgtpapp/tms/.github/workflows/tms-self-heal-worker.yml@refs/heads/feature-branch" },
    { workflow_ref: "tgtpapp/tms/.github/workflows/tms-self-heal-worker.yml" },
    { workflow_ref: "tgtpapp/tms/.github/workflows/other-worker.yml@refs/heads/main" },
    { workflow_ref: "attacker/tms/.github/workflows/tms-self-heal-worker.yml@refs/heads/main" },
    { workflow_ref: undefined },
    { workflow_ref: null },
  ];
  for (const patch of rejected) {
    assertEquals(
      isTrustedWorkerClaims(claimsFor("tms-self-heal-worker.yml", patch), "tms-self-heal-worker.yml"),
      false,
      `claims must be rejected: ${JSON.stringify(patch)}`,
    );
  }
  assertEquals(isTrustedWorkerClaims({}, "tms-self-heal-worker.yml"), false);
  assertEquals(isTrustedWorkerClaims({}, "tms-main-self-heal.yml"), false);
});

Deno.test("OIDC canonical constants name exactly the two live self-heal workflows", () => {
  assertEquals(SELF_HEAL_REPO, "tgtpapp/tms");
  assertEquals(SELF_HEAL_ALLOWED_REF, "refs/heads/main");
  assertEquals(SELF_HEAL_ALLOWED_SUB, "repo:tgtpapp/tms:ref:refs/heads/main");
  assertEquals(SELF_HEAL_ALLOWED_EVENT, "workflow_dispatch");
  assertEquals(SELF_HEAL_ISSUER, "https://token.actions.githubusercontent.com");
  assertEquals(SELF_HEAL_AUDIENCE, "urn:tms:self-heal:worker");
  assertEquals([...SELF_HEAL_WORKFLOWS], ["tms-self-heal-worker.yml", "tms-main-self-heal.yml"]);
  assertEquals(
    SELF_HEAL_WORKFLOW_REFS["tms-self-heal-worker.yml"],
    "tgtpapp/tms/.github/workflows/tms-self-heal-worker.yml@refs/heads/main",
  );
  assertEquals(
    SELF_HEAL_WORKFLOW_REFS["tms-main-self-heal.yml"],
    "tgtpapp/tms/.github/workflows/tms-main-self-heal.yml@refs/heads/main",
  );
});

Deno.test("Emergency Stop covers queued and dispatching requests, not only running ones", () => {
  assertEquals([...emergencyStopRequestStatuses()], ["queued", "dispatching", "running", "cancelled"]);
  assertEquals([...activeSelfHealRunStatuses()], ["queued", "dispatching", "running"]);
});

Deno.test("HTTP 202 and 409 require a follow-up GET proving the worker is terminal", () => {
  assertEquals(isCancellationResponseVerifiable(202), true);
  assertEquals(isCancellationResponseVerifiable(409), true);
  for (const status of [0, 200, 204, 400, 401, 403, 404, 422, 500, 502]) {
    assertEquals(isCancellationResponseVerifiable(status), false, `HTTP ${status} must not be accepted`);
  }
});

Deno.test("HTTP 409 with an active or unreadable run is not a verified cancellation", () => {
  assertEquals(isVerifiedCancellation(409, { status: "in_progress", conclusion: null }), false);
  assertEquals(isVerifiedCancellation(409, { status: "queued", conclusion: null }), false);
  assertEquals(isVerifiedCancellation(409, null), false);
  assertEquals(isVerifiedCancellation(409, undefined), false);
});

Deno.test("HTTP 409 is verified only after GET confirms completed/cancelled", () => {
  assertEquals(isVerifiedCancellation(409, { status: "completed", conclusion: "cancelled" }), true);
  assertEquals(isVerifiedCancellation(409, { status: "completed", conclusion: "success" }), true);
  assertEquals(isVerifiedCancellation(409, { status: "completed", conclusion: "failure" }), true);
  assertEquals(isVerifiedCancellation(409, { status: "completed", conclusion: null }), false);
  assertEquals(isVerifiedCancellation(202, { status: "completed", conclusion: "cancelled" }), true);
  assertEquals(isVerifiedCancellation(500, { status: "completed", conclusion: "cancelled" }), false);
});

Deno.test("cancellable worker selection requires a non-empty, unfinished status", () => {
  assertEquals(isCancellableWorkflowRunStatus("queued"), true);
  assertEquals(isCancellableWorkflowRunStatus("waiting"), true);
  assertEquals(isCancellableWorkflowRunStatus("in_progress"), true);
  assertEquals(isCancellableWorkflowRunStatus("completed"), false);
  assertEquals(isCancellableWorkflowRunStatus(""), false);
  assertEquals(isCancellableWorkflowRunStatus(undefined), false);
  assertEquals(isCancellableWorkflowRunStatus(null), false);
  assertEquals(isCancellableWorkflowRunStatus(7), false);
});

Deno.test("worker collection matches the platform run in the title and skips completed runs", () => {
  const runs = [
    { id: 1, status: "in_progress", display_title: "Self-heal branch-a · RUN-1" },
    { id: 2, status: "completed", display_title: "Self-heal branch-a · RUN-1" },
    { id: 3, status: "queued", display_title: "Self-heal branch-b · RUN-2" },
    { id: 4, status: "waiting", display_title: "Main self-heal · 9911" },
    { id: 5, status: "", display_title: "Self-heal branch-a · RUN-1" },
    { id: 6, display_title: "Self-heal branch-a · RUN-1" },
    { id: 7, status: "in_progress" },
  ];
  assertEquals(collectCancellableWorkerIds(runs), [1, 3, 4, 7]);
  assertEquals(collectCancellableWorkerIds(runs, "RUN-1"), [1]);
  assertEquals(collectCancellableWorkerIds(runs, "RUN-2"), [3]);
  assertEquals(collectCancellableWorkerIds(runs, "RUN-unknown"), []);
  assertEquals(collectCancellableWorkerIds([]), []);
  assertEquals(collectCancellableWorkerIds([], "RUN-1"), []);
});
