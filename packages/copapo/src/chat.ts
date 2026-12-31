import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Agent, ApprovalPayload, Capability, Message, ModelAdapter, ModelInfo, ModelProvider, PendingRequest, RunHandle, RunOutcome, RunRecord, SkillSource, SlashCommand, StopReason } from '@cofold/agents';
import { AgentError, INTERRUPTED, INTERRUPTED_TOOL, listPromptCommands, listSkills, listSlashCommands, newId, resume, run, sessionUsage } from '@cofold/agents';
import { providerFor, splitModel } from '@cofold/model-openai-compat';
import type { McpClients, McpServerConfig } from '@cofold/mcp-client';
import { createMcpClients } from '@cofold/mcp-client';
import { mcp as mcpCapability } from '@cofold/tools';
import { fileSkillSource, readContextFiles } from '@cofold/store-file';
import { AGENT_ID, buildAgent } from './agent.js';
import { VERSION } from './app.js';
import { serversFor } from './servers.js';
import { contextFill, runtimeCommands } from './commands/runtime.js';
import { createQueues } from './queue.js';
import { checkRules } from './rules.js';
import { projectTurns, titleOf, viewOf } from './turns.js';
import type { Chat, ChatListener, ChatOptions, ModelRow, ProviderRow, Started } from './types/chat.js';
import type { Settings } from './types/settings.js';
import { PERMISSION_MODES, REASONING_LEVELS } from './types/settings.js';
import type { Compaction, Draft, SessionActivity, SessionRow, Snapshot } from './types/turn.js';

/** What a turn copapo cut writes, whatever the reason: the runtime's own words, which the screen shows as a notice (agent/09). */
const keepMarker = () => ({ turn: INTERRUPTED, tool: INTERRUPTED_TOOL });

/** Where a turn stops: what a `wait` is handed, replaced when the turn goes on (decision 122). */
interface Stop {
  outcome: Promise<RunOutcome>;
  resolve(outcome: RunOutcome): void;
}

function stopOf(): Stop {
  let resolve!: (outcome: RunOutcome) => void;
  const outcome = new Promise<RunOutcome>((done) => { resolve = done; });
  return { outcome, resolve };
}

interface Attached {
  handle: RunHandle;
  agent: Agent;
  /** The step being written, folded from `model.delta` (decision CLI-04.2); absent between steps. */
  draft?: Draft;
  /**
   * Where the turn stops next: a `run.finished`, the pause's `awaiting` included. A pause ends the step but not the
   * run, so the stopping point is replaced there and whoever waits again waits on the continuation (decision 122).
   */
  stop: Stop;
}

/** The package folder: `<here>/skills/<name>/SKILL.md` are the prompts copapo ships. */
const SHIPPED_ROOT = fileURLToPath(new URL('..', import.meta.url));


/**
 * The provider an agent built only to list its commands is given: listing reads the agent's lists and the
 * capabilities' prompts, never the model, so this model refuses every request.
 */
const LISTING_PROVIDER: ModelProvider = {
  id: 'copapo:listing',
  listModels: async () => [],
  model: ({ id }): ModelAdapter => ({
    id: 'copapo:listing',
    modelId: id,
    features: { tools: true, streaming: false, images: false, structuredOutput: false, reasoning: false },
    complete: () => Promise.reject(new AgentError({ code: 'invalid_options', message: 'the listing agent has no model' })),
  }),
};

/** Where a session's own choices live in the workspace kv; the same key on both backends, so `session set` reads one thing. */
export function settingsKey(sessionId: string): string {
  return `copapo/session/${sessionId}/settings`;
}

/**
 * The harness in this process, for both fronts.
 *
 * Nothing is cached but the attached run handles: every read projects the store, so the screen and
 * the shell agree by construction, and a session written by a process that died reads the same as
 * one written here. An attached run only wakes the listeners on each event.
 */
