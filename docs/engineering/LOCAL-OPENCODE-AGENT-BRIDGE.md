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

This branch currently contains the database protocol and Edge Function gateway only. It does not yet contain the Windows worker, Super Admin UI, lease recovery, audit UI, or end-to-end tests. Do not enable the hosted bridge until those are implemented and reviewed.

## Deployment gate

1. Verify platform_agent is not in Supabase exposed schemas and inspect all schema/table/function grants.
2. Test device token creation, invalid token, revoked device, concurrent polling, and job ownership.
3. Add stale-claim lease recovery before production use.
4. Test Emergency Stop during an active OpenCode process and verify prompt termination.
5. Add Super Admin UI with explicit confirmation, device revocation, status, and audit logging.
6. Pin the Windows workspace, deny OpenCode shell/subagent/web access unless separately approved, and enforce bounded runtime.
7. Run Supabase advisors, migration tests, Edge Function tests, and secret/log redaction checks.

Default settings are disabled and stopped. This branch does not deploy or mutate the hosted Supabase project.