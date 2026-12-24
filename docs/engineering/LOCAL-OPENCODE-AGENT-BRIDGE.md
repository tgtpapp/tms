# Local OpenCode Agent Bridge (Windows)

## Purpose and trust boundaries

This bridge is a platform-only queue for an explicitly enrolled Windows workstation. The workstation polls Supabase over outbound HTTPS and runs a bounded code task through the local OpenCode CLI.

- This is not a ChatGPT MCP endpoint and does not give ChatGPT direct access to localhost.
- No inbound listener, public tunnel, port forwarding, remote shell, or public OpenCode server is created.
- Queue records contain code-task prompts and result summaries only. They have no tenant_id and must never contain tenant operational data.
- A Super Admin must explicitly enable the bridge and enqueue each task.
- Each enrolled device receives an independent 256-bit bearer token. Only SHA-256(token) is stored; plaintext is returned once.
- Device requests are authenticated by token hash. Admin requests require a valid Supabase Auth user and my_account_context.is_platform_admin=true.
- Queue tables live in a non-exposed schema, have RLS enabled, and deny direct public/authenticated access. Public-schema RPC wrappers are executable only by service_role.
- Supabase service-role credentials remain server-side and are never sent to OpenCode.
- Emergency Stop prevents new claims, cancels queued/running job records, and the local worker must poll the continue action to terminate an active process.

## Scope and limitations

The initial backend protocol supports one task at a time and bounded prompts/results. A Windows worker must pin its workspace to D:\\TMS, use only an allowlisted OpenCode invocation, enforce a timeout, poll cancellation, and never commit, push, merge, deploy, access tenant data, or run arbitrary commands supplied by the queue.

This branch now contains the database protocol, Edge Function gateway, and an initial Node.js Windows worker. The worker requires an explicitly configured HTTPS Edge Function URL, refuses a dirty D:\\TMS checkout and requires its current main to match origin/main exactly, creates an isolated local Git worktree, invokes only a resolved opencode.exe without a shell, denies shell/subagents/web/MCP and edits to secrets, workflow files, Git metadata, and its own policy/task files, rotates only through the listed free OpenCode models, polls Emergency Stop, enforces one overall 15-minute deadline across all free-model fallbacks, and removes the temporary worktree on success or failure. It requires a non-empty diff and reports success only after the backend acknowledges the result; the summary explicitly labels output as an unvalidated local draft. It still needs Windows execution tests and security review. The Super Admin Self-Healing screen now includes device enrollment, one-time token display, enable/stop, task enqueue, device revocation, and job status. Administrative mutations are written to the platform audit log. These controls still need browser tests and hosted integration tests. Lease recovery now has a finite retry budget (default 3, constrained to 1–5), expires stale leases without allowing a late heartbeat or finish to resurrect them, and marks exhausted jobs failed. These database guarantees have pgTAP assertions but still need crash/restart integration tests on Windows. Do not enable the hosted bridge until all gates are passed.

## Deployment gate

1. Verify platform_agent is not in Supabase exposed schemas and inspect all schema/table/function grants.
2. Test device token creation, invalid token, revoked device, concurrent polling, job ownership, and the finite retry limit.
3. Verify the 120-second job lease, heartbeat renewal, and stale-claim recovery under worker crash/restart.
4. Test Emergency Stop during an active OpenCode process and verify prompt termination.
5. Verify the Super Admin UI's device enrollment, one-time token display, explicit enable/stop, task enqueue, device revocation, status, and audit logging.
6. Pin the Windows workspace, deny OpenCode shell/subagent/web access unless separately approved, and enforce bounded runtime.
7. Run Supabase advisors, migration tests, Edge Function tests, and secret/log redaction checks.

Default settings are disabled and stopped. This branch does not deploy or mutate the hosted Supabase project.