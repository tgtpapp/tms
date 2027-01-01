# SA05 Runtime / Infrastructure Monitoring — Read-only rollout

## Scope and safety boundary

This addition is read-only. The `runtime_health` request reads the SA05 cron heartbeat,
the latest GitHub Actions workflow run, and performs bounded HTTPS GET reachability probes
against two fixed public app roots. The separate `stop_status` request verifies Emergency
Stop state, active workflows, slots, and cron health; it does not perform public HTTP probes.

It does not call mutating Cloudflare/Supabase/GitHub APIs or change deployments, database
state, tenant data, credentials, or runtime configuration. Both read-only actions still
require a valid authenticated Super Admin session and platform-admin authorization.
The Edge Function currently also requires its configured Supabase and GitHub environment
values before processing requests.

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
- `runtime_health` independently reads the SA05 scheduled-job heartbeat, the latest
  configured GitHub Actions workflow run, and bounded public HTTPS reachability for the
  two fixed app domains.
- Public reachability is labelled `public-http`; it proves only that the public endpoint
  returned an HTTP response. It does not prove Cloudflare deployment health, app-level
  readiness, database connectivity, or tenant functionality.
- The Super Admin UI launches runtime telemetry independently from Emergency Stop
  verification, so public probes cannot delay the `stop_status` response.
- Cloudflare Pages deployment metadata and Supabase control-plane/Edge health remain
  `unknown` until provider-authenticated read-only adapters and contract tests exist.
- A latest workflow-run status is not an independent worker heartbeat; the dedicated
  `worker-heartbeat` coverage remains `unknown`.
- Public probes do not follow redirects, do not retain response bodies or headers, use a
  5-second timeout, and never include URL, headers, or response content in findings.

## Next required work

1. Add a Cloudflare Pages deployment-metadata adapter for Super Admin and tenant app release
   status, using read-only permissions and keeping the two apps separate. Public root
   reachability probes are implemented separately and do not prove deployment health.
2. Implement a Supabase read-only adapter for project/Edge runtime health only after an
   explicit project/scope grant. Do not access or modify SV1/SV2 storage, backup, or tenant
   business data as part of this work.
3. Add an independent GitHub Actions worker heartbeat signal; the current latest-run status
   reader is not a substitute for a dedicated heartbeat. Do not dispatch, cancel, rerun, or
   approve workflows.
4. Add contract tests for provider response validation, tenant/app separation, credential
   redaction, stale evidence, and provider outage behavior.
5. Only after adapter evidence is complete should a provider be displayed as healthy.
   Unknown must remain visible when permissions or telemetry are unavailable.

## Acceptance rule

This PR delivers the bounded, read-only first stage only. Full infrastructure-health coverage
is not complete until the remaining provider adapters and independent heartbeat are connected
and verified. No Production deploy, DB migration, automatic remediation, workflow dispatch,
merge, or tenant-data access is authorized by this change.
