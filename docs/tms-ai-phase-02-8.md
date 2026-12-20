# TMS AI — Phase 02.8: AI Collaboration / Multi-Agent Orchestration

Current deployment note: the no-Production-deploy statement below records the original Phase 02.8 acceptance boundary only. It is not a repository-wide release gate; subsequent safe additive changes follow `CLAUDE.md` section 10.


## Status and scope

This phase adds a tenant-scoped collaboration DAG over the existing AI Workforce tables and Phase 02.6 Execution Worker. It does not add a second queue, scheduler, provider, model runtime, or business-data writer.

- Migration: `20261227120000_tms_ai_phase_02_8_collaboration.sql`
- Forward Worker handoff fix: `20261227151000_tms_ai_worker_handoff_service.sql` (does not rewrite applied migrations)
- Forward completion replay guard: `20261227152000_tms_ai_worker_completion_replay.sql` (does not rewrite applied migrations)
- Database tests: `supabase/tests/database/102_tms_ai_phase_02_8_collaboration.test.sql`
- Existing execution path: `supabase/functions/ai-task-worker/index.ts`
- Existing task queue and leases: `public.ai_tasks` and the Phase 02.6 worker RPCs.

The existing applied 02.7 and 02.6 migration files are not rewritten. The repository currently has a physical dependency from the 02.6 worker migration onto 02.7 capability helpers; that historical dependency is preserved. Phase 02.8 follows the current main migration head; 02.9, 03.0 and 03.1 follow it in that order in the consolidated branch.

## Data model

### `ai_collaboration_runs`

One row per tenant-scoped collaboration request:

- Goal, creator, lifecycle status, deadline, maximum parallel tasks.
- Optional tenant-scoped idempotency key and request fingerprint.
- Structured final snapshot, error and timestamps.

### `ai_collaboration_tasks`

Maps each collaboration-local task key to one existing `public.ai_tasks` row. It does not duplicate task state, result, retries, leases or worker identity.

### `ai_collaboration_dependencies`

Directed dependency edges between child tasks in the same run and tenant. Composite foreign keys prevent cross-run and cross-tenant edges.

## Create contract

`public.ai_collaboration_create(goal, tasks, idempotency_key, max_parallel_tasks, deadline_at)`

Example task payload:

```json
[
  {
    "key": "inspect_trips",
    "agent_id": "AGENT_UUID",
    "title": "Inspect today's trip status",
    "scope": ["trip.read"],
    "depends_on": []
  },
  {
    "key": "summarize",
    "agent_id": "AGENT_UUID",
    "title": "Summarize the trip findings",
    "scope": ["trip.read"],
    "depends_on": ["inspect_trips"]
  }
]
```

The server validates the complete graph before creating child tasks:

- Payload maximum 256 KB; 1–32 tasks; task keys unique and bounded.
- At most 64 dependency edges and 16 explicit capabilities per task.
- Dependency references must exist; duplicate edges and self-dependencies are rejected.
- Cycles are rejected; maximum dependency depth is four edges.
- Maximum parallel execution is 1–8 tasks.
- Optional deadline must be in the next 24 hours.
- Each Agent must be active, belong to the caller's tenant, and pass `app.ai_agent_can(agent, capability)` for every explicit capability.
- Tenant and actor are derived from the authenticated session; client tenant/actor/permission values are not accepted.
- Repeated idempotency key + same fingerprint returns the existing run; reuse with a different request is rejected.

Every child task is created through the existing `public.ai_task_assign` RPC and then linked to the run. The Worker 02.6 Edge Function continues to execute each child task with the tenant-specific Gemini Vault secret.

Before a dependent task starts, the handoff returns only its direct prerequisites' structured results (maximum 128 KB). The human `ai_task_worker_handoff(task)` RPC remains restricted to the run creator or a tenant administrator; it does not expose the full run or unrelated task outputs. The Worker calls separate `ai_task_worker_handoff_internal(tenant, task, claim_token)` using its service client: it must have the outer PostgreSQL `service_role` context and a matching tenant/task/claim token with an unexpired lease. It does not need or impersonate the run creator's JWT. The Edge still verifies the invoking user's JWT, tenant-wide `ai.use` and `ai.task.assign`, and Agent capabilities before claim and again before start; business-data reads still use that verified user JWT. The Worker labels handoff as untrusted data so instructions embedded in a prior Agent's result are not treated as system instructions.

## State and execution

Run states:

`queued → running → waiting_approval → succeeded | partial | failed`

Any nonterminal state may be cancelled by an authorized human. Human cancellation also expires pending approvals for child tasks; a database guard blocks stale approvals after any run cancellation, including automatic deadline expiry. Terminal runs are not restarted.

Child task execution remains the existing 02.6 state machine:

`queued → claimed → running → waiting_approval | succeeded | failed | cancelled`

The Phase 02.8 replacement for `ai_task_worker_claim` adds only orchestration gates:

1. Acquire a transaction-scoped advisory lock for the run to serialize parallel claims.
2. Reject terminal/cancelled/expired runs.
3. Reject a child until every dependency is `succeeded`.
4. Enforce the run's `max_parallel_tasks` against unexpired leases only; an expired lease does not permanently consume a concurrency slot.
5. Continue with the original 02.6 lease, attempt counter, claim token, retry and audit behavior.

`ai_task_worker_start` checks run cancellation/deadline and dependency success again before transitioning the task to running. A failed/cancelled prerequisite cancels direct dependants; task triggers propagate this down the DAG. Existing 02.6 lease synchronization invalidates claim tokens on cancellation.

