# Project Memory

## Project
- OpenCline is a fork of Cline focused on the CLI. Keep user-facing branding as OpenCline, including the executable name `opencline.exe` and custom icon assets.
- Repository uses Bun and TypeScript. Follow `AGENTS.md` and repository instructions; when SDK source changes, run `bun run build:sdk` before CLI tests.

## Decisions and conventions
- Keep the CLI usable from the terminal, including YOLO mode where supported, web search/fetch where enabled by configuration, and persistent memory.
- Global `MEMORY.md` and `USER.md` live in `%USERPROFILE%\\.cline\\`; project memory remains `.cline\\memory.md` under the active project directory. Put user preferences in `USER.md`, reusable agent/environment lessons in `MEMORY.md`, and workspace-specific decisions in project memory.
- Keep global memory project-agnostic. Record OpenCline implementation details and repository work here instead.

## Current memory implementation
- `apps/cli/src/runtime/memory.ts` provides a Hermes-style `memory` tool with add/replace/remove actions across `memory`, `user`, and `project` targets, duplicate detection, scoped limits, and basic injection-pattern screening.
- `MEMORY.md` is limited to 2,200 characters, `USER.md` to 1,375, and project memory to 2,200. All three bounded snapshots are injected at session start to keep the prompt prefix stable and token overhead predictable.
- The interactive TUI exposes the persistent memory tool in both plan and act modes. Changes are written immediately and appear in the next session's system prompt; there is no separate background review worker or full session-search tool yet.
- CLI commands: `opencline memory`, `opencline memory-global`, and `opencline memory-user`, supporting `--init`, `--path`, `--clear --yes`, `--add <note>`, and `--search <query>`.


## Latest improvements
- `apps/cli/src/runtime/session-archive.ts` adds a Hermes-style session archive (cold recall): past sessions stored as JSONL under `<clineDir>/data/sessions/`, searchable via `opencline session-search <query>`. Unlike prompt memory (bounded, frozen at session start), sessions persist across sessions for episodic recall.