export function createChat(options: ChatOptions): Chat {
  const { store, config, providers, workspace, home } = options;
  const agentsHome = options.agentsHome ?? join(homedir(), '.agents');
  // In clash order: the project's `.agents/skills` up to the repository root and copapo's home, then the common
  // `~/.agents/skills`, then the skills copapo ships (`/init`, `/review`). Only the first source reads the project.
  const skillSources: SkillSource[] = [
    fileSkillSource({ root: home, walk: true, project: options.trusted !== false }),
    fileSkillSource({ root: agentsHome, project: false }),
    fileSkillSource({ root: SHIPPED_ROOT, project: false }),
  ];
  const warn = options.warn ?? ((message: string) => process.stderr.write(`copapo: ${message}\n`));
  // The MCP servers, held for the service's life: each starts at the first turn that needs it.
  const mcp = createMcpClients({
    servers: serversFor({ config, workspace, trusted: options.trusted !== false, warn }),
    clientInfo: { name: 'copapo', version: VERSION },
    warn,
  });
  /** Each session's own servers (`useServers`), with what they were made from so the same list is not restarted. */
  const sessionServers = new Map<string, { key: string; names: string[]; clients: McpClients }>();
  const attached = new Map<string, Attached>();
  /**
   * What each compaction did, by its summary message's id (cli/03 F1, F7): read from `context.compacted` as the run
   * emits it here, or once from the compacting run's events when the summary was written by another process.
   */
  const compactions = new Map<string, Compaction>();
  const listeners = new Set<ChatListener>();
  /** The first model the first provider listed, asked once; `config.model` is read live, a pick may change it (CLI-05.1). */
  let listedModel: string | undefined;
  /** Per-session choices, beside the session's other client state. */
  const kv = store.kv({ kind: 'workspace', workspace });

  const notify = (sessionId: string): void => {
    for (const listener of listeners) listener(sessionId);
  };
  /** The next turns, in memory (CLI-04.1); the head is said through the service when a turn settles, or at once while idle. */
  const queues = createQueues({
    start: (sessionId, head) => chat.say({ sessionId, text: head.text, ...(head.settings !== undefined ? { settings: head.settings } : {}) }),
    // Idle as `say` reads it: no decision pending, and no turn running in this process.
    idle: async (sessionId) => {
      const run = await newest(sessionId);
      return run?.status !== 'awaiting' && !(run?.status === 'running' && attached.has(sessionId));
    },
    warn,
    notify,
  });

  /** How long a provider gets to answer a listing before the screen is told it cannot be reached. */
  const LISTING_MS = 15_000;

  /**
   * The provider a model reference names (decision 123), copapo's own hint coming first: it names the variable and
   * copapo's file, which the library must not know.
   */
  function providerOf(ref: string): { provider: ModelProvider; modelId: string } {
    if (providers.size === 0) {
      throw new AgentError({ code: 'invalid_options', message: 'no provider is configured: set COFOLD_BASE_URL or add one to ~/.config/cofold/config.json' });
    }
    return providerFor(providers, ref);
  }

  /** The configured model, or the first the first provider lists; asked once, and only when a turn needs it. */
  async function modelRef(): Promise<string> {
    if (config.model !== undefined) return config.model;
    if (listedModel !== undefined) return listedModel;
    const first = config.providers[0];
    const provider = first !== undefined ? providers.get(first.id) : undefined;
    if (first === undefined || provider === undefined) {
      throw new AgentError({ code: 'invalid_options', message: 'no provider is configured: set COFOLD_BASE_URL or add one to ~/.config/cofold/config.json' });
    }
    const listed = await provider.listModels({ signal: AbortSignal.timeout(LISTING_MS) });
    const chosen = listed[0];
    if (chosen === undefined) throw new AgentError({ code: 'invalid_options', message: `provider "${first.id}" lists no models; set model in the configuration` });
    listedModel = `${first.id}/${chosen.id}`;
    return listedModel;
  }

  /** The configured prompt, then the context files: the common ones, then one per folder from the root down. */
  async function instructions(): Promise<string> {
    const files = await readContextFiles({ workspace, common: [join(agentsHome, 'AGENTS.md'), join(home, 'AGENTS.md')] });
    return [config.instructions, ...files.map((file) => file.text)].join('\n\n');
  }


  /** A patch, checked word by word; the model must name a configured provider, or be `''`, the word `settingsOf` uses for "unset". */
  function checkSettings(patch: Partial<Settings>): void {
    if (patch.model !== undefined && patch.model !== '') providerOf(patch.model);
    if (patch.permissions !== undefined && !PERMISSION_MODES.includes(patch.permissions)) {
      throw new AgentError({ code: 'invalid_options', message: `permissions must be one of ${PERMISSION_MODES.join(', ')}` });
    }
    if (patch.reasoning !== undefined && !REASONING_LEVELS.includes(patch.reasoning)) {
      throw new AgentError({ code: 'invalid_options', message: `reasoning must be one of ${REASONING_LEVELS.join(', ')}` });
    }
    if (patch.rules !== undefined) checkRules(patch.rules);
  }

  /**
   * Reads the store only: an empty `model` means "whatever the first provider lists first", which is
   * asked of the provider when a turn starts, never when a screen opens.
   */
  async function settingsOf(sessionId: string | undefined): Promise<Settings> {
    const own = sessionId === undefined ? undefined : await kv.get<Partial<Settings>>(settingsKey(sessionId));
    return {
      model: own?.model ?? config.model ?? listedModel ?? '',
      permissions: own?.permissions ?? config.permissions,
      ...(own?.rules !== undefined ? { rules: own.rules } : {}),
      reasoning: own?.reasoning ?? config.reasoning,
      autoCompact: own?.autoCompact ?? config.context.autoCompact,
    };
  }

  /** copapo's runtime commands (AGENT-03.6), over the service's own settings, skills and models. */
  const commands: SlashCommand[] = runtimeCommands({
    config, workspace, home,
    settings: (sessionId) => settingsOf(sessionId),
    configure: (sessionId, patch) => chat.configure(sessionId, patch),
    skills: () => chat.skills(),
    models: () => chat.models(),
  });

  async function agentFor(settings: Settings, sessionId?: string): Promise<Agent> {
    const model = settings.model === '' ? await modelRef() : settings.model;
    const { provider, modelId } = providerOf(model);
    settings = { ...settings, model };
    return agentWith(settings, provider, modelId, sessionId);
  }

  async function useServers(sessionId: string, servers: Record<string, McpServerConfig>): Promise<void> {
    const key = JSON.stringify(servers);
    const held = sessionServers.get(sessionId);
    if (held?.key === key) return;
    sessionServers.delete(sessionId);
    await held?.clients.close();
    if (Object.keys(servers).length === 0) return;
    sessionServers.set(sessionId, { key, names: Object.keys(servers), clients: createMcpClients({ servers, clientInfo: { name: 'copapo', version: VERSION }, warn }) });
  }

  /** The configured servers, less those the session replaces, then the session's own. */
  function serverCapabilities(sessionId: string | undefined): Capability[] {
    const own = sessionId !== undefined ? sessionServers.get(sessionId) : undefined;
    if (own === undefined) return [mcpCapability(mcp)];
    return [mcpCapability(mcp, { without: own.names }), mcpCapability(own.clients, { id: 'mcp-session' })];
  }

  async function agentWith(settings: Settings, provider: ModelProvider, modelId: string, sessionId?: string): Promise<Agent> {
    return buildAgent({
      config, settings, provider, modelId, store, home, workspace, skills: skillSources, instructions: await instructions(), commands, warn, capabilities: serverCapabilities(sessionId),
      ...(options.tools !== undefined ? { tools: options.tools } : {}),
    });
  }

  /**
   * Watches a handle to the run's end, waking the listeners on the way; detaches when the run ends, and the queue's
   * head starts. Three payloads are read here: `model.delta`, folded into the entry's draft and dropped at
   * `model.completed`, when the store holds the whole message (decision CLI-04.2); `context.compacted`, kept for the
   * notice (cli/03 F1); and `run.finished`, which stops the turn's wait, a pause included (decision 122). Everything
   * else only wakes.
   */
  function attach(sessionId: string, entry: Attached): void {
    attached.set(sessionId, entry);
    void (async () => {
      try {
        for await (const event of entry.handle.events) {
          if (event.type === 'model.delta') {
            const draft = entry.draft ??= { runId: event.runId, step: event.step, text: '', reasoning: '' };
            if (draft.step !== event.step) { draft.step = event.step; draft.text = ''; draft.reasoning = ''; }
            draft[event.kind] += event.text;
          } else if (event.type === 'model.completed') {
            delete entry.draft;
          } else if (event.type === 'context.compacted') {
            compactions.set(event.messageId, { runId: event.runId, before: event.estimatedTokens, after: event.afterTokens });
          } else if (event.type === 'run.finished') {
            const { resolve } = entry.stop;
            if (event.outcome.status === 'awaiting') entry.stop = stopOf();
            resolve(event.outcome);
          }
          notify(sessionId);
        }
      } catch (error: unknown) {
        warn(`session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    })();
    // `outcome` never rejects: every failure is a `failed` outcome.
    void entry.handle.outcome.then((outcome) => {
      if (attached.get(sessionId) === entry) attached.delete(sessionId);
      notify(sessionId);
      return queues.settled(sessionId, outcome.status);
    });
  }

  /**
   * The run in force: the one holding the session's writer (running or paused on a decision, in this
   * process or another), else the newest. The newest alone would hide a paused turn behind a run that
   * failed after it, and a run refused `writer_busy` by that very pause is exactly such a run.
   */
  async function newest(sessionId: string): Promise<RunRecord | undefined> {
    return inForce(await store.runs.list({ sessionId }), (await store.sessions.get({ sessionId }))?.activeWriterRunId);
  }

  function inForce(runs: RunRecord[], holder: string | undefined): RunRecord | undefined {
    return (holder !== undefined ? runs.find((run) => run.runId === holder) : undefined) ?? runs[0];
  }

  /**
   * What each summary in the transcript did, from the cache or from the events of the run that wrote it (newest
   * run first; the event names the summary). A summary whose event is not there yet is asked about again next time.
   */
  async function compactionsOf(sessionId: string, messages: Message[], runs: RunRecord[]): Promise<Record<string, Compaction>> {
    const found: Record<string, Compaction> = {};
    for (const summary of messages.filter((message) => message.source === 'summary')) {
      let compaction = compactions.get(summary.id);
      for (let i = runs.length - 1; compaction === undefined && i >= 0; i -= 1) {
        const run = runs[i]!;
        for (const event of await store.runs.listEvents({ sessionId, runId: run.runId })) {
          if (event.type !== 'context.compacted' || event.messageId !== summary.id) continue;
          compaction = { runId: run.runId, before: event.estimatedTokens, after: event.afterTokens };
          compactions.set(summary.id, compaction);
          break;
        }
      }
      if (compaction !== undefined) found[summary.id] = compaction;
    }
    return found;
  }

  async function requireSession(sessionId: string): Promise<void> {
    if ((await store.sessions.get({ sessionId })) === undefined) {
      throw new AgentError({ code: 'not_found', message: `session ${sessionId} is not there` });
    }
  }

  /**
   * The handle for the session's newest run: the one this process holds, or one attached here when it holds
   * none. A run left `awaiting` or `running` by a process that died is resumed, which is also its recovery.
   * The resumed handle reads from where the store's events end (decision 122), so the watcher follows the
   * continuation rather than replaying the pause it already answered.
   */
  async function recover(sessionId: string): Promise<{ handle: RunHandle; run: RunRecord }> {
    const run = await newest(sessionId);
    if (run === undefined) throw new AgentError({ code: 'not_found', message: `session ${sessionId} has no run` });
    const held = attached.get(sessionId);
    if (held !== undefined && held.handle.runId === run.runId) return { handle: held.handle, run };
    if (run.status !== 'awaiting' && run.status !== 'running') {
      throw new AgentError({ code: 'not_found', message: `session ${sessionId} is not waiting on anything` });
    }
    const agent = await agentFor(await settingsOf(sessionId), sessionId);
    const events = await store.runs.listEvents({ sessionId, runId: run.runId });
    const handle = resume({ agent, sessionId, runId: run.runId, afterSeq: events.at(-1)?.seq ?? 0, interrupted: keepMarker });
    attach(sessionId, { handle, agent, stop: stopOf() });
    steerHeld(sessionId, handle);
    return { handle, run };
  }

  /**
   * What was said while the turn paused (`Queued.steer`) goes into the resumed turn ahead of its next model
   * step. Refused `not_running` again (the turn paused once more, or ended, before that step) it waits on:
   * for the next resume, or as the next turn when the turn ended, as a steer the turn settled before does.
   */
  function steerHeld(sessionId: string, handle: RunHandle): void {
    for (const waiting of queues.list(sessionId)) {
      if (waiting.steer !== true) continue;
      queues.remove(sessionId, waiting.id);
      void handle.submit({ type: 'steer', text: waiting.text }).then(
        () => notify(sessionId),
        async (error: unknown) => {
          if (error instanceof AgentError && error.code === 'not_running') { await queues.add(sessionId, waiting); return; }
          warn(`session ${sessionId}: the held message did not go in: ${error instanceof Error ? error.message : String(error)}`);
        },
      );
    }
  }

  async function submitTo(sessionId: string, build: (requestId: string, run: RunRecord) => Parameters<RunHandle['submit']>[0] | Promise<Parameters<RunHandle['submit']>[0]>): Promise<void> {
    await requireSession(sessionId);
    const { handle, run } = await recover(sessionId);
    if (run.status !== 'awaiting' || run.pendingRequestId === undefined) {
      throw new AgentError({ code: 'not_found', message: `session ${sessionId} is not waiting on a decision` });
    }
    await handle.submit(await build(run.pendingRequestId, run));
  }

  /**
   * "Always, this session" (decision CLI-04.5): the approved tool joins the session's allow list, where `session rules`
   * shows it and every later call of it runs unasked, as Claude's `updatedPermissions` does; the harness's own
   * remembered approval (`alwaysApprove`) is not written by copapo.
   */
  async function allowAlways(sessionId: string, run: RunRecord, requestId: string): Promise<void> {
    const pending = await store.requests.get({ sessionId, runId: run.runId, requestId });
    if (pending?.kind !== 'approval') return;
    const { name } = pending.payload as ApprovalPayload;
    const held = (await kv.get<Partial<Settings>>(settingsKey(sessionId))) ?? {};
    const allow = held.rules?.allow ?? [];
    if (allow.some((rule) => rule.tool === name && rule.match === undefined)) return;
    await kv.set(settingsKey(sessionId), { ...held, rules: { ...held.rules, allow: [...allow, { tool: name }] } });
  }

  /** Writes a checked patch over the session's own settings; `model: ''` takes the session's own choice away rather than being one. */
  async function patchSettings(sessionId: string, patch: Partial<Settings>): Promise<void> {
    const held = (await kv.get<Partial<Settings>>(settingsKey(sessionId))) ?? {};
    const { model, ...rest } = patch;
    const next: Partial<Settings> = { ...held, ...rest };
    if (model === '') delete next.model;
    else if (model !== undefined) next.model = model;
    await kv.set(settingsKey(sessionId), next);
  }

  const chat: Chat = {
    settings: settingsOf,

    async configure(sessionId, patch) {
      await requireSession(sessionId);
      checkSettings(patch);
      await patchSettings(sessionId, patch);
      notify(sessionId);
      return settingsOf(sessionId);
    },

    async providers() {
      const chosen = config.model !== undefined ? splitModel(config.model)?.provider : undefined;
      return config.providers.map((provider, index): ProviderRow => ({
        id: provider.id,
        baseUrl: provider.baseUrl,
        key: provider.apiKey !== undefined,
        default: chosen !== undefined ? provider.id === chosen : index === 0,
      }));
    },

    async models({ provider: only } = {}) {
      if (providers.size === 0) {
        throw new AgentError({ code: 'invalid_options', message: 'no provider is configured: set COFOLD_BASE_URL or add one to ~/.config/cofold/config.json' });
      }
      if (only !== undefined && !providers.has(only)) {
        throw new AgentError({ code: 'invalid_options', message: `provider "${only}" is not configured; configured: ${[...providers.keys()].join(', ')}` });
      }
      const rows: ModelRow[] = [];
      for (const [id, provider] of providers) {
        if (only !== undefined && id !== only) continue;
        let listed: ModelInfo[];
        try {
          listed = await provider.listModels({ signal: AbortSignal.timeout(LISTING_MS) });
        } catch (error: unknown) {
          // Asked about this one: the error is the answer. Asked about all: one that is down must not hide the rest.
          if (only !== undefined) throw error;
          warn(`provider "${id}": ${error instanceof Error ? error.message : String(error)}`);
          continue;
        }
        // A server's own order is its catalogue's (OpenRouter's is by release); a person scans by name.
        for (const model of [...listed].sort((a, b) => a.id.localeCompare(b.id, 'en'))) rows.push({ ...model, provider: id, ref: `${id}/${model.id}` });
      }
      return rows;
    },

    skills: async () => [...(await listSkills({ sources: skillSources, workspace })).values()].map(({ entry }) => entry),

    async commands() {
      // Built on a model that is never called: the lists need no provider, so the menu opens without the network.
      const agent = await agentWith(await settingsOf(undefined), LISTING_PROVIDER, 'listing');
      const runtime = listSlashCommands(agent);
      const names = new Set(runtime.map((command) => command.name));
      // A runtime command wins over a skill of the same name, as the harness runs it.
      return [...runtime, ...(await listPromptCommands(agent, { workspace })).filter((command) => !names.has(command.name))];
    },

    async sessions() {
      const rows: SessionRow[] = [];
      for (const session of await store.sessions.list({ workspace, agentId: AGENT_ID })) {
        const run = await newest(session.sessionId);
        const messages = await store.sessions.listMessages({ sessionId: session.sessionId });
        rows.push({
          id: session.sessionId,
          title: titleOf(messages, session.sessionId),
          activity: activityOf(run),
          ...(session.workspace !== undefined ? { workspace: session.workspace } : {}),
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
        });
      }
      return rows;
    },

    async snapshot(sessionId, options) {
      const session = await store.sessions.get({ sessionId });
      if (session === undefined) throw new AgentError({ code: 'not_found', message: `session ${sessionId} is not there` });
      const all = await store.sessions.listMessages({ sessionId });
      // The screen shows what the model sees (cli/03 F1), with the commands typed; `--all` shows the whole transcript.
      const messages = options?.all === true ? all : viewOf(all);
      const listed = await store.runs.list({ sessionId });
      const runs = [...listed].reverse();
      const last = inForce(listed, session.activeWriterRunId);
      let pending: PendingRequest | undefined;
      if (last?.status === 'awaiting' && last.pendingRequestId !== undefined) {
        pending = await store.requests.get({ sessionId, runId: last.runId, requestId: last.pendingRequestId });
      }
      // How a run ended, from its last event: why it failed, or which limit stopped it (decision 97).
      const errors: Record<string, string> = {};
      const stopped: Record<string, StopReason> = {};
      for (const ended of runs.filter((run) => run.status === 'failed' || run.status === 'stopped')) {
        const events = await store.runs.listEvents({ sessionId, runId: ended.runId });
        const finished = events[events.length - 1];
        if (finished?.type !== 'run.finished') continue;
        if (finished.outcome.status === 'failed') errors[ended.runId] = finished.outcome.error.message;
        else if (finished.outcome.status === 'stopped') stopped[ended.runId] = finished.outcome.reason;
      }
      const draft = attached.get(sessionId)?.draft;
      const projected = projectTurns({
        messages, runs, pending, errors, stopped,
        compactions: await compactionsOf(sessionId, all, runs),
        ...(draft !== undefined ? { draft } : {}),
      });
      return {
        settings: await settingsOf(sessionId),
        queued: queues.list(sessionId),
        session: {
          id: sessionId,
          title: titleOf(all, sessionId),
          activity: activityOf(last),
          ...(session.workspace !== undefined ? { workspace: session.workspace } : {}),
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
        },
        turns: projected.turns,
        pending: projected.pending,
        running: last?.status === 'running' || last?.status === 'awaiting',
      } satisfies Snapshot;
    },

    async say({ sessionId, text, settings: patch }) {
      const id = sessionId ?? newId();
      if (patch !== undefined) checkSettings(patch);
      let running: Attached | undefined;
      if (sessionId !== undefined) {
        await requireSession(sessionId);
        const run = await newest(sessionId);
        if (run?.status === 'awaiting') {
          throw new AgentError({ code: 'writer_busy', message: `session ${sessionId} is waiting on a decision; approve, deny or answer it first` });
        }
        if (run?.status === 'running') running = attached.get(sessionId);
      }
      // A person spoke: whatever a cancel held back may start again on the next settle (CLI-04.1).
      queues.release(id);
      if (patch !== undefined) await patchSettings(id, patch);
      // A slash line waits for the running turn to settle and starts as its own turn, so the runtime reads it (AGENT-03.5).
      if (running !== undefined && text.startsWith('/')) {
        await queues.add(id, { text });
        return { sessionId: id, runId: running.handle.runId, queued: true } satisfies Started;
      }
      // A turn still running here takes the text as a steer (decision 95): it lands before the next
      // model step. A turn that settled first refuses it `not_running`, and the text starts a new one.
      if (running !== undefined) {
        try {
          await running.handle.submit({ type: 'steer', text });
          return { sessionId: id, runId: running.handle.runId, steered: true } satisfies Started;
        } catch (error: unknown) {
          if (!(error instanceof AgentError) || error.code !== 'not_running') throw error;
          // Refused because the turn paused on a decision, not because it ended: the turn still holds the
          // session, so a new run could not start; the text waits and goes in when the decision resumes it.
          if ((await newest(id))?.status === 'awaiting') {
            await queues.add(id, { text, steer: true });
            return { sessionId: id, runId: running.handle.runId, held: true } satisfies Started;
          }
        }
      }
      const agent = await agentFor(await settingsOf(id), id);
      const handle = run({ agent, session: id, workspace, input: text, interrupted: keepMarker });
      attach(id, { handle, agent, stop: stopOf() });
      notify(id);
      return { sessionId: id, runId: handle.runId } satisfies Started;
    },

    async usage(sessionId) {
      await requireSession(sessionId);
      return sessionUsage({ store, sessionId });
    },

    wait: async (sessionId) => {
      // Taken now, before any await: a `remove` or `cancel` issued right after must still settle this waiter.
      const current = attached.get(sessionId)?.stop.outcome;
      if (current !== undefined) return current;
      // Nothing attached yet: a queued head may be starting (its `say` awaits the settings first).
      await queues.starting(sessionId);
      return attached.get(sessionId)?.stop.outcome;
    },

    async queue({ sessionId, text, settings: patch, id }) {
      await requireSession(sessionId);
      if (patch !== undefined) checkSettings(patch);
      return queues.add(sessionId, { text, ...(patch !== undefined ? { settings: patch } : {}), ...(id !== undefined ? { id } : {}) });
    },

    async unqueue(sessionId, id) {
      await requireSession(sessionId);
      queues.remove(sessionId, id);
    },

    queued: async (sessionId) => queues.list(sessionId),

    approve: (sessionId, args) => submitTo(sessionId, async (requestId, run) => {
      if (args?.always === true) await allowAlways(sessionId, run, requestId);
      return { type: 'approve', requestId };
    }),
    deny: (sessionId, args) => submitTo(sessionId, (requestId) => ({ type: 'deny', requestId, ...(args?.reason !== undefined ? { reason: args.reason } : {}) })),
    answer: (sessionId, answers) => submitTo(sessionId, (requestId) => ({ type: 'answer', requestId, answers })),

    /**
     * Stop what the session is doing, through the handle this process holds whatever its status: a running
     * turn is aborted, one waiting on an approval or a question has the request denied and ends cancelled
     * with the interrupt marker (decision 120). A run left by a process that died is resumed here first.
     * Nothing queued starts after a cancel, until the person says something (CLI-04.1).
     */
    async cancel(sessionId) {
      await requireSession(sessionId);
      queues.hold(sessionId);
      const run = await newest(sessionId);
      const held = attached.get(sessionId);
      // The handle this process holds, but only while it still is the newest run: an older one must not be
      // cancelled for a run that has moved on (review fix 2).
      if (held !== undefined && (run === undefined || held.handle.runId === run.runId)) {
        held.handle.cancel({ reason: 'cancelled by the user' });
        return;
      }
      if (run?.status !== 'awaiting' && run?.status !== 'running') return;
      // A running run another live process is writing is theirs to stop: resuming it here would re-claim the lock
      // with the same runId and end it `interrupted` under them (review fix 2). An awaiting run holds no live work
      // and is recovered as before; a running one only when the process that claimed it is gone.
      if (run.status === 'running' && isAlive((await store.sessions.get({ sessionId }))?.activeWriterPid)) return;
      const { handle } = await recover(sessionId);
      handle.cancel({ reason: 'cancelled by the user' });
    },

    async remove(sessionId) {
      await requireSession(sessionId);
      const held = attached.get(sessionId);
      if (held !== undefined) {
        held.handle.cancel({ reason: 'session removed' });
        await held.handle.outcome;
      }
      await store.sessions.delete({ sessionId });
      await kv.delete(settingsKey(sessionId));
      queues.clear(sessionId);
      await useServers(sessionId, {});
      notify(sessionId);
    },
    useServers: (sessionId, servers) => useServers(sessionId, servers),

    async create() {
      const id = newId();
      await store.sessions.create({ sessionId: id, agentId: AGENT_ID, workspace });
      notify(id);
      return id;
    },

    async fork(sessionId) {
      await requireSession(sessionId);
      const run = await newest(sessionId);
      if (run?.status === 'running' || run?.status === 'awaiting') {
        throw new AgentError({ code: 'writer_busy', message: `session ${sessionId} has a turn in progress; wait for it or cancel it before forking` });
      }
      const messages = await store.sessions.listMessages({ sessionId });
      const id = newId();
      const last = messages.at(-1);
      const record = last === undefined
        ? await store.sessions.create({ sessionId: id, agentId: AGENT_ID, workspace })
        : await store.sessions.fork({ fromSessionId: sessionId, throughMessageId: last.id, sessionId: id });
      const own = await kv.get<Partial<Settings>>(settingsKey(sessionId));
      if (own !== undefined) await kv.set(settingsKey(id), own);
      notify(id);
      return {
        id,
        title: titleOf(messages, id),
        activity: 'idle',
        ...(record.workspace !== undefined ? { workspace: record.workspace } : {}),
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      } satisfies SessionRow;
    },

    async context(sessionId) {
      await requireSession(sessionId);
      // Built on a model that is never called, as `commands()` is: counting needs the agent's estimator, not the network.
      const agent = await agentWith(await settingsOf(sessionId), LISTING_PROVIDER, 'listing');
      const { used, size } = contextFill(agent, await store.sessions.listMessages({ sessionId }));
      return { used, size };
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    async close() {
      // A run waiting on a decision is left in the store (decision 122): leaving is not answering, and the run is
      // reached by `resume()` later, as `copapo say` then `copapo approve` does. This process lets go of it rather than
      // holding it, so a `resume()` here is not refused `writer_busy` afterwards (review fix 4). A turn still
      // working is cancelled, and both are waited for.
      const entries = [...attached.values()];
      for (const entry of entries) {
        if (entry.handle.status() === 'awaiting') entry.handle.detach();
        else entry.handle.cancel({ reason: 'copapo closed' });
      }
      await Promise.allSettled(entries.map((entry) => entry.handle.outcome));
      await Promise.all([mcp.close(), ...[...sessionServers.values()].map((one) => one.clients.close())]);
      sessionServers.clear();
    },
  };
  return chat;
}

/**
 * Whether the process that holds a writer claim is still there: signal 0 asks without touching it, and `EPERM`
 * means it exists but is somebody else's. No pid recorded (a memory store) reads as gone (review fix 2).
 */
function isAlive(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function activityOf(run: RunRecord | undefined): SessionActivity {
  switch (run?.status) {
    case 'running': return 'running';
    case 'awaiting': return 'awaiting';
    case 'failed': return 'failed';
    default: return 'idle';
  }
}
