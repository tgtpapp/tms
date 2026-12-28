# SA05 Runtime / Infrastructure Monitoring — Read-only rollout

## Scope and safety boundary

This addition is a read-only evidence evaluator. It does not issue requests to Cloudflare,
Supabase, GitHub Actions, tenant applications, or production hosts. It does not mutate
deployments, database state, tenant data, credentials, or runtime configuration.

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
- `stop_status` currently contributes only the authenticated SA05 scheduled-job heartbeat.
  The Super Admin UI shows the aggregate and explicitly counts unobserved provider signals
  as unknown.
- Cloudflare app/deployment signals, Supabase control-plane/Edge signals, and GitHub
  worker-heartbeat signals are intentionally unknown until their read-only adapters and
  provider permissions are implemented and tested.

## Next required work

1. Implement a Cloudflare read-only adapter for Super Admin and tenant app deployment/runtime
   metadata, with app-domain separation and no write scopes.
2. Implement a Supabase read-only adapter for project/Edge runtime health. Do not access or
   modify SV1/SV2 storage, backup, or tenant business data as part of this work.
3. Implement GitHub Actions worker heartbeat/status collection using read-only workflow
   permissions; do not dispatch, cancel, rerun, or approve workflows.
4. Add contract tests for provider response validation, tenant/app separation, credential
   redaction, stale evidence, and provider outage behavior.
5. Only after adapter evidence is complete should the dashboard display a provider as
   healthy. Unknown must remain visible when permissions or telemetry are unavailable.

## Acceptance rule

This work is partial until all required provider adapters are connected and verified.
No Production deploy, DB migration, automatic remediation, workflow dispatch, merge, or
tenant-data access is authorized by this change.
