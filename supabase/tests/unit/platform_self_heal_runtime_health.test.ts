import { assertEquals } from "jsr:@std/assert@1";
import {
  classifyRuntimeHttpStatus,
  classifyCloudflarePagesDeployments,
  evaluateRuntimeCoverage,
  evaluateRuntimeEvidence,
  summarizeRuntimeHealth,
  type RuntimeEvidence,
  type RuntimeFinding,
} from "../../functions/platform-self-heal/runtime-health.ts";

const now = Date.parse("2026-12-28T08:00:00.000Z");
const evidence = (overrides: Partial<RuntimeEvidence> = {}): RuntimeEvidence => ({
  source: "cloudflare",
  component: "super-admin-app",
  status: "healthy",
  observedAt: "2026-12-28T07:59:00.000Z",
  collectedAt: "2026-12-28T07:59:30.000Z",
  readOnly: true,
  sourceVerified: true,
  ...overrides,
});

Deno.test("runtime evidence accepts fresh verified read-only healthy observation", () => {
  assertEquals(evaluateRuntimeEvidence(evidence(), now).status, "healthy");
});

Deno.test("runtime evidence rejects a mutating probe", () => {
  const result = evaluateRuntimeEvidence(evidence({ readOnly: false }), now);
  assertEquals([result.status, result.code], ["unknown", "runtime-probe-not-read-only"]);
});

Deno.test("runtime evidence fails closed when source is not verified", () => {
  const result = evaluateRuntimeEvidence(evidence({ sourceVerified: false }), now);
  assertEquals([result.status, result.code], ["unknown", "runtime-source-unverified"]);
});

Deno.test("runtime evidence rejects malformed truthy source verification", () => {
  const malformed = evidence({ sourceVerified: "yes" as unknown as boolean });
  const result = evaluateRuntimeEvidence(malformed, now);
  assertEquals([result.status, result.code], ["unknown", "runtime-source-unverified"]);
});

Deno.test("runtime evidence rejects stale observations", () => {
  const result = evaluateRuntimeEvidence(evidence({
    observedAt: "2026-12-28T07:00:00.000Z",
    collectedAt: "2026-12-28T07:00:00.000Z",
  }), now, 5 * 60 * 1000);
  assertEquals([result.status, result.code], ["unknown", "runtime-evidence-stale"]);
});

Deno.test("runtime evidence rejects invalid timestamps and future clock skew", () => {
  const invalid = evaluateRuntimeEvidence(evidence({ observedAt: "not-a-date" }), now);
  const future = evaluateRuntimeEvidence(evidence({
    observedAt: "2026-12-28T09:00:00.000Z",
  }), now);
  assertEquals(invalid.code, "runtime-timestamp-invalid");
  assertEquals(future.code, "runtime-clock-skew");
});

Deno.test("runtime evidence maps degraded and unhealthy to warning and critical", () => {
  const degraded = evaluateRuntimeEvidence(evidence({ status: "degraded" }), now);
  const unhealthy = evaluateRuntimeEvidence(evidence({ status: "unhealthy" }), now);
  assertEquals([degraded.status, degraded.severity], ["degraded", "warning"]);
  assertEquals([unhealthy.status, unhealthy.severity], ["unhealthy", "critical"]);
});

Deno.test("runtime coverage keeps missing infrastructure sources unknown", () => {
  const result = evaluateRuntimeCoverage(
    [evidence()],
    [
      { source: "cloudflare", component: "super-admin-app" },
      { source: "supabase", component: "database-control-plane" },
    ],
    now,
  );
  assertEquals([result.status, result.healthy, result.unknown], ["unknown", 1, 1]);
  assertEquals(result.findings[1].code, "runtime-evidence-missing");
});

Deno.test("runtime summary prioritizes unhealthy then degraded then unknown", () => {
  const findings: RuntimeFinding[] = [
    evaluateRuntimeEvidence(evidence(), now),
    evaluateRuntimeEvidence(evidence({ status: "degraded" }), now),
    evaluateRuntimeEvidence(evidence({ status: "unhealthy" }), now),
  ];
  assertEquals(summarizeRuntimeHealth(findings).status, "unhealthy");
  assertEquals(summarizeRuntimeHealth(findings).checked, 3);
});

Deno.test("runtime finding contains no raw logs, tokens, URLs or tenant data", () => {
  const result = evaluateRuntimeEvidence(evidence(), now);
  assertEquals(Object.keys(result).sort(), ["code", "component", "severity", "source", "status"]);
});

Deno.test("runtime HTTP probe classifies only status code without treating redirects as healthy", () => {
  assertEquals(classifyRuntimeHttpStatus(200), "healthy");
  assertEquals(classifyRuntimeHttpStatus(206), "healthy");
  assertEquals(classifyRuntimeHttpStatus(302), "degraded");
  assertEquals(classifyRuntimeHttpStatus(503), "unhealthy");
  assertEquals(classifyRuntimeHttpStatus(0), "unknown");
});


