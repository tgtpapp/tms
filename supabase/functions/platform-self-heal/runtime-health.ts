// SA05 — Runtime / infrastructure evidence evaluator (read-only only).
// This module never performs network, database, Cloudflare, or deployment actions.
// Adapters must fetch evidence separately using read-only credentials and pass only
// normalized metadata here. Raw logs, tokens, URLs, tenant identifiers and payloads
// must never be forwarded into this module.

export type RuntimeSource = "cloudflare" | "public-http" | "supabase" | "github-actions" | "tms-edge";
export type RuntimeComponent =
  | "super-admin-app"
  | "tenant-app"
  | "edge-functions"
  | "database-control-plane"
  | "worker-heartbeat"
  | "worker-execution"
  | "scheduled-jobs"
  | "deployment-status"
  | "workflow-status";
export type RuntimeObservedStatus = "healthy" | "degraded" | "unhealthy" | "unknown";
export type RuntimeHealthStatus = "healthy" | "degraded" | "unhealthy" | "unknown";
export type RuntimeSeverity = "info" | "warning" | "high" | "critical";

export type RuntimeEvidence = {
  source: RuntimeSource;
  component: RuntimeComponent;
  status: RuntimeObservedStatus;
  observedAt: string;
  collectedAt: string;
  /** Must be true: this evaluator rejects evidence from mutating probes. */
  readOnly: boolean;
  /** True only when a trusted provider response or TLS-validated fixed endpoint was validated. */
  sourceVerified: boolean;
};

export type RuntimeFinding = {
  component: RuntimeComponent;
  source: RuntimeSource;
  status: RuntimeHealthStatus;
  severity: RuntimeSeverity;
  code:
    | "runtime-healthy"
    | "runtime-degraded"
    | "runtime-unhealthy"
    | "runtime-evidence-missing"
    | "runtime-source-unverified"
    | "runtime-probe-not-read-only"
    | "runtime-timestamp-invalid"
    | "runtime-evidence-stale"
    | "runtime-clock-skew";
};

export type RuntimeHealthSummary = {
  status: RuntimeHealthStatus;
  checked: number;
  healthy: number;
  degraded: number;
  unhealthy: number;
  unknown: number;
  findings: RuntimeFinding[];
};

const DEFAULT_MAX_AGE_MS = 15 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

/** Classify only the HTTP status code; response bodies and headers are never retained. */
export function classifyRuntimeHttpStatus(status: number): RuntimeObservedStatus {
  if (!Number.isInteger(status) || status < 100 || status > 599) return "unknown";
  if (status >= 200 && status < 300) return "healthy";
  if (status >= 300 && status < 400) return "degraded";
  return "unhealthy";
}

