---
title: Plans index
---

# Plans index

One row per plan; a plan is a folder with `plan.md` and one file per task.
Status: `draft` · `planned` · `active` · `built` · `dropped` (a task: `todo` · `doing` · `done` · `blocked` · `dropped`).
Format and rules: the `do-spec` skill in `.agents/skills/do-spec/`.

## commands

Reference: [00-commands.md](commands/00-commands.md)

| Plan | Priority | Status | Requires | Unblocks |
| --- | --- | --- | --- | --- |
| [02 - A program chooses its configuration layers and names its project file](commands/02-a-program-chooses-its-config-layers/plan.md) | high | built 2026-09-28 ([implemented.md](commands/02-a-program-chooses-its-config-layers/implemented.md)) | - | ahpd daemon/08 |
| [03 - A command typed without its required argument says which argument it needs](commands/03-a-missing-argument-is-named/plan.md) | medium | built 2026-10-06 ([implemented.md](commands/03-a-missing-argument-is-named/implemented.md)) | - | ahpd daemon/09 task 03 |
| [04 - An action declares what it does to what](commands/04-an-action-declares-what-it-does-to-what/plan.md) | high | built 2026-10-06 ([implemented.md](commands/04-an-action-declares-what-it-does-to-what/implemented.md)) | - | ahpd `/api/cli-manifest` resource explorer |
| [05 - @cofold/yaml writes the subset it reads](commands/05-yaml-writes-the-subset-it-reads/plan.md) | high | built 2026-10-11 ([implemented.md](commands/05-yaml-writes-the-subset-it-reads/implemented.md)) | - | ahpd plugin 45, ahpd host 80 |
| [06 - A failure has a JSON shape under --json](commands/06-a-failure-has-a-json-shape/plan.md) | medium | active 2026-10-18 (tasks 01-04 implemented; terminal 0.4.0 published) | - | ahpd daemon 32 |

Next free number in `commands`: `06`. The framework's open items live in [`/ROADMAP.md`](../../ROADMAP.md) until one is planned.

## agent

Reference: [00-agent.md](agent/00-agent.md)

