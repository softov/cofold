---
title: The shell takes an environment
domain: tools
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - "[code://packages/tools/src/types/shell.ts#L1-L32](../../../../packages/tools/src/types/shell.ts#L1-L32) - `ShellOptions` and `ShellExecArgs`, the two shapes that take `env`"
  - "[code://packages/tools/src/shell.ts#L25-L67](../../../../packages/tools/src/shell.ts#L25-L67) - `shell()` reads its options and builds `shell_exec`"
  - "[code://packages/tools/src/shell.ts#L70-L78](../../../../packages/tools/src/shell.ts#L70-L78) - `execShell` spawns the shell"
  - "[code://packages/tools/src/shell.test.ts#L39-L69](../../../../packages/tools/src/shell.test.ts#L39-L69) - the runner and capability tests"
  - "[code://packages/tools/README.md#L69-L78](../../../../packages/tools/README.md#L69-L78) - what the README says a host can set"
  - git://cf2637d - the last commit that holds the brief `.project/briefs/the-shell-takes-an-environment.md`, which this plan covers
  - npm://@earendil-works/pi-coding-agent@1.5.2 - `dist/core/tools/bash.js` L159-L165, pi's shell tool takes its environment from a spawn hook
---

## Goal

A host gives the `shell` capability of `@cofold/tools` the environment its commands run with.
Each command runs with exactly that environment, so a variable the host leaves out does not reach the command.
A host that gives no environment keeps today's behaviour: each command inherits `process.env`.
The environment is a plain object; a host that needs another one builds a new shell capability.

## Reconnaissance

The files read and the patterns to reuse are the `refs` above, each with its note.

### Searches performed

- `rg "ShellOptions|ShellExecArgs" packages examples --glob '*.ts'` - the two shapes, `shell()` and `execShell` are the only readers.
- `rg "spawn\(" packages/tools/src/shell.ts` - one spawn, for the command, with no `env`.
- `rg "shell\(" packages/tools/src/standard.ts` - `standardCapabilities` calls `shell()` with no options.
- `rg "NodeJS.ProcessEnv" packages` - the type the repository uses for an environment, in `@cofold/config`, copapo, store-file and mcp-client.

### Runtime path

```
shell({ env }) -> shellTool -> shell_exec.execute -> execShell({ env }) -> spawn({ env }) -> the command's environment
```

### Gaps

- `ShellOptions` and `ShellExecArgs` have no environment field.
- `execShell` gives no `env` to the spawn, so a host can add a variable with an `export` but cannot remove one.
- No test gives a command an environment, or checks that an absent environment is inherited.

## Answers

| What | Source | Task |
| --- | --- | --- |
| `env` is a plain object, never a function; a host that needs another environment builds a new shell capability | Softov, 2026-12-02, on the brief's open point: "Object only" | 01 |
| `ShellOptions` and `ShellExecArgs` take an optional `env`, the whole environment each command runs with | the brief's *The change*; Softov, 2026-12-02 | 01 |
| `env` is `NodeJS.ProcessEnv`, the type `spawn` takes | (defaulted: the runner hands the object to `spawn` unchanged) | 01 |
| A command runs with exactly the given `env`; cofold does not merge `process.env` into it | (defaulted: `spawn` replaces the child's environment, and the brief says the whole environment) | 01 |
| Without `env`, a command inherits `process.env`, as today | the brief's *The change* | 01 |
| `shell_exec` keeps its name, its description, its instructions and its `subject` | the brief's *The change* | 02 |

## Proposed architecture

- **Data flow** - `ShellOptions.env` -> `shell()` -> `shellTool` -> `execShell` -> the `env` of `spawn`; `ShellExecArgs.env` is the same object.
- **Layer responsibilities** - `@cofold/tools`: the two types, the wiring and the spawn call; no other package changes.
- **Source-of-truth files** - [`code://packages/tools/src/shell.ts`](../../../../packages/tools/src/shell.ts) and [`code://packages/tools/src/types/shell.ts`](../../../../packages/tools/src/types/shell.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The runner takes the environment](task-01-the-runner-takes-the-environment.md) | done | - |
| [02 - The capability hands it to every command](task-02-the-capability-hands-it-on.md) | done | 01 |

## Risks and tradeoffs

- `env: {}` is an empty environment, not a merge; a host that wants the runtime's variables, `PATH` first, copies them into the object.
- The capability keeps the object by reference; a host that mutates it changes later commands, so build a new capability for a new environment.
- `ToolsConfig` and `TOOLS_SCHEMA` do not take `env`; the brief asks only for the two option shapes, so a program's `tools` file cannot set it.
- The type comes from `@types/node`; the package already builds with `types: ["node"]`, so its declarations still need Node types.

## Resume state

- **Done so far:** tasks 01 and 02, on 2026-12-02.
- **Next action:** Softov's version bump and release of `@cofold/tools`; ahpd host plan `20261202-0142-a-spawned-agent-gets-an-allowlisted-env` task 07 follows the release.
- **Open questions:** none.
- **Watch out for:** `env` replaces the environment; do not merge `process.env`. `standardCapabilities` is unchanged and passes no `env`. The tool's words and `subject` stay.

## Final verification checklist

- [x] `execShell({ env })` runs the command with exactly that environment.
- [x] `shell({ env })` gives every command of the capability exactly that environment.
- [x] A command with no `env` inherits `process.env`.
- [x] `shell_exec` keeps its name, description, instructions and `subject`.
- [x] `pnpm --filter @cofold/tools build`, the tools tests and `pnpm typecheck` pass.
- [x] `plans/index.md` updated.
