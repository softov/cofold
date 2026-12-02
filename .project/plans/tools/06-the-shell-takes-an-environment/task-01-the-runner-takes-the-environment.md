---
title: The runner takes the environment
status: done
depends: []
layer: "tools"
refs:
  - "[code://packages/tools/src/types/shell.ts#L25-L32](../../../../packages/tools/src/types/shell.ts#L25-L32) - `ShellExecArgs`, the runner's arguments"
  - "[code://packages/tools/src/shell.ts#L70-L78](../../../../packages/tools/src/shell.ts#L70-L78) - the spawn of the command"
  - "[code://packages/tools/src/shell.test.ts#L47-L68](../../../../packages/tools/src/shell.test.ts#L47-L68) - the `execShell` tests"
---

## Objective

`execShell` runs the command with exactly the environment in `ShellExecArgs.env`.
Without `env`, the command inherits `process.env`, as today.

## Files

- `UPDATE: packages/tools/src/types/shell.ts:25-32` - `ShellExecArgs` gets `env?: NodeJS.ProcessEnv`, the whole environment the command runs with.
- `UPDATE: packages/tools/src/shell.ts:70-78` - the `spawn` options get `env: args.env`; `undefined` keeps the default inheritance.
- `UPDATE: packages/tools/src/shell.test.ts` - tests for the runner with an environment and without.

## Steps

1. Add `env?: NodeJS.ProcessEnv` to `ShellExecArgs`; its doc comment says the command runs with it, and its absence inherits `process.env`.
2. Pass `env: args.env` in the options of the `spawn` in `execShell`.
3. Add a test: `execShell` with `env` gives the command a variable, printed as `$NAME` on POSIX and `$env:NAME` on Windows.
4. Add a test: `execShell` with `process.env` copied and one variable removed leaves it unset; restore `process.env`.
5. Add a test: `execShell` without `env` sees a variable set on `process.env`; delete the variable after the test.
6. Run `pnpm --filter @cofold/tools build` and `pnpm --filter @cofold/tools test`.

## Validation

- `shell.test.ts`: `execShell({ env: { COFOLD_SHELL_TEST: 'given' } })` prints `given`.
- `shell.test.ts`: a variable on `process.env` but absent from `env` prints `unset`.
- `shell.test.ts`: a variable on `process.env` reaches a command whose args have no `env`.
- `shell.test.ts`: the existing runner tests pass unchanged.
- `pnpm --filter @cofold/tools build` and `pnpm --filter @cofold/tools test` pass.

## Resume

- 2026-12-02: implemented. `ShellExecArgs` has `env?: NodeJS.ProcessEnv`, and `execShell` passes `env: args.env` to the spawn. Three tests added to `shell.test.ts`: a given environment, a removed variable, and inheritance. `pnpm --filter @cofold/tools build` and the tools tests pass.

