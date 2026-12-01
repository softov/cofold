import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Harness } from '@textui/testing';
import { renderApp } from '@textui/testing';
import type { FakeStep } from '@cofold/agents/testing';
import type { ModelProvider, Tool } from '@cofold/agents';
import { createMemoryStore } from '@cofold/agents';
import { createChat } from '../chat.js';
import { rememberInto } from '../commands.js';
import { deleteFileTool, fakeProvider, gateTool, providerMap, testChat, testConfig } from '../testing.js';
import { createWarnings } from '../warnings.js';
import { registerCopapo } from './app.js';
import type { Info } from './info.js';
import { DRAFT, INFO, OPEN, SETTINGS } from './state.js';

async function settle(t: Harness, times = 12): Promise<void> {
  for (let i = 0; i < times; i++) await t.settle();
}

/** Settles until `text` is on screen, for what arrives on a timer (the catalogue refreshes 150 ms after a turn's last event); fails after `ms`. */
async function until(t: Harness, text: string, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!t.hasText(text)) {
    if (Date.now() > end) throw new Error(`"${text}" never appeared:\n${t.text()}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await settle(t, 2);
  }
}

/** The terminal sizes a layout test runs at: the default, and a narrow one under the shell's breakpoints. */
const SIZES = [{ width: 100, height: 30 }, { width: 60, height: 24 }];

async function screen(args: { script: FakeStep[]; tools?: Tool<any, any>[]; home?: string; workspace?: string; size?: { width: number; height: number } }): Promise<{ t: Harness; quit: () => boolean }> {
  const workspace = args.workspace ?? '/work';
  const { chat } = testChat({ script: args.script, workspace, ...(args.tools !== undefined ? { tools: args.tools } : {}), ...(args.home !== undefined ? { home: args.home } : {}) });
  let quit = false;
  const t = await renderApp({
    width: args.size?.width ?? 100,
    height: args.size?.height ?? 30,
    shell: 'workbench',
    theme: 'paper',
    onBoot: (app) => registerCopapo(app, {
      // A no-op `remember`: the machine's own configuration file is not these tests' to write; the one that writes builds its own copapo.
      copapo: { chat, config: testConfig(), workspace, home: args.home ?? '/nowhere', remember: async () => [] },
      onQuit: () => { quit = true; },
    }),
  });
  await settle(t);
  return { t, quit: () => quit };
}

describe('the screen', () => {
  for (const size of SIZES) {
    for (const [press, answer] of [['enter', true], ['tab enter', false], ['escape', undefined]] as const) {
      it(`asks to trust a folder not asked yet before the catalogue; ${press} answers ${String(answer)}, at ${size.width}x${size.height}`, async () => {
        const root = await realpath(await mkdtemp(join(tmpdir(), 'copapo-trust-screen-')));
        vi.stubEnv('XDG_CONFIG_HOME', join(root, 'xdg'));
        const { chat } = testChat({ script: [] });
        const { chat: trustedChat } = testChat({ script: [] });
        const base = { config: testConfig(), workspace: root, home: '/nowhere', remember: async () => [] };
        const reopened: boolean[] = [];
        try {
          const t = await renderApp({
            ...size,
            shell: 'workbench',
            theme: 'paper',
            onBoot: (app) => registerCopapo(app, {
              copapo: { ...base, chat, trust: { state: 'unasked', folder: root, gated: [join(root, '.cofold.json')], projectTrust: 'ask' }, trusted: false },
              reopen: (trusted) => { reopened.push(trusted); return { ...base, chat: trustedChat, trusted }; },
              onQuit: () => undefined,
            }),
          });
          await settle(t);
          expect(t.hasText('Trust this folder?')).toBe(true);
          expect(t.hasText('No sessions here yet')).toBe(false);
          t.pressAll(...press.split(' '));
          // The answer is written to the config file before the catalogue mounts, so the catalogue arrives after a file write.
          await until(t, 'No sessions here yet');
          expect(t.hasText('Trust this folder?')).toBe(false);
          expect(reopened).toEqual(answer === true ? [true] : []);
          const saved = await readFile(join(root, 'xdg', 'cofold', 'config.json'), 'utf8').then((text) => JSON.parse(text) as { trusted?: Record<string, boolean> }, () => undefined);
          expect(saved?.trusted?.[root]).toBe(answer);
          await t.unmount();
        } finally {
          vi.unstubAllEnvs();
          await rm(root, { recursive: true, force: true });
        }
      });
    }
  }

  for (const size of SIZES) {
    it(`shows a chat warning on a line above the key hints until the next action, and hands warnings back on close, at ${size.width}x${size.height}`, async () => {
      const written: string[] = [];
      const warnings = createWarnings((message) => written.push(message));
      const { chat } = testChat({ script: [] });
      const t = await renderApp({
        ...size,
        shell: 'workbench',
        theme: 'paper',
        onBoot: (app) => registerCopapo(app, { copapo: { chat, config: testConfig(), workspace: '/work', home: '/nowhere', remember: async () => [], warnings }, onQuit: () => undefined }),
      });
      await settle(t);
      warnings.warn('provider "local": connect ECONNREFUSED');
      await settle(t);
      const lines = t.lines();
      const warning = lines.findIndex((line) => line.includes('provider "local"'));
      const hints = lines.findIndex((line) => line.startsWith('↑↓'));
      expect(warning).toBeGreaterThan(-1);
      expect(hints).toBe(warning + 1);
      expect(written).toEqual([]);
      // The next action, here a new conversation, clears it.
      t.press('n');
      await settle(t);
      expect(t.hasText('provider "local"')).toBe(false);
      await t.unmount();
      warnings.warn('after');
      expect(written).toEqual(['after']);
    });
  }

  it('opens on the catalogue, starts a conversation on n, and shows the reply', async () => {
    const { t } = await screen({ script: [{ text: 'Hello back.' }] });
    expect(t.hasText('No sessions here yet')).toBe(true);
    t.press('n');
    await settle(t);
    expect(t.hasText('A new conversation')).toBe(true);
    t.type('Hello there');
    t.press('enter');
    await settle(t, 30);
    expect(t.hasText('Hello there')).toBe(true);
    expect(t.hasText('Hello back.')).toBe(true);
    // The catalogue knows about it now.
    t.press('escape');
    await settle(t);
    t.press('escape');
    await settle(t);
    await until(t, '1 in this workspace');
    expect(t.hasText('Hello there')).toBe(true);
    await t.unmount();
  });

  it('shows the confirmation block and approves it with a', async () => {
    const { tool, executions } = deleteFileTool();
    const { t } = await screen({ script: [{ toolCalls: [{ name: 'delete_file', input: { path: 'notes.txt' } }] }, { text: 'Gone.' }], tools: [tool] });
    t.press('n');
    await settle(t);
    t.type('Delete notes.txt');
    t.press('enter');
    await settle(t, 30);
    expect(t.hasText('Run delete_file?')).toBe(true);
    expect(t.hasText('1 waiting on you') || t.hasText('approve')).toBe(true);
    t.press('a');
    await settle(t, 30);
    expect(executions()).toBe(1);
    expect(t.hasText('Gone.')).toBe(true);
    expect(t.hasText('Run delete_file?')).toBe(false);
    await t.unmount();
  });

  it('shows the settings as chips, changes one through its picker, and starts the session with it', async () => {
    const { tool, executions } = deleteFileTool();
    const { t } = await screen({ script: [{ toolCalls: [{ name: 'delete_file', input: { path: 'a' } }] }, { text: 'Gone.' }], tools: [tool] });
    t.press('n');
    await settle(t);
    // One provider: the chip shows the model id alone.
    expect(t.hasText('scripted')).toBe(true);
    expect(t.hasText('fake/scripted')).toBe(false);
    expect(t.hasText('Ask before changes')).toBe(true);
    expect(t.hasText('No thinking')).toBe(true);
    // Tab to the permissions chip, open it, pick the third answer: Claude's four modes (cli/03 F8).
    t.pressAll('tab', 'tab', 'enter');
    await settle(t);
    expect(t.hasText('Bypass permissions')).toBe(true);
    expect(t.hasText('Every tool call runs')).toBe(true);
    expect(t.hasText("Don't ask")).toBe(true);
    t.pressAll('down', 'down', 'enter');
    await settle(t);
    expect(t.hasText('Bypass permissions')).toBe(true);
    expect(t.hasText('Ask before changes')).toBe(false);
    // The choice went with the first message: the destructive tool ran without asking.
    t.app.focus.focus('chat.composer');
    t.type('Delete a');
    t.press('enter');
    await settle(t, 30);
    expect(executions()).toBe(1);
    expect(t.hasText('Gone.')).toBe(true);
    await t.unmount();
  });

  it('with one provider the model chip lists its models at once', async () => {
    const { t } = await screen({ script: [{ text: 'Hi.' }] });
    t.press('n');
    await settle(t);
    // The model chip is the first one; enter opens its picker. One provider is no question, so the models come first.
    t.pressAll('tab', 'enter');
    await settle(t);
    expect(t.hasText('The other one')).toBe(true);
    t.pressAll('down', 'enter');
    await settle(t);
    expect(t.app.store.get<{ model?: string }>(SETTINGS)?.model).toBe('fake/other');
    expect(t.hasText('The other one')).toBe(false);
    expect(t.hasText('fake/')).toBe(false);
    await t.unmount();
  });

  it('with two providers the model chip asks the provider, then lists that provider\'s models only', async () => {
    const script: FakeStep[] = [{ text: 'Hi.' }];
    const config = testConfig({ providers: [{ id: 'fake', baseUrl: 'http://fake.invalid/v1' }, { id: 'second', baseUrl: 'http://second.invalid/v1' }] });
    const chat = createChat({
      store: createMemoryStore(), config, providers: providerMap(config, [fakeProvider(script), fakeProvider(script, 'brain')]), workspace: '/work', home: '/nowhere', agentsHome: '/nowhere/.agents', warn: () => {},
    });
    const t = await renderApp({
      width: 100,
      height: 30,
      shell: 'workbench',
      theme: 'paper',
      onBoot: (app) => registerCopapo(app, { copapo: { chat, config, workspace: '/work', home: '/nowhere', remember: async () => [] }, onQuit: () => undefined }),
    });
    await settle(t);
    t.press('n');
    await settle(t);
    t.pressAll('tab', 'enter');
    await settle(t);
    // The providers, and none of the models yet.
    expect(t.hasText('second')).toBe(true);
    expect(t.hasText('brain')).toBe(false);
    expect(t.hasText('The other one')).toBe(false);
    t.pressAll('down', 'enter');
    await settle(t);
    // The second provider's two models. Both providers list an "other" model; one row for it means one provider's.
    expect(t.hasText('brain')).toBe(true);
    expect(t.lines().filter((line) => line.includes('The other one'))).toHaveLength(1);
    t.press('enter');
    await settle(t);
    expect(t.hasText('second/brain')).toBe(true);
    await t.unmount();
  });

  it('a provider that is down is still offered, says why when chosen, and does not hide the other one', async () => {
    const down: ModelProvider = {
      id: 'down',
      listModels: async () => { throw new Error('connect ECONNREFUSED 10.255.10.10:1235'); },
      model: () => { throw new Error('never asked'); },
    };
    const config = testConfig({ providers: [{ id: 'local', baseUrl: 'http://10.255.10.10:1235/v1' }, { id: 'fake', baseUrl: 'http://fake.invalid/v1' }] });
    const chat = createChat({
      store: createMemoryStore(), config, providers: providerMap(config, [down, fakeProvider([{ text: 'Hi.' }])]), workspace: '/work', home: '/nowhere', agentsHome: '/nowhere/.agents', warn: () => {},
    });
    const t = await renderApp({
      width: 100,
      height: 30,
      shell: 'workbench',
      theme: 'paper',
      onBoot: (app) => registerCopapo(app, { copapo: { chat, config, workspace: '/work', home: '/nowhere', remember: async () => [] }, onQuit: () => undefined }),
    });
    await settle(t);
    t.press('n');
    await settle(t);
    t.pressAll('tab', 'enter');
    await settle(t);
    // Both providers, the dead one first as configured; nothing was asked of either yet.
    expect(t.hasText('local')).toBe(true);
    expect(t.hasText('fake')).toBe(true);
    // The dead one (the picker opens on the current model's provider, the live one, so one step up): its error on the status row, nothing to choose.
    t.pressAll('up', 'enter');
    await settle(t);
    expect(t.hasText('ECONNREFUSED')).toBe(true);
    expect(t.hasText('The other one')).toBe(false);
    // Escape is one question back: the providers again, and the live one lists as if the other did not exist.
    t.press('escape');
    await settle(t);
    expect(t.hasText('Which provider')).toBe(true);
    // The highlight opens on the provider in force, which is the live one.
    t.press('enter');
    await settle(t);
    expect(t.hasText('The other one')).toBe(true);
    await t.unmount();
  });

  it.each(SIZES)('offers the runtime commands, the skills and the client commands after a slash, each name once ($width x $height)', async (size) => {
    const home = await mkdtemp(join(tmpdir(), 'copapo-skills-'));
    await mkdir(join(home, 'skills', 'review'), { recursive: true });
    await writeFile(join(home, 'skills', 'review', 'SKILL.md'), ['---', 'name: review', 'description: Review the change', '---', 'Look hard.', ''].join('\n'));
    try {
      const { t, quit } = await screen({ script: [{ text: 'Reviewed.' }], home, size });
      t.press('n');
      await settle(t);
      // The runtime's `model` replaces the client's `compose.model` in the menu; the chip stays.
      t.type('/mod');
      await settle(t);
      expect(t.text().split('\n').filter((line) => /^\s*(▸\s*)?\/model\s{2,}/.test(line))).toHaveLength(1);
      // Each row is under the heading of its section: the runtime's commands, the skills, the screen's own.
      expect(headingAbove(t.text(), '/model')).toBe('Commands');
      // A command with an argument becomes the draft to finish.
      t.press('enter');
      await settle(t);
      expect(t.app.store.get(DRAFT)).toBe('/model ');
      t.app.store.set(DRAFT, '');
      await settle(t);
      // A skill without one is sent as it is picked.
      t.type('/rev');
      await settle(t);
      expect(t.hasText('Review the change')).toBe(true);
      expect(headingAbove(t.text(), '/review')).toBe('Skills');
      t.press('enter');
      await settle(t, 30);
      expect(t.hasText('Skill: review')).toBe(true);
      expect(t.hasText('Reviewed.')).toBe(true);
      t.type('/quit');
      await settle(t);
      expect(t.hasText('Quit')).toBe(true);
      expect(headingAbove(t.text(), '/quit')).toBe('Screen');
      t.press('enter');
      await settle(t);
      expect(quit()).toBe(true);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  it('while a turn runs, enter steers it and the Queue chip holds the draft as the next turn, shown as a queued row', async () => {
    const gate = gateTool();
    const { t } = await screen({
      script: [{ toolCalls: [{ name: 'wait_for', input: {} }] }, { text: 'Heard you.' }, { text: 'Next one done.' }],
      tools: [gate.tool],
    });
    t.press('n');
    await settle(t);
    t.type('Wait for me');
    t.press('enter');
    await gate.entered();
    await settle(t);
    expect(t.hasText('wait_for')).toBe(true);

    // The chip row leads with Queue while running; tab reaches it, enter queues the draft.
    t.type('Next one');
    t.pressAll('tab', 'enter');
    await settle(t);
    expect(t.hasText('queued')).toBe(true);
    expect(t.hasText('Next one')).toBe(true);
    expect(t.hasText('1 queued')).toBe(true);

    // Enter on the composer steers: the message lands in the running turn.
    t.app.focus.focus('chat.composer');
    t.type('Also, be brief');
    t.press('enter');
    await settle(t);
    gate.release();
    await settle(t, 40);
    expect(t.hasText('Also, be brief')).toBe(true);
    expect(t.hasText('Heard you.')).toBe(true);
    // The head started as the next turn once the first settled.
    expect(t.hasText('Next one done.')).toBe(true);
    expect(t.hasText('1 queued')).toBe(false);
    await t.unmount();
  });

  it('heads the conversation with what the session is: title and state, settings, place, when, id, turns and tokens (CLI-06.2)', async () => {
    const { t } = await screen({ script: [{ text: 'Hello back.' }] });
    t.press('n');
    await settle(t);
    expect(t.hasText('A new conversation. Say something below.')).toBe(true);
    expect(t.hasText('Session')).toBe(false);
    t.type('Hello there');
    t.press('enter');
    await settle(t, 30);
    const shown = t.text();
    const id = t.app.store.get<string>(OPEN) ?? '';
    expect(id).not.toBe('');
    for (const piece of ['Hello there', 'idle', 'scripted', 'Permissions', 'Ask before changes', 'Thinking     No thinking', 'Auto-compact off', 'Turns        1', 'Tokens       1 in, 1 out', 'Home         /nowhere', 'Workspace    /work', 'Started', `Session      ${id}`]) {
      expect(shown, piece).toContain(piece);
    }
    expect(shown).not.toContain('A new conversation.');
    expect(shown).not.toContain('fake/scripted');
    await t.unmount();
  });

  it('answers /status, /usage and /config as notices in the transcript, and /help in an overlay with the runtime commands first', async () => {
    const { t } = await screen({ script: [{ text: 'Hello back.' }], size: { width: 100, height: 40 } });
    t.press('n');
    await settle(t);
    t.type('Hello there');
    t.press('enter');
    await settle(t, 30);

    t.type('/status');
    t.press('enter');
    await settle(t, 30);
    expect(t.hasText('model        fake/scripted')).toBe(true);
    expect(t.hasText('workspace    /work')).toBe(true);
    expect(t.app.store.get<Info | null>(INFO) ?? null).toBeNull();

    t.type('/usage');
    t.press('enter');
    await settle(t, 30);
    // The runtime's table: the turn's row and the sums; never a price.
    expect(t.hasText('total')).toBe(true);
    expect(t.hasText('refused')).toBe(true);
    expect(t.hasText('$')).toBe(false);

    t.type('/config');
    t.press('enter');
    await settle(t, 30);
    expect(t.hasText('"baseUrl": "http://fake.invalid/v1"')).toBe(true);

    t.type('/help');
    t.press('enter');
    await settle(t);
    const lines = t.app.store.get<Info>(INFO)?.lines ?? [];
    const at = (name: string): number => lines.findIndex((line) => line.startsWith(`  /${name} `));
    expect(at('compact')).toBeGreaterThan(-1);
    expect(at('compact')).toBeLessThan(at('theme'));
    expect(lines.filter((line) => line.startsWith('  /model ')).length).toBe(1);
    expect(t.hasText('ctrl+q')).toBe(true);
    t.press('escape');
    await settle(t);
    await t.unmount();
  });

  it('exports the conversation, retries the last message, clears to a new one, and changes the theme', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'copapo-ws-'));
    try {
      const { t } = await screen({ script: [{ text: 'First.' }, { text: 'Second.' }], workspace });
      t.press('n');
      await settle(t);
      t.type('Say it');
      t.press('enter');
      await settle(t, 30);
      expect(t.hasText('First.')).toBe(true);

      t.type('/export');
      t.press('enter');
      await settle(t);
      expect(t.hasText('Written to')).toBe(true);
      const [file] = await readdir(workspace);
      expect(file).toMatch(/^copapo-.*\.md$/);
      expect(await readFile(join(workspace, file!), 'utf8')).toContain('## You\n\nSay it\n\n## copapo\n\nFirst.');
      t.press('escape');
      await settle(t);

      t.type('/retry');
      t.press('enter');
      await settle(t, 30);
      expect(t.hasText('Second.')).toBe(true);

      t.type('/theme');
      t.press('enter');
      await settle(t);
      t.type('workbench');
      await settle(t);
      t.press('enter');
      await settle(t);
      expect(t.hasText('Second.')).toBe(true);

      t.type('/clear');
      t.press('enter');
      await settle(t);
      expect(t.hasText('A new conversation')).toBe(true);
      expect(t.hasText('Second.')).toBe(false);
      await t.unmount();
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it('/compact folds the conversation into a summary turn and /autocompact on changes the setting', async () => {
    const { t } = await screen({ script: [{ text: 'Hello back.' }, { text: 'We said hello.' }] });
    t.press('n');
    await settle(t);
    t.type('Hello there');
    t.press('enter');
    await settle(t, 30);
    t.type('/compact');
    t.press('enter');
    await settle(t, 30);
    // The model's view: the compaction turn first, with the tokens before and after, then the tail it kept verbatim.
    expect(t.hasText('Compacted')).toBe(true);
    expect(t.hasText('Context compacted:')).toBe(true);
    expect(t.hasText('tokens to')).toBe(true);
    expect(t.hasText('We said hello.')).toBe(true);
    expect(t.hasText('Hello back.')).toBe(true);

    t.type('/autocompact on');
    t.press('enter');
    await settle(t, 30);
    expect(t.hasText('autocompact: on')).toBe(true);
    t.type('/status');
    t.press('enter');
    await settle(t, 30);
    expect(t.hasText('auto-compact on, at 25600 of 32000 tokens')).toBe(true);
    await t.unmount();
  });

  it('/skills lists the skills as a notice', async () => {
    const { t } = await screen({ script: [] });
    t.press('n');
    await settle(t);
    t.type('/skills');
    t.press('enter');
    await settle(t, 30);
    expect(t.hasText('/init  Write or refresh AGENTS.md')).toBe(true);
    await t.unmount();
  });

  it('quits on a second ctrl+c when nothing is running; one press only says so, and the window closes', async () => {
    const { t, quit } = await screen({ script: [] });
    t.press('ctrl+c');
    await settle(t);
    expect(quit()).toBe(false);
    expect(t.hasText('ctrl+c again to quit')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 900));
    await settle(t);
    expect(t.hasText('ctrl+c again to quit')).toBe(false);
    t.press('ctrl+c');
    await settle(t);
    t.press('ctrl+c');
    await settle(t);
    expect(quit()).toBe(true);
    await t.unmount();
  });

  it('asks before d deletes a session; escape keeps it, enter deletes it', async () => {
    const { t } = await screen({ script: [{ text: 'Hello back.' }] });
    t.press('n');
    await settle(t);
    t.type('Hello there');
    t.press('enter');
    await settle(t, 30);
    t.pressAll('escape', 'escape');
    await settle(t);
    await until(t, '1 in this workspace');
    t.press('d');
    await settle(t);
    expect(t.hasText('Delete "Hello there"?')).toBe(true);
    t.press('escape');
    await settle(t);
    expect(t.hasText('Delete "Hello there"?')).toBe(false);
    await until(t, '1 in this workspace');
    t.press('d');
    await settle(t);
    t.press('enter');
    await until(t, 'No sessions here yet');
    await t.unmount();
  });

  it('goes back to the sessions on left at the start of the field', async () => {
    const { t } = await screen({ script: [] });
    t.press('n');
    await settle(t);
    expect(t.hasText('A new conversation')).toBe(true);
    t.press('left');
    await settle(t);
    expect(t.hasText('No sessions here yet')).toBe(true);
    await t.unmount();
  });

  it('remembers a chip\'s pick in the configuration file, and the next new conversation starts from it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'copapo-screen-remember-'));
    const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(root, 'config') };
    const file = join(root, 'config', 'cofold', 'config.json');
    try {
      // What `openCopapo` builds: one `config` the chat reads and `remember` writes, over a temp home so the machine's own file is untouched.
      const config = testConfig();
      const chat = createChat({ store: createMemoryStore(), config, providers: providerMap(config, [fakeProvider([])]), workspace: root, home: '/nowhere', agentsHome: '/nowhere/.agents', warn: () => {} });
      const t = await renderApp({
        width: 100,
        height: 30,
        shell: 'workbench',
        theme: 'paper',
        onBoot: (app) => registerCopapo(app, { copapo: { chat, config, workspace: root, home: '/nowhere', remember: rememberInto({ config, cwd: root, env }) }, onQuit: () => undefined }),
      });
      await settle(t);
      t.press('n');
      await settle(t);
      expect(t.hasText('Ask before changes')).toBe(true);
      // The permissions chip, third answer (decision CLI-05.1: every chip pick is written back).
      t.pressAll('tab', 'tab', 'enter');
      await settle(t);
      t.pressAll('down', 'down', 'enter');
      await settle(t);
      expect(t.hasText('Bypass permissions')).toBe(true);
      expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ permissions: 'bypassPermissions' });
      expect(config.permissions).toBe('bypassPermissions');
      // Back to the catalogue and into another new conversation: it starts from the remembered mode, not the built-in default.
      // Three steps out: the picker closed onto the chip, escape there is back to the field, the field's is the transcript, and the transcript's is the screen.
      t.pressAll('escape', 'escape', 'escape');
      await settle(t);
      expect(t.hasText('No sessions here yet')).toBe(true);
      t.press('n');
      await settle(t);
      expect(t.hasText('Bypass permissions')).toBe(true);
      expect(t.hasText('Ask before changes')).toBe(false);
      await t.unmount();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

/** The section heading nearest above the row that holds `command` in the `/` menu. */
function headingAbove(text: string, command: string): string | undefined {
  const lines = text.split('\n');
  const at = lines.findIndex((line) => new RegExp(`(^|\\s)${command.replace('/', '\\/')}\\s`).test(line));
  for (let i = at - 1; i >= 0; i -= 1) {
    const word = lines[i]!.replace(/[│┃|]/g, '').trim();
    if (['Commands', 'Skills', 'Screen'].includes(word)) return word;
  }
  return undefined;
}
