// Regression tests for SA05 Auto Repair (#517): the OIDC allowlist must trust
// the canonical intake workflow (tms-ai-auto-repair.yml, the workflow that
// remains after PR #507), reject the deleted intake name and any wrong
// repo/ref/subject/event, and stop/status must never poll the deleted
// workflow (GitHub would 404 and emergency stop could look successful while
// workers keep running).
import { assertEquals } from "jsr:@std/assert@1";
import {
  GATE_AUDIENCE,
  INTAKE_WORKFLOW,
  isTrustedSelfHealAutomationPayload,
  isTrustedSelfHealWorkerPayload,
  MAIN_SELF_HEAL_WORKFLOW,
  REPO,
  statusWorkflowNames,
  stopWorkflowNames,
  trustedWorkflowRef,
  WORKER_AUDIENCE,
  WORKER_WORKFLOW,
  workflowRunsPath,
} from "../../functions/platform-self-heal/self_heal_logic.ts";

const DELETED_INTAKE_WORKFLOW = "ci-auto-repair.yml";
const base = {
  repository: REPO,
  ref: "refs/heads/main",
  sub: `repo:${REPO}:ref:refs/heads/main`,
};

function automationPayload(workflow: string, event_name: string) {
  return { ...base, event_name, workflow_ref: trustedWorkflowRef(workflow) };
}

Deno.test("canonical intake workflow is the surviving Auto Repair workflow", () => {
  assertEquals(INTAKE_WORKFLOW, "tms-ai-auto-repair.yml");
  assertEquals(GATE_AUDIENCE, "urn:tms:self-heal:gate");
  assertEquals(WORKER_AUDIENCE, "urn:tms:self-heal:worker");
  assertEquals(
    trustedWorkflowRef(INTAKE_WORKFLOW),
    "tgtpapp/tms/.github/workflows/tms-ai-auto-repair.yml@refs/heads/main",
  );
});

Deno.test("OIDC gate trusts the new intake workflow on workflow_run/main", () => {
  assertEquals(isTrustedSelfHealAutomationPayload(automationPayload(INTAKE_WORKFLOW, "workflow_run")), {
    kind: "intake",
    workflow: INTAKE_WORKFLOW,
    event: "workflow_run",
  });
  assertEquals(
    isTrustedSelfHealAutomationPayload(automationPayload(MAIN_SELF_HEAL_WORKFLOW, "workflow_dispatch")),
    { kind: "main_self_heal", workflow: MAIN_SELF_HEAL_WORKFLOW, event: "workflow_dispatch" },
  );
});

Deno.test("OIDC gate rejects the deleted intake workflow name", () => {
  assertEquals(
    isTrustedSelfHealAutomationPayload(automationPayload(DELETED_INTAKE_WORKFLOW, "workflow_run")),
    null,
  );
});

Deno.test("OIDC gate is fail-closed: wrong repo/ref/subject/event/workflow rejected", () => {
  const good = automationPayload(INTAKE_WORKFLOW, "workflow_run");
  const rejected: Array<Record<string, string | undefined>> = [
    { ...good, repository: "evil/tms" },
    { ...good, repository: `${REPO} ` },
    { ...good, ref: "refs/heads/feature-branch" },
    { ...good, ref: "refs/pull/1/merge" },
    { ...good, sub: `repo:${REPO}:ref:refs/heads/feature-branch` },
    { ...good, sub: `repo:evil/tms:ref:refs/heads/main` },
    { ...good, event_name: "workflow_dispatch" },
    { ...good, event_name: "push" },
    { ...good, event_name: "" },
    { ...good, workflow_ref: trustedWorkflowRef(WORKER_WORKFLOW) },
    { ...good, workflow_ref: `${REPO}/.github/workflows/${INTAKE_WORKFLOW}` },
    { ...good, workflow_ref: `${REPO}/.github/workflows/${INTAKE_WORKFLOW}@refs/heads/feature-branch` },
    { ...good, workflow_ref: `evil/tms/.github/workflows/${INTAKE_WORKFLOW}@refs/heads/main` },
    { ...good, workflow_ref: `${trustedWorkflowRef(INTAKE_WORKFLOW)}/extra` },
    { ...good, workflow_ref: undefined },
    { ...good, repository: undefined },
    {},
    // Events must not be swapped between the two trusted automations.
    automationPayload(MAIN_SELF_HEAL_WORKFLOW, "workflow_run"),
    automationPayload(INTAKE_WORKFLOW, "workflow_dispatch"),
  ];
  for (const payload of rejected) {
    assertEquals(isTrustedSelfHealAutomationPayload(payload), null);
  }
});

Deno.test("worker trust is separate from the automation gate trust", () => {
  assertEquals(isTrustedSelfHealWorkerPayload(automationPayload(WORKER_WORKFLOW, "workflow_dispatch")), true);
  assertEquals(isTrustedSelfHealWorkerPayload(automationPayload(INTAKE_WORKFLOW, "workflow_run")), false);
  assertEquals(isTrustedSelfHealWorkerPayload(automationPayload(MAIN_SELF_HEAL_WORKFLOW, "workflow_dispatch")), false);
  assertEquals(isTrustedSelfHealAutomationPayload(automationPayload(WORKER_WORKFLOW, "workflow_dispatch")), null);
});

Deno.test("stop/status poll every self-healing workflow and never the deleted intake", () => {
  const expected = [INTAKE_WORKFLOW, MAIN_SELF_HEAL_WORKFLOW, WORKER_WORKFLOW];
  assertEquals(stopWorkflowNames(), expected);
  assertEquals(statusWorkflowNames(), expected);
  for (const workflow of [...stopWorkflowNames(), ...statusWorkflowNames()]) {
    assertEquals(workflow === DELETED_INTAKE_WORKFLOW, false);
    assertEquals(workflowRunsPath(workflow).includes(DELETED_INTAKE_WORKFLOW), false);
    assertEquals(workflowRunsPath(workflow).includes("/actions/workflows/"), true);
  }
  assertEquals(workflowRunsPath(INTAKE_WORKFLOW).includes(INTAKE_WORKFLOW), true);
});

Deno.test("Edge Function production sources contain no reference to the deleted intake workflow", async () => {
  for (const file of ["index.ts", "self_heal_logic.ts"]) {
    const source = await Deno.readTextFile(new URL(`../../functions/platform-self-heal/${file}`, import.meta.url));
    assertEquals(source.includes(DELETED_INTAKE_WORKFLOW), false, `${file} must not reference ${DELETED_INTAKE_WORKFLOW}`);
  }
});