| Plan | Priority | Status | Requires | Blocks |
| --- | --- | --- | --- | --- |
| [01 - Harness core](agent/01-harness-core/plan.md) (parent) | high | built 2026-10-15 ([implemented.md](agent/01-harness-core/implemented.md), [deferred.md](agent/01-harness-core/deferred.md)) | - | everything |
| [01-p5 - Steering, hook stop, thinking levels, streaming, context, usage](agent/01-harness-core-p5-streaming-context-usage/plan.md) | medium | built (2026-09-16; every task done) | 01 (p3) | - |
| [02 - Deferred tools: an index in the prompt, a definition on demand](agent/02-deferred-tools/plan.md) | high | built | 01 (p3) | the MCP client |
| [03 - Slash commands: runtime, prompt and client commands](agent/03-slash-commands/plan.md) | high | built 2026-10-11 ([implemented.md](agent/03-slash-commands/implemented.md), [deferred.md](agent/03-slash-commands/deferred.md)) | 01-p5 task 06, cli/02, cli/03 | cli/02's internal commands move here |
| [04 - Policy rules: allow, ask or deny per tool call, recorded on the run](agent/04-policy-rules/plan.md) | high | built (2026-09-16; every task done) | 01 (p3) | papo rule lists (cli) |
| [05 - A run answers its own pause](agent/05-a-run-answers-its-own-pause/plan.md) | high | built 2026-10-06 ([implemented.md](agent/05-a-run-answers-its-own-pause/implemented.md), [deferred.md](agent/05-a-run-answers-its-own-pause/deferred.md)) | - | ahpd drops its pause workarounds, after a cofold release |
| [06 - Permission modes and reasoning effort are library data](agent/06-modes-and-effort-are-library-data/plan.md) | medium | built 2026-10-06 ([implemented.md](agent/06-modes-and-effort-are-library-data/implemented.md), [deferred.md](agent/06-modes-and-effort-are-library-data/deferred.md)) | - | ahpd drops its mode and effort copies, after a cofold release |
| [07 - A steer carries image and text parts, not only a string](agent/07-a-steer-carries-images-and-text-parts/plan.md) | medium | built 2026-10-07 ([implemented.md](agent/07-a-steer-carries-images-and-text-parts/implemented.md), [deferred.md](agent/07-a-steer-carries-images-and-text-parts/deferred.md)) | - | ahpd plugin 36, steered attachments |
| [08 - A run's events are written in the order they were emitted](agent/08-a-runs-events-are-written-in-the-order-emitted/plan.md) | high | built 2026-10-09 ([implemented.md](agent/08-a-runs-events-are-written-in-the-order-emitted/implemented.md)) | - | ahpd plugin 40 task 02, after a store-file release |
| [09 - A cut turn says why it was cut](agent/09-a-cut-turn-says-why-it-was-cut/plan.md) | high | built 2026-10-15 ([implemented.md](agent/09-a-cut-turn-says-why-it-was-cut/implemented.md)) | - | ahpd's restart reads as the daemon's stop, after an agents release |

Next free number in `agent`: `10`.

## cli

Reference: [00-cli.md](cli/00-cli.md)

| Plan | Priority | Status | Requires | Blocks |
| --- | --- | --- | --- | --- |
| [01 - papo: the harness in a terminal](cli/01-papo/plan.md) | high | built (manual run against a model server pending) | agent/01 (p3), textui `@textui/chat` | the `cofold` program |
| [02 - papo slash commands](cli/02-papo-commands/plan.md) | high | built; wrong for the internal commands, superseded by agent/03 | cli/01, tools/01, agent/01-p5 task 06 | /mcp (MCP client) |
| [03 - papo on the Claude Agent SDK](cli/03-papo-claude/plan.md) | high | built (task 04's manual run on the real CLI owed) | cli/01, cli/02 | contra-validation of the harness; eight findings logged (F1-F8) |
| [04 - papo adopts the harness: steer and queue, partial text, the model's view, stop reasons, rules](cli/04-papo-harness-adoption/plan.md) | high | built 2026-09-16 ([implemented.md](cli/04-papo-harness-adoption/implemented.md), [deferred.md](cli/04-papo-harness-adoption/deferred.md)) | cli/01, agent/01-p5, agent/04 | - |

| [05 - papo remembers what a person chooses, asks the provider before the model, marks the cursor, opens a thought on click](cli/05-papo-defaults-picker-thought/plan.md) | high | built 2026-09-16 (tasks 01-05; [implemented.md](cli/05-papo-defaults-picker-thought/implemented.md)) | cli/01, cli/04, textui (linked) | - |
| [06 - papo says what a session used, in tokens, and heads the conversation with what the session is](cli/06-papo-usage-and-session-head/plan.md) | high | built 2026-09-18 ([implemented.md](cli/06-papo-usage-and-session-head/implemented.md)) | cli/04, cli/05, textui 0.6.1 | - |

Next free number in `cli`: `07`.

## tools

Reference: none yet (this plan is the domain's first).

| Plan | Priority | Status | Requires | Blocks |
| --- | --- | --- | --- | --- |
| [01 - @cofold/tools: the tools every agent gets](tools/01-standard-tools/plan.md) | high | built (manual run owed) | agent/01 (p3), cli/01 | a useful papo |
| [02 - Tools declare what they touch](tools/02-tools-declare-what-they-touch/plan.md) | high | built 2026-10-06 ([implemented.md](tools/02-tools-declare-what-they-touch/implemented.md), [deferred.md](tools/02-tools-declare-what-they-touch/deferred.md)) | - | ahpd drops its tool-name tables, after a cofold release |
| [03 - The library takes the configuration object](tools/03-the-library-takes-the-config-object/plan.md) | high | built 2026-10-06 ([implemented.md](tools/03-the-library-takes-the-config-object/implemented.md), [deferred.md](tools/03-the-library-takes-the-config-object/deferred.md)) | - | ahpd adopts the config exports, after a cofold release |
| [04 - A harness can turn off the rule that a write needs a read first](tools/04-a-harness-can-turn-off-read-before-write/plan.md) | high | built 2026-10-09 ([implemented.md](tools/04-a-harness-can-turn-off-read-before-write/implemented.md)) | - | ahpd plugin 40 task 09, after a release Softov makes |
| [05 - A write through a dangling link creates its target](tools/05-a-write-through-a-dangling-link-creates-its-target/plan.md) | high | built 2026-10-09 ([implemented.md](tools/05-a-write-through-a-dangling-link-creates-its-target/implemented.md)) | - | ahpd plugin 40, after a tools release |
| [06 - The shell takes an environment](tools/06-the-shell-takes-an-environment/plan.md) | high | active 2026-12-02 | - | ahpd host plan `20261202-0142-a-spawned-agent-gets-an-allowlisted-env` task 07, after a tools release |
| [20261202-0142 - The MCP client follows a host's sign-in](tools/20261202-0142-the-mcp-client-follows-a-hosts-sign-in/plan.md) | high | active 2026-12-02 (every task done; version and release are Softov's) | - | ahpd's pi and agent backends, after an mcp-client release |

Next free number in `tools`: `07`.

## Later domains (no plans yet)

`model` · `store` · `memory` · `transport` · `network` · `testing` · `documentation`.
Candidates already named in the parent plan's *Out of scope* list: code mode, guardrail package, subagent tool, network, SQLite and Durable Object stores (pluggable behind the `Store` contract; file store ships first in p3), JSON-RPC / WS / HTTP / MCP-server transports, `fromcofoldAction()`.