Deno.test("critical runtime failure remains visible when other providers are unknown", () => {
  const unknown = evaluateRuntimeCoverage([], [
    { source: "supabase", component: "database-control-plane" },
  ], now).findings[0];
  const unhealthy = evaluateRuntimeEvidence(evidence({ status: "unhealthy" }), now);
  assertEquals(summarizeRuntimeHealth([unknown, unhealthy]).status, "unhealthy");
});

Deno.test("public HTTPS evidence is distinct from authenticated Cloudflare API evidence", () => {
  const result = evaluateRuntimeEvidence(evidence({
    source: "public-http",
    component: "tenant-app",
  }), now);
  assertEquals(result.status, "healthy");
  assertEquals(result.source, "public-http");
});

Deno.test("empty runtime coverage is unknown, never healthy", () => {
  assertEquals(summarizeRuntimeHealth([]).status, "unknown");
});

Deno.test("workflow reporter evidence cannot satisfy independent worker heartbeat coverage", () => {
  const reporter = evidence({
    source: "github-actions",
    component: "workflow-status",
    observedAt: "2026-12-28T07:59:00.000Z",
  });
  const result = evaluateRuntimeCoverage(
    [reporter],
    [
      { source: "github-actions", component: "worker-heartbeat" },
      { source: "github-actions", component: "workflow-status" },
    ],
    now,
  );
  assertEquals([result.healthy, result.unknown], [1, 1]);
  assertEquals(result.findings[0].code, "runtime-evidence-missing");
  assertEquals(result.findings[1].status, "healthy");
});

Deno.test("worker heartbeat from an old worker execution becomes unknown", () => {
  const worker = evidence({
    source: "github-actions",
    component: "worker-execution",
    observedAt: "2026-12-28T07:00:00.000Z",
    collectedAt: "2026-12-28T07:00:00.000Z",
  });
  const result = evaluateRuntimeEvidence(worker, now, 15 * 60 * 1000);
  assertEquals([result.status, result.code], ["unknown", "runtime-evidence-stale"]);
});

Deno.test("a recent successful worker execution never proves worker heartbeat liveness", () => {
  const workerExecution = evidence({
    source: "github-actions",
    component: "worker-execution",
  });
  const result = evaluateRuntimeCoverage(
    [workerExecution],
    [
      { source: "github-actions", component: "worker-execution" },
      { source: "github-actions", component: "worker-heartbeat" },
    ],
    now,
  );
  assertEquals([result.healthy, result.unknown], [1, 1]);
  assertEquals(result.findings[0].status, "healthy");
  assertEquals([result.findings[1].status, result.findings[1].code], ["unknown", "runtime-evidence-missing"]);
});

const cloudflareDeployment = (stage: string, createdOn = "2026-12-28T07:59:00.000Z") => ({
  id: "deployment-id",
  environment: "production",
  created_on: createdOn,
  latest_stage: { status: stage },
});
const cloudflareProjects = (stageA = "success", stageB = "success") => [
  { project: "thinhphat", success: true, deployments: [cloudflareDeployment(stageA)] },
  { project: "tmsadmin", success: true, deployments: [cloudflareDeployment(stageB)] },
];

Deno.test("Cloudflare Pages evidence requires both exact TMS projects and production metadata", () => {
  const evidence = classifyCloudflarePagesDeployments(cloudflareProjects(), "2026-12-28T08:00:00.000Z");
  assertEquals([evidence?.source, evidence?.component, evidence?.status, evidence?.readOnly, evidence?.sourceVerified],
    ["cloudflare", "deployment-status", "healthy", true, true]);
  assertEquals(classifyCloudflarePagesDeployments(cloudflareProjects().slice(0, 1)), null);
});

Deno.test("Cloudflare Pages deployment failures degrade metadata without asserting app outage", () => {
  const evidence = classifyCloudflarePagesDeployments(cloudflareProjects("failure", "success"));
  assertEquals(evidence?.status, "degraded");
});

Deno.test("Cloudflare Pages evidence fails closed on unverified, malformed, or missing production deployment", () => {
  const unverified = cloudflareProjects();
  unverified[0].success = false;
  assertEquals(classifyCloudflarePagesDeployments(unverified), null);
  const missingProduction = cloudflareProjects();
  missingProduction[1].deployments = [{ ...cloudflareDeployment("success"), environment: "preview" }];
  assertEquals(classifyCloudflarePagesDeployments(missingProduction), null);
  const malformed = cloudflareProjects();
  malformed[0].deployments = [{ id: "", created_on: "not-a-date", environment: "production", latest_stage: { status: "success" } }];
  assertEquals(classifyCloudflarePagesDeployments(malformed), null);
});

Deno.test("Cloudflare Pages evidence rejects unknown stage states", () => {
  assertEquals(classifyCloudflarePagesDeployments(cloudflareProjects("mystery", "success")), null);
});
