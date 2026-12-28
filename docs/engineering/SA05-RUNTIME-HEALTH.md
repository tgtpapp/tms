# SA05 Runtime / Infrastructure Monitoring — Read-only rollout

## Scope and safety boundary

This addition is read-only. The `stop_status` request performs bounded HTTPS GET probes
against the two fixed public app roots, and reads the latest GitHub Actions workflow run.
It does not call mutating Cloudflare/Supabase/GitHub APIs or change deployments, database
state, tenant data, credentials, or runtime configuration.

Adapters must be implemented separately for each provider and use read-only credentials.
They must authenticate and validate the provider response before setting
`sourceVerified: true`; set `readOnly: true` only for a non-mutating observation.
Only normalized status and timestamps are accepted. Raw logs, response bodies, URLs,
tokens, hostnames containing tenant identifiers, and customer data must not enter the
evaluator or its findings.

## Current implementation

- `runtime-health.ts` validates source/component enums, read-only mode, source verification,
  timestamps, clock skew, and evidence freshness.
- Missing, stale, unverified, malformed, or non-read-only evidence is reported as
  `unknown`, never healthy.
- Critical runtime observations are surfaced as `unhealthy`; degraded observations remain
  warnings.
- `stop_status` reads the SA05 scheduled-job heartbeat, a separately validated latest
  `workflow_dispatch` run of the exact worker workflow as `worker-execution`, the latest
  `workflow_run` reporter as `workflow-status`, and bounded public HTTPS reachability for
  the two fixed domains. Neither a worker execution nor the reporter can satisfy independent worker-heartbeat coverage. Public
  reachability is labelled `public-http`, not Cloudflare API health.
- Worker evidence is accepted only from the exact `.github/workflows/tms-self-heal-worker.yml`
  path on `main` with the `workflow_dispatch` event; reporter evidence is independently
  accepted only from the exact heartbeat workflow path on `main` with `workflow_run`.
  Both expire under the evaluator's 15-minute freshness window. A recent worker run is recorded only as `worker-execution` (last-execution evidence),
  never as `worker-heartbeat`. Independent worker-heartbeat coverage therefore remains
  `unknown`; no dedicated periodic liveness heartbeat is active while the worker workflow
  remains manually dispatched.
- Cloudflare Pages deployment metadata and Supabase control-plane/Edge health remain
  unknown until their provider-authenticated read-only adapters and contract tests exist.
- Public probes do not follow redirects, do not read response bodies, use a 5-second timeout,
  and never include URL, headers, or response content in findings.

## Next required work

1. Add a Cloudflare Pages deployment-metadata adapter for Super Admin and tenant app release
   status, using read-only permissions and keeping the two apps separate. Public root
   reachability probes are implemented separately and do not prove deployment health.
2. Implement a Supabase read-only adapter for project/Edge runtime health only after an
   explicit project/scope grant. Do not access or modify SV1/SV2 storage, backup, or tenant
   business data as part of this work.
3. Add an independent GitHub Actions worker heartbeat signal; the current latest-run status
   reader is recorded only as worker execution and is not a dedicated heartbeat. Do not dispatch, cancel, rerun, or
   approve workflows.
4. Add contract tests for provider response validation, tenant/app separation, credential
   redaction, stale evidence, and provider outage behavior.
5. Only after adapter evidence is complete should the dashboard display a provider as
   healthy. Unknown must remain visible when permissions or telemetry are unavailable.

## Acceptance rule

This work is partial until all required provider adapters are connected and verified.
No Production deploy, DB migration, automatic remediation, workflow dispatch, merge, or
tenant-data access is authorized by this change.
