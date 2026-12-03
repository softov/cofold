---
title: The capability hands it to every command
status: done
depends:
  - task-01-the-runner-takes-the-environment.md
layer: "tools"
refs:
  - "[code://packages/tools/src/types/shell.ts#L1-L10](../../../../packages/tools/src/types/shell.ts#L1-L10) - `ShellOptions`, the capability's options"
  - "[code://packages/tools/src/shell.ts#L25-L67](../../../../packages/tools/src/shell.ts#L25-L67) - `shell()` and `shellTool`, where the option is read and handed on"
  - "[code://packages/tools/src/shell.test.ts#L20-L45](../../../../packages/tools/src/shell.test.ts#L20-L45) - the capability tests"
  - "[code://packages/tools/README.md#L77-L78](../../../../packages/tools/README.md#L77-L78) - the options the README lists for `shell()` and `execShell`"
---

## Objective

`shell({ env })` gives every command of the capability exactly that environment.
Without `env`, every command inherits `process.env`.
The tool keeps its name, its description, its instructions and its `subject`.

## Files

- `UPDATE: packages/tools/src/types/shell.ts:1-10` - `ShellOptions` gets `env?: NodeJS.ProcessEnv`, the whole environment each command runs with.
- `UPDATE: packages/tools/src/shell.ts:25-67` - `shell()` reads `options.env` and `shellTool` hands it to `execShell`.
- `UPDATE: packages/tools/src/shell.test.ts` - tests for the capability with an environment and without.
- `UPDATE: packages/tools/README.md:77` - the `shell({...})` line lists `env`, with one sentence on replacement and inheritance.

## Steps

1. Add `env?: NodeJS.ProcessEnv` to `ShellOptions`; its doc comment says every command runs with it, and its absence inherits `process.env`.
2. Add `env: NodeJS.ProcessEnv | undefined` to the args object of `shellTool`, and pass `options.env` from `shell()`.
3. In `shell_exec.execute`, spread the field into the `execShell` args only when `args.env` has a value, as `exactOptionalPropertyTypes` requires.
4. Add a test: a tool built with `shell({ env })` sees its variable and not the one left out; restore `process.env`.
5. Add a test: a tool built without `env` sees a variable set on `process.env`; delete the variable after the test.
6. Keep the tool's name, description, instructions and `subject` as they are, and keep the existing tests for them.
7. Update the README sentence for `shell({ timeoutMs, maxTimeoutMs, maxOutputChars, shell, env })` and say that without `env` a command inherits `process.env`.
8. Run `pnpm --filter @cofold/tools build`, `pnpm --filter @cofold/tools test` and `pnpm typecheck`.

## Validation

- `shell.test.ts`: `shell({ env: { COFOLD_SHELL_CAPABILITY: 'given' } })` prints `given` for a command, and a variable on `process.env` but absent from `env` prints `unset`.
- `shell.test.ts`: the tool built without `env` sees a variable set on `process.env`.
- `shell.test.ts`: the name, description and `subject` tests pass unchanged.
- `pnpm --filter @cofold/tools build`, `pnpm --filter @cofold/tools test` and `pnpm typecheck` pass.

## Resume

- 2026-12-02: implemented. `ShellOptions` has `env?: NodeJS.ProcessEnv`; `shell()` passes it to `shellTool`, which gives it to `execShell` when it is defined. Two tests added to `shell.test.ts`, and the README sentence updated. `pnpm --filter @cofold/tools build`, the tools tests (64) and `pnpm typecheck` pass.

