export const SELF_HEAL_REPO = "tgtpapp/tms";
export const SELF_HEAL_ALLOWED_REF = "refs/heads/main";
export const SELF_HEAL_ALLOWED_SUB = `repo:${SELF_HEAL_REPO}:ref:${SELF_HEAL_ALLOWED_REF}`;
export const SELF_HEAL_ALLOWED_EVENT = "workflow_dispatch";
export const SELF_HEAL_ISSUER = "https://token.actions.githubusercontent.com";
export const SELF_HEAL_AUDIENCE = "urn:tms:self-heal:worker";

export const SELF_HEAL_WORKFLOWS = [
  "tms-self-heal-worker.yml",
  "tms-main-self-heal.yml",
] as const;

export type SelfHealWorkflow = typeof SELF_HEAL_WORKFLOWS[number];

export const SELF_HEAL_WORKFLOW_REFS: Record<SelfHealWorkflow, string> = {
  "tms-self-heal-worker.yml":
    `${SELF_HEAL_REPO}/.github/workflows/tms-self-heal-worker.yml@${SELF_HEAL_ALLOWED_REF}`,
  "tms-main-self-heal.yml":
    `${SELF_HEAL_REPO}/.github/workflows/tms-main-self-heal.yml@${SELF_HEAL_ALLOWED_REF}`,
};

export type OidcClaims = {
  repository?: unknown;
  ref?: unknown;
  sub?: unknown;
  event_name?: unknown;
  workflow_ref?: unknown;
};

export function isTrustedWorkerClaims(
  payload: OidcClaims,
  workflow: SelfHealWorkflow,
): boolean {
  return payload.repository === SELF_HEAL_REPO
    && payload.ref === SELF_HEAL_ALLOWED_REF
    && payload.sub === SELF_HEAL_ALLOWED_SUB
    && payload.event_name === SELF_HEAL_ALLOWED_EVENT
    && payload.workflow_ref === SELF_HEAL_WORKFLOW_REFS[workflow];
}

export function isCancellationResponseVerifiable(status: number): boolean {
  // Both 202 (accepted) and 409 (conflict) require a follow-up GET.
  return status === 202 || status === 409;
}

export function isVerifiedCancellation(
  responseStatus: number,
  run: { status?: unknown; conclusion?: unknown } | null | undefined,
): boolean {
  // Never infer a stopped worker from the POST response alone.
  return isCancellationResponseVerifiable(responseStatus)
    && run?.status === "completed"
    && typeof run.conclusion === "string"
    && run.conclusion.length > 0;
}

export function activeSelfHealRunStatuses(): readonly string[] {
  return ["queued", "dispatching", "running"];
}

export function emergencyStopRequestStatuses(): readonly string[] {
  // Include cancelled so orphan workers from previously-cancelled requests are still cancelled.
  return ["queued", "dispatching", "running", "cancelled"];
}

export function isCancellableWorkflowRunStatus(status: unknown): boolean {
  return typeof status === "string" && status.length > 0 && status !== "completed";
}

export type SelfHealWorkflowRun = {
  id: number;
  status?: unknown;
  display_title?: string;
};

// IDs of workflow runs that are not completed yet. When runId is given, only
// runs whose display title belongs to that platform run are returned (the
// branch worker embeds the run UUID in its title); without runId every
// active run qualifies (used for the main self-heal workflow, whose title
// carries the source CI run ID instead of a platform run UUID).
export function collectCancellableWorkerIds(
  runs: readonly SelfHealWorkflowRun[],
  runId?: string,
): number[] {
  return runs
    .filter((run) => isCancellableWorkflowRunStatus(run.status))
    .filter((run) => runId === undefined
      || (typeof run.display_title === "string" && run.display_title.includes(runId)))
    .map((run) => run.id);
}
