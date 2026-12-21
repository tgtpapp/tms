# Repository instructions for AI coding agents

## Mandatory first step

Before inspecting, planning, editing, testing, reviewing, committing, or deploying any code in this repository:

1. Read the complete root-level `CLAUDE.md`. It is the canonical source of project rules and approved business decisions. Read `CLAUDE.md` once at the start of a session and apply it throughout; re-read only if the file changes or when switching to a different module.
2. Read the relevant module entry in `docs/MODULE-REGISTRY.md` (if present) and any linked module-specific instructions.
3. Treat these instructions as mandatory. Do not override, weaken, or silently reinterpret `CLAUDE.md`.
4. If instructions conflict, stop and report the exact conflict. Do not guess.

## Work and delivery rules

- Follow the repository's architecture, security, tenant-isolation, authorization, data-integrity, UI, and business rules in `CLAUDE.md`.
- Never expose secrets, tenant credentials, personal data, or production data in code, prompts, logs, commits, or test fixtures.
- Do not change production data, secrets, billing, permissions, authentication, destructive migrations, or deployment infrastructure/configuration without explicit owner approval. If a task genuinely requires changes to RLS, authentication, permissions, or destructive migrations, draft the migration/proposal file only and stop for explicit owner approval before applying it to the database. This restriction does not require separate approval for ordinary application code commits and Production deployments already authorized by `CLAUDE.md` section 10; do not reinterpret it as a PR, Preview, or manual-approval gate.
- For ordinary approved fixes, use the owner's requested direct-to-`main` iterative workflow when repository permissions permit it. Do not create a pull request merely by habit.
- If direct push is blocked, do not bypass branch protections or weaken security controls. Report the blocker and use the approved route.
- Stop-loop / retry limit: Do not blindly retry or oscillate between edits. If the same error or failed check persists after 2 consecutive fix attempts, stop editing, report the exact failure, what was tried, and ask the owner before making further changes.
- Do not claim a change is tested, deployed, or verified without evidence. Report the exact commit, checks performed, and deployment status.
- Keep changes scoped to the assigned task. Avoid unrelated refactors, duplicate branches, and duplicate pull requests.
- Do not use Gemini for coding, code editing, PR review, or code verification workflows. This restriction does not apply to Gemini features inside the running TMS application; follow `CLAUDE.md` for runtime AI behavior.

## Agent acknowledgement

At the start of each task, state that `AGENTS.md` and the applicable `CLAUDE.md` rules were read. If the tool cannot access either file, stop and ask for the instructions rather than proceeding from assumptions.

## Module and engineering memory references

- Read `docs/MODULE-REGISTRY.md` when assigning, locating, or changing a module. Treat GitHub as the live source of truth for branch and PR status; registry status is an index that must be refreshed when work changes.
- Search `docs/engineering/EVOLUTION-MEMORY.md` for relevant module, error, tool, or workflow lessons. Use only relevant entries and distinguish confirmed causes from hypotheses.
- Before publishing, inspect `git status --short` and the complete diff. Remove generated files (including Python bytecode/cache) unless required by the task. Do not weaken repository automation protections to make a publish pass.
- Use non-interactive commands in agent runners, bounded timeouts, and explicit defaults. Avoid commands that wait for terminal input or dump unbounded output.
- When a failure or meaningful new technique yields a reusable lesson, update Evolution Memory using its template. Keep it repository-only; never place tenant or user memory in this file.