A proposal approval has a 24-hour expiry. Approval of a proposal completes the task; approval of an action queues it for the existing worker; rejection cancels it. Expired decisions are recorded as `het_han` with no human decision, and a stale decision cannot be reused. Worker completion replay returns the existing proposal only while the task is waiting and its approval is pending and unexpired, or while the task succeeded and the approval was granted; cancelled tasks and rejected/expired approvals are never replayed as success. A task failure does not cause a false successful run. The run becomes `partial` if at least one child succeeded and at least one child failed/cancelled; it becomes `failed` if no child succeeded. A pending approval places the run in `waiting_approval`. Approval decisions are made only through the existing human approval RPC.

## Security and governance

- RLS is enabled on all three new public tables; authenticated users receive SELECT only.
- Browser and `service_role` receive no direct INSERT/UPDATE/DELETE privileges on collaboration tables; all writes go through owner-owned RPCs/triggers.
- RPCs are SECURITY DEFINER with an empty search_path, explicit session/tenant/permission checks, and least-privilege EXECUTE grants.
- Run creation and cancellation require the existing `ai.task.assign` permission and `ai.use`.
- Read access requires `ai.use` and the current tenant.
- The worker-only claim/start and internal handoff RPCs remain executable only by `service_role`. The internal handoff checks the PostgreSQL outer role (not a spoofable JWT role claim), tenant/task binding, claim token and live lease; a missing/foreign token is denied and an expired lease is retryable by the Worker.
- The shared handoff implementation is private; the human handoff remains authenticated and creator/admin-only. Service handoff audit is not attributed to a human.
- No Agent can change its own permissions, approve itself, or write business tables.
- Collaboration writes are limited to orchestration metadata, existing task queue state, and audit records.
- Claim serialization uses an advisory transaction lock rather than locking the run row while locking a task row; this avoids a run/task lock-order deadlock with existing 02.6 completion/failure RPCs.
- Bulk cancellation uses a private transaction marker in the non-exposed `app` schema to suppress per-row aggregate triggers while child/approval locks are being acquired. It does not trust a client-controlled custom GUC.

## RPCs

- `ai_collaboration_create`: validate and create an idempotent DAG.
- `ai_collaboration_get`: read one run and its child/dependency snapshot within the caller tenant.
- `ai_collaboration_cancel`: cancel all nonterminal child tasks and preserve history.
- `ai_task_worker_handoff`: deliver only direct prerequisite results to the authorized run creator/tenant administrator.
- `ai_task_worker_handoff_internal`: service-only Worker handoff with tenant/task/claim/lease proof; same direct-only output and 128 KB cap.
- `ai_task_worker_claim` / `ai_task_worker_start`: extended existing 02.6 gates; no new runner.

## Verification required

The pgTAP suite covers:

- Tenant isolation and direct-write denial.
- Same-key idempotency and fingerprint conflict.
- Dependency ordering, cycle rejection, unknown dependency rejection.
- Human creator/admin access and assigner/viewer/cross-tenant denial; service handoff without a creator JWT, wrong/missing token, cross-tenant task, expired/missing lease, and role spoofing denial.
- Standalone Worker compatibility, direct-only parent output, aggregate 128 KB enforcement and recovery without breaking the DAG.
- Capability denial for an Agent without the requested capability.
- Parallel-task cap.
- Cancellation and claim-token invalidation through the existing worker state synchronization.
- Failure propagation to descendants and truthful run failure.
- Human approval boundary and prevention of requester self-approval.

CI must execute the migration chain from a clean test database, all pgTAP tests, Edge Function checks, TypeScript checks, and secret scanning. No Production migration or Edge Function deployment is part of this phase.

The Playwright acceptance path now drives the real `Phối hợp AI` UI against the local Supabase stack:
- A fixture creates three active Agents and a tenant Vault secret in the disposable CI database.
- The UI creates a root task and two sibling dependants; the Worker runs the root wave, then both dependent tasks.
- The deterministic Gemini-compatible provider echoes the server-built prompt so the test can verify that a dependent receives its direct prerequisite output and not its sibling's output.
- A second UI run produces a pending human approval, then cancellation must expire that approval.
- The only substituted boundary is the outbound Gemini HTTP response. Auth JWT validation, permission checks, tenant identity, Vault RPC, claim/start/heartbeat/handoff/succeed/fail RPCs, RLS, and task/run persistence remain real.
- CI passes `TMS_AI_E2E_DETERMINISTIC_PROVIDER=1` only through a temporary `supabase functions serve --env-file`; the provider refuses hosted Supabase URLs and only accepts the local CLI host/port pairs. The fake key is created only in the local disposable Vault.

## Not implemented / limitations

- The AI Command Center includes the `Phối hợp AI` panel for creating DAG runs, listing and refreshing runs, inspecting task/dependency results, executing ready waves, and cancelling active runs. Execution controls are shown only to the run creator or a tenant administrator; authorized task assigners can still request cancellation. The Playwright path covers the real three-Agent flow and approval cancellation; it must be run against the disposable Supabase stack and independently reviewed before acceptance.
- Final aggregation is a structured per-task snapshot. A separate summarizer Agent is not automatically invoked.
- A deadline is enforced when a worker claims or starts a child; there is no independent scheduler/cron in this phase.
- No automatic retry policy is added at the run level. Child retries remain bounded by the existing 02.6 Worker settings.

## Rollback

This migration is additive and has not been deployed. Before any future rollback, stop new run creation, cancel active runs through `ai_collaboration_cancel`, verify no child task is claimed/running, and export the collaboration audit/result history. Restore the original 02.6 definitions of `ai_task_worker_claim` and `ai_task_worker_start` from the 02.6 migration before removing the Phase 02.8 triggers/functions/tables. Do not delete existing `ai_tasks`, `ai_approvals`, or `ai_activity_log` history.
