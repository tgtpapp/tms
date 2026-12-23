export const REPO = "tgtpapp/tms";
export const WORKER_WORKFLOW = "tms-self-heal-worker.yml";
// Canonical Auto Repair intake workflow (#517): PR #507 deleted the former
// intake workflow file, so every OIDC/stop/status reference must use this name.
export const INTAKE_WORKFLOW = "tms-ai-auto-repair.yml";
export const MAIN_SELF_HEAL_WORKFLOW = "tms-main-self-heal.yml";

export const WORKER_AUDIENCE = "urn:tms:self-heal:worker";
export const GATE_AUDIENCE = "urn:tms:self-heal:gate";

export type TrustedAutomation =
  | { kind: "intake"; workflow: typeof INTAKE_WORKFLOW; event: "workflow_run" }
  | { kind: "main_self_heal"; workflow: typeof MAIN_SELF_HEAL_WORKFLOW; event: "workflow_dispatch" };

type OidcPayload = {
  repository?: string;
  ref?: string;
  sub?: string;
  event_name?: string;
  workflow_ref?: string;
};

const TRUSTED_AUTOMATIONS: readonly TrustedAutomation[] = [
  { kind: "intake", workflow: INTAKE_WORKFLOW, event: "workflow_run" },
  { kind: "main_self_heal", workflow: MAIN_SELF_HEAL_WORKFLOW, event: "workflow_dispatch" },
] as const;

export function trustedWorkflowRef(workflow: string): string {
  return `${REPO}/.github/workflows/${workflow}@refs/heads/main`;
}

export function isTrustedSelfHealAutomationPayload(
  payload: OidcPayload,
): TrustedAutomation | null {
  if (payload.repository !== REPO) return null;
  if (payload.ref !== "refs/heads/main") return null;
  if (payload.sub !== `repo:${REPO}:ref:refs/heads/main`) return null;
  for (const candidate of TRUSTED_AUTOMATIONS) {
    if (
      payload.event_name === candidate.event &&
      payload.workflow_ref === trustedWorkflowRef(candidate.workflow)
    ) {
      return candidate;
    }
  }
  return null;
}

export function isTrustedSelfHealWorkerPayload(payload: OidcPayload): boolean {
  return payload.repository === REPO &&
    payload.ref === "refs/heads/main" &&
    payload.sub === `repo:${REPO}:ref:refs/heads/main` &&
    payload.event_name === "workflow_dispatch" &&
    payload.workflow_ref === trustedWorkflowRef(WORKER_WORKFLOW);
}

export function workflowRunsPath(workflow: string): string {
  return `https://api.github.com/repos/${REPO}/actions/workflows/${workflow}/runs`;
}

export function stopWorkflowNames(): string[] {
  // Emergency stop must cancel every running self-healing workflow, not only
  // the branch worker: the canonical intake (tms-ai-auto-repair.yml) and the
  // main self-heal workflow also execute repairs. Never poll the deleted
  // intake workflow name here — GitHub would 404 and stop could falsely
  // report that no worker is running.
  return [INTAKE_WORKFLOW, MAIN_SELF_HEAL_WORKFLOW, WORKER_WORKFLOW];
}

export function statusWorkflowNames(): string[] {
  return [INTAKE_WORKFLOW, MAIN_SELF_HEAL_WORKFLOW, WORKER_WORKFLOW];
}
