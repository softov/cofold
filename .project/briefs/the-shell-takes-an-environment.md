---
title: The shell takes an environment
created: 2026-12-02
refs:
  - git://a9ac4f3 - the commit of cofold the facts were checked at
  - git://56177b1ec - the commit of ahpd whose plan waits on this change
  - "[code://packages/tools/src/shell.ts#L25-L36](../../packages/tools/src/shell.ts#L25-L36) - `shell`, the capability, and the options it reads"
  - "[code://packages/tools/src/shell.ts#L70-L78](../../packages/tools/src/shell.ts#L70-L78) - `execShell` spawns with no `env`, so the command gets the whole `process.env`"
  - "[code://packages/tools/src/types/shell.ts#L1-L10](../../packages/tools/src/types/shell.ts#L1-L10) - `ShellOptions`: timeouts, output and the shell, no environment"
  - "[code://packages/tools/src/types/shell.ts#L25-L32](../../packages/tools/src/types/shell.ts#L25-L32) - `ShellExecArgs`, likewise"
  - npm://@earendil-works/pi-coding-agent@1.5.2 - `dist/core/tools/bash.js` L159-L165, pi's shell tool takes its environment from a spawn hook
---

# The shell takes an environment

Softov wants the `shell` capability of `@cofold/tools` to run its commands with an environment the host gives it (Softov, 2026-12-01).
ahpd gives every agent program a fixed list of the daemon's environment variables, so a provider key in the daemon's environment never reaches a command.
agent-cofold runs this capability inside ahpd's daemon, so today each command sees the daemon's whole environment.
This change is made and released here first, and task 07 of ahpd's plan `host/20261202-0142-a-spawned-agent-gets-an-allowlisted-env` waits on the release.

## What others do

- pi's shell tool builds each command's spawn context from `getShellEnv()`, and a spawn hook may replace its `env` (pi 1.5.2 `dist/core/tools/bash.js` L159-L165).
  ahpd uses that hook to give pi's commands the allowlisted environment.
- Node's `child_process.spawn` takes `env` as the child's whole environment, and inherits `process.env` when it is absent.

## What cofold has today

- `execShell` spawns the shell with `cwd`, `windowsHide`, `detached` and `stdio`, and no `env` ([`code://packages/tools/src/shell.ts#L70-L78`](../../packages/tools/src/shell.ts#L70-L78)).
  Every command inherits the whole `process.env`.
- `ShellOptions` and `ShellExecArgs` have no environment field ([`code://packages/tools/src/types/shell.ts#L1-L10`](../../packages/tools/src/types/shell.ts#L1-L10), [`code://packages/tools/src/types/shell.ts#L25-L32`](../../packages/tools/src/types/shell.ts#L25-L32)).
- A host that wants a variable set today writes an `export` line in front of each command, as ahpd's agent-cofold does.
  It can add a name that way, but it cannot take one away.
- `@cofold/tools` is at 0.4.2 on npm.

## Who writes

- `main` at `a9ac4f3` holds one uncommitted file, the brief `the-mcp-client-follows-a-hosts-sign-in.md`, which touches no code.
- Branch `pr-2` changes `packages/model-openai-compat` only.
- Branch `build/agents/36756252` holds no commit beyond `main` that touches `packages/tools`.
- copapo depends on `@cofold/tools` through the workspace, and ahpd's agent-cofold depends on `^0.4.2`.
  The new field is optional, so neither has to change.

## The change

- `ShellOptions` takes an optional `env`, the whole environment each command of the capability runs with.
- `ShellExecArgs` takes the same optional `env`, and `execShell` hands it to the spawn.
- When `env` is absent, a command inherits `process.env`, as today.
- The capability's tool, its name, its words and its `subject` stay as they are.

## Open points

- Whether `env` may also be a function asked once per command, so a host can change it while a session runs.