function validTimestamp(value: string): number | null {
  if (typeof value !== "string" || value.length > 64) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const SOURCES: RuntimeSource[] = ["cloudflare", "public-http", "supabase", "github-actions", "tms-edge"];
const COMPONENTS: RuntimeComponent[] = [
  "super-admin-app", "tenant-app", "edge-functions", "database-control-plane",
  "worker-heartbeat", "worker-execution", "scheduled-jobs", "deployment-status", "workflow-status",
];

function unknown(
  evidence: Pick<RuntimeEvidence, "source" | "component">,
  code: RuntimeFinding["code"],
): RuntimeFinding {
  const source = SOURCES.includes(evidence.source) ? evidence.source : "tms-edge";
  const component = COMPONENTS.includes(evidence.component) ? evidence.component : "edge-functions";
  return { source, component, status: "unknown", severity: "warning", code };
}

/**
 * Convert a normalized, authenticated, read-only observation into a safe finding.
 * No raw evidence content is accepted or returned, which prevents secret/log leakage.
 */
export function evaluateRuntimeEvidence(
  evidence: RuntimeEvidence | null | undefined,
  nowMs = Date.now(),
  maxAgeMs = DEFAULT_MAX_AGE_MS,
): RuntimeFinding {
  if (!evidence) {
    return {
      source: "tms-edge",
      component: "edge-functions",
      status: "unknown",
      severity: "warning",
      code: "runtime-evidence-missing",
    };
  }
  if (!SOURCES.includes(evidence.source) || !COMPONENTS.includes(evidence.component)) {
    return unknown(evidence, "runtime-source-unverified");
  }
  if (evidence.readOnly !== true) return unknown(evidence, "runtime-probe-not-read-only");
  if (evidence.sourceVerified !== true) return unknown(evidence, "runtime-source-unverified");

  const observedAt = validTimestamp(evidence.observedAt);
  const collectedAt = validTimestamp(evidence.collectedAt);
  if (observedAt === null || collectedAt === null || !Number.isFinite(nowMs)) {
    return unknown(evidence, "runtime-timestamp-invalid");
  }
  if (observedAt > nowMs + MAX_FUTURE_SKEW_MS || collectedAt > nowMs + MAX_FUTURE_SKEW_MS) {
    return unknown(evidence, "runtime-clock-skew");
  }
  const safeMaxAge = Number.isFinite(maxAgeMs) && maxAgeMs > 0
    ? Math.min(maxAgeMs, 24 * 60 * 60 * 1000)
    : DEFAULT_MAX_AGE_MS;
  if (nowMs - observedAt > safeMaxAge || nowMs - collectedAt > safeMaxAge) {
    return unknown(evidence, "runtime-evidence-stale");
  }

  switch (evidence.status) {
    case "healthy":
      return { source: evidence.source, component: evidence.component, status: "healthy", severity: "info", code: "runtime-healthy" };
    case "degraded":
      return { source: evidence.source, component: evidence.component, status: "degraded", severity: "warning", code: "runtime-degraded" };
    case "unhealthy":
      return { source: evidence.source, component: evidence.component, status: "unhealthy", severity: "critical", code: "runtime-unhealthy" };
    default:
      return unknown(evidence, "runtime-evidence-missing");
  }
}

/** Aggregate evidence. Unknown is never silently treated as healthy. */
export function summarizeRuntimeHealth(findings: RuntimeFinding[]): RuntimeHealthSummary {
  const healthy = findings.filter(item => item.status === "healthy").length;
  const degraded = findings.filter(item => item.status === "degraded").length;
  const unhealthy = findings.filter(item => item.status === "unhealthy").length;
  const unknownCount = findings.filter(item => item.status === "unknown").length;
  const status: RuntimeHealthStatus = unhealthy > 0
    ? "unhealthy"
    : degraded > 0
    ? "degraded"
    : findings.length === 0 || unknownCount > 0
    ? "unknown"
    : "healthy";
  return {
    status,
    checked: findings.length,
    healthy,
    degraded,
    unhealthy,
    unknown: unknownCount,
    findings: [...findings],
  };
}

/** Build a complete coverage view; omitted components remain explicitly unknown. */
export function evaluateRuntimeCoverage(
  evidence: RuntimeEvidence[],
  required: Array<{ source: RuntimeSource; component: RuntimeComponent }>,
  nowMs = Date.now(),
  maxAgeMs = DEFAULT_MAX_AGE_MS,
): RuntimeHealthSummary {
  const findings = required.map(target => {
    const match = evidence.find(item =>
      item.source === target.source && item.component === target.component
    );
    return evaluateRuntimeEvidence(match, nowMs, maxAgeMs);
  });
  return summarizeRuntimeHealth(findings);
}

/**
 * Validate Cloudflare Pages deployment metadata for both TMS applications.
 * Only the latest production deployment for each exact allowlisted project is
 * considered. Provider failures, missing projects, malformed payloads and
 * unknown stage states fail closed (null => runtime coverage remains unknown).
 */
export function classifyCloudflarePagesDeployments(
  projects: Array<{ project: string; success: boolean; deployments: unknown }>,
  collectedAt = new Date().toISOString(),
): RuntimeEvidence | null {
  const expectedProjects = ["thinhphat", "tmsadmin"] as const;
  if (projects.length !== expectedProjects.length) return null;
  const statuses: RuntimeObservedStatus[] = [];

  for (const projectName of expectedProjects) {
    const project = projects.find(item => item.project === projectName);
    if (!project || project.success !== true || !Array.isArray(project.deployments)) return null;

    const production = project.deployments.filter((item): item is Record<string, unknown> =>
      typeof item === "object" && item !== null &&
      (item as Record<string, unknown>).environment === "production"
    );
    const valid = production
      .filter(item =>
        typeof item.id === "string" && item.id.length > 0 &&
        typeof item.created_on === "string" && Number.isFinite(Date.parse(item.created_on)) &&
        typeof item.latest_stage === "object" && item.latest_stage !== null &&
        typeof (item.latest_stage as Record<string, unknown>).status === "string"
      )
      .sort((a, b) => Date.parse(String(b.created_on)) - Date.parse(String(a.created_on)));
    const latest = valid[0];
    if (!latest) return null;

    const stage = String((latest.latest_stage as Record<string, unknown>).status).toLowerCase();
    if (stage === "success") statuses.push("healthy");
    else if (["failure", "failed", "error", "active", "idle", "queued"].includes(stage)) {
      // A failed/new deployment attempt does not prove the currently-serving
      // production site is down; public HTTPS reachability is checked separately.
      statuses.push("degraded");
    } else return null;
  }

  const status: RuntimeObservedStatus = statuses.includes("degraded") ? "degraded" : "healthy";
  return {
    source: "cloudflare",
    component: "deployment-status",
    status,
    observedAt: collectedAt,
    collectedAt,
    readOnly: true,
    sourceVerified: true,
  };
}
