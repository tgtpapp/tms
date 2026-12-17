# Repository instructions for AI coding agents

## Mandatory first step

Before inspecting, planning, editing, testing, reviewing, committing, or deploying any code in this repository:

1. Read the complete root-level `CLAUDE.md`. It is the canonical source of project rules and approved business decisions.
2. Read the relevant module entry in `MODULE-REGISTRY.md` (if present) and any linked module-specific instructions.
3. Search `docs/engineering/EVOLUTION-MEMORY.md` for lessons relevant to the assigned module, tool, error, workflow, and type of change. Read only relevant entries; do not load the entire history by default.
4. Treat these instructions as mandatory. Do not override, weaken, or silently reinterpret `CLAUDE.md`.
4. If instructions conflict, stop and report the exact conflict. Do not guess.

## Work and delivery rules

- Follow the repository's architecture, security, tenant-isolation, authorization, data-integrity, UI, and business rules in `CLAUDE.md`.
- Never expose secrets, tenant credentials, personal data, or production data in code, prompts, logs, commits, or test fixtures.
- Do not change production data, secrets, billing, permissions, authentication, destructive migrations, or deployment configuration without explicit owner approval.
- For ordinary approved fixes, use the owner's requested direct-to-`main` iterative workflow when repository permissions permit it. Do not create a pull request merely by habit.
- If direct push is blocked, do not bypass branch protections or weaken security controls. Report the blocker and use the approved route.
- Do not claim a change is tested, deployed, or verified without evidence. Report the exact commit, checks performed, and deployment status.
- Keep changes scoped to the assigned task. Avoid unrelated refactors, duplicate branches, and duplicate pull requests.
- Before publishing changes, inspect `git status --short` and the complete diff. Remove generated files (including Python bytecode/cache) unless explicitly required by the task. Do not weaken repository automation protections to make a publish pass.
- Use non-interactive commands in agent runners. Avoid commands that wait for terminal input; set bounded timeouts and explicit defaults.
- When a failure or meaningful new technique occurs, update Evolution Memory using its template. Separate confirmed root causes from hypotheses and include evidence links. Do not log secrets or sensitive payloads.
- Do not add Evolution Memory to the TMS application runtime. It is repository-only knowledge for coding agents.
- Do not use Gemini for coding, code editing, PR review, or code verification workflows. This restriction does not apply to Gemini features inside the running TMS application; follow `CLAUDE.md` for runtime AI behavior.

## Agent acknowledgement

At the start of each task, state that `AGENTS.md`, the applicable `CLAUDE.md` rules, and relevant Evolution Memory entries were read. If the tool cannot access either file, stop and ask for the instructions rather than proceeding from assumptions.
