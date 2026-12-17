# Repository instructions for AI coding agents

## Mandatory first step

Before inspecting, planning, editing, testing, reviewing, committing, or deploying any code in this repository:

1. Read the complete root-level `CLAUDE.md`. It is the canonical source of project rules and approved decisions.
2. Read the relevant module entry in `docs/MODULE-REGISTRY.md` and linked module instructions, when present.
3. Search `docs/engineering/EVOLUTION-MEMORY.md` for lessons relevant to the assigned module, tool, error, workflow, and type of change. Read only relevant entries; do not load the entire history by default.
4. Treat these instructions as mandatory. Do not override, weaken, or silently reinterpret `CLAUDE.md`.
5. If an instruction file is unavailable or rules conflict, stop and report the exact issue rather than guessing.

## Work and delivery rules

- Follow architecture, security, tenant-isolation, authorization, data-integrity, UI, and business rules in `CLAUDE.md`.
- Never expose secrets, tenant credentials, personal data, or production data in code, prompts, logs, commits, tests, or memory.
- Do not change production data, secrets, billing, permissions, authentication, destructive migrations, or deployment configuration without explicit owner approval.
- Use the assigned branch/PR and follow the repository's current GitHub workflow. Do not push directly to `main`, bypass protections, merge, or deploy Production without the required authorization and gates.
- Keep changes scoped. Avoid unrelated refactors, duplicate branches, and duplicate pull requests.
- Do not use Gemini for coding, code editing, PR review, or code verification. This restriction does not apply to Gemini features inside the running TMS application.
- Before publishing changes, inspect `git status --short` and the complete diff. Remove generated files (including Python bytecode/cache) unless explicitly required by the task. Do not weaken repository automation protections to make a publish pass.
- Use non-interactive commands in agent runners. Avoid commands that wait for terminal input; set bounded timeouts and explicit defaults.
- When a failure or meaningful new technique occurs, update Evolution Memory using its template. Separate confirmed root causes from hypotheses and include evidence links. Do not log secrets or sensitive payloads.
- Do not add Evolution Memory to the TMS application runtime. It is repository-only knowledge for coding agents.
- Never claim a change is tested, committed, pushed, merged, or deployed without evidence. Report exact commit SHA, checks performed, and deployment status.

## Agent acknowledgement

At the start of each task, acknowledge that `AGENTS.md`, the applicable `CLAUDE.md` rules, and relevant Evolution Memory entries were read. If the tool cannot access them, stop and report the missing file.
