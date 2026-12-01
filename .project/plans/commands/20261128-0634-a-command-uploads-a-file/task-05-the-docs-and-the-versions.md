---
title: The docs and the versions
status: implemented
depends: [task-02-the-transport-sends-multipart.md, task-03-the-reader-imports-multipart.md, task-04-a-file-needs-an-opt-in.md]
layer: "docs"
refs:
  - "[code://docs/commands/03-validation.md](../../../../docs/commands/03-validation.md) - the coercers, where `file` goes"
  - "[code://docs/commands/09-remote.md#L66-L95](../../../../docs/commands/09-remote.md#L66-L95) - *OpenAPI* and *Form bodies and authentication*"
  - "[code://docs/commands/07-mcp.md#L13-L71](../../../../docs/commands/07-mcp.md#L13-L71) - *Tool adapter* and *Serve over stdio*, where `allowFiles` goes"
  - "[code://packages/commands/package.json](../../../../packages/commands/package.json) - the version, chosen at release"
  - "[code://packages/remote/package.json](../../../../packages/remote/package.json) - the version, chosen at release"
  - "[code://packages/mcp/package.json](../../../../packages/mcp/package.json) - the version, chosen at release"
---

## Objective

The docs and the package READMEs say how a command uploads a file.
They say what `allowFiles` lets an agent do, and that a file command is not an HTTP route.
The three packages have versions chosen when this ships.

## Files

- `UPDATE: docs/commands/03-validation.md` - `coerce.file`, and that the transport checks the file.
- `UPDATE: docs/commands/09-remote.md:66-95` - multipart bodies, `files`, `maxFileBytes`, the body type order and the `contentType` hint.
- `UPDATE: docs/commands/07-mcp.md:13-71` - `allowFiles`, and what an agent can read with it.
- `UPDATE: packages/commands/README.md` - one line on `coerce.file`.
- `UPDATE: packages/remote/README.md` - one paragraph on uploads.
- `UPDATE: packages/mcp/README.md` - one line on `allowFiles`.
- `UPDATE: packages/commands/package.json` - the version, chosen when this ships.
- `UPDATE: packages/remote/package.json` - the version, chosen when this ships.
- `UPDATE: packages/mcp/package.json` - the version, chosen when this ships.

## Steps

1. Write the docs from the code as built, not from this plan.
2. Say in `07-mcp.md` that `allowFiles` lets an agent upload any file that the user can read.
3. Bump the versions chosen at release, and push no tag.

## Validation

- Every code sample in the changed pages matches a test or an example that runs.
- `pnpm check` is clean.

## Resume

- Built on 2026-12-01. `pnpm check` is clean: 95 test files and 1237 tests.
- `manifest.test.ts` has an end-to-end test for the final checklist: an OpenAPI multipart operation becomes a command, and `--file` sends the file through `httpTransport`.
- The versions are commands 0.3.1, remote 0.6.0 and mcp 0.4.0, chosen by Softov on 2026-12-01: "Patch commands". With commands 0.4.0, `@cofold/terminal` 0.5.1 and `@cofold/config` 0.3.1 keep the range `^0.3.0`, and s2cmd installs two copies of `@cofold/commands`. Then `instanceof CofoldError` in the terminal is false for an `ArgumentError` from the other copy.
- The code samples come from `http.test.ts`, `openapi.test.ts`, `index.test.ts` and `stdio.test.ts`.
- `07-mcp.md` has the new subsection *A file is opt-in* at the end of *Tool adapter*. `09-remote.md` has the new section *File uploads*.
