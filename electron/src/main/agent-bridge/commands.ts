import { readCommandArgs } from '../../../../src/core/command-args';
import type { PluginManifest } from '../../../../src/core/plugin-manifest';
import { parseResourceUri } from '../../../../src/core/resource-uri';
import { MAX_NOTE_SEARCH_QUERY_LENGTH } from '../../../../src/lib/note-index';
import { parseWorkspaceId, type AgentActionInput, type AgentActionResult, type AgentEditorSnapshot } from '../../../../src/lib/agent-bridge';
import { getAgentActions, type AgentAction } from '../../../../src/lib/electron-actions';
import type { PluginCommands } from '../plugins/plugin-commands';
import { lineChanges } from '../../../../src/core/documents/line-changes';
import { minimalChange } from '../../../../src/core/documents/minimal-change';
import { CliError, readOptions, toLine, type CliAnswer, type CliInput } from './cli';
import type { AgentEditor, AgentTextChange } from './editor';
import { GUIDE } from './guide';
import { getTextVersion, type AgentNotes } from './notes';
import { PLUGIN_HELP, runPluginCommand } from './plugin-cli';
import type { AgentQuestions, AskUser } from './questions';
import { getAnswer, type AgentWindowResult } from './window';

/** The window used last. */
export type AgentWindow = {
  snapshot: () => Promise<AgentWindowResult<AgentEditorSnapshot>>;
  /** Why commands can't run now, by id. One that isn't there can. */
  listProblems: () => Promise<AgentWindowResult<Record<string, string>>>;
  runAction: (input: AgentActionInput) => Promise<AgentWindowResult<AgentActionResult>>;
};

type Dependencies = {
  notes: AgentNotes;
  editor: AgentEditor;
  window: AgentWindow;
  questions: AgentQuestions;
  plugins?: PluginCommands;
  /** The plugins that are on, built-in ones included. */
  listPlugins: () => Promise<PluginManifest[]>;
  /** Runs a plugin's command wherever the plugin handles it. */
  runPluginCommand: (commandId: string, args: unknown) => Promise<unknown>;
};

/** The most text of a selection that `state` gives; the rest is in the note. */
const MAX_SELECTION_LENGTH = 10_000;
const DEFAULT_LIST_LIMIT = 200;
const DEFAULT_SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 50;

/** Commands that stay with the user for now: HackDesk can't ask about one that an agent runs yet (RFC 0002, Plan). */
const LEFT_TO_USER: Partial<Record<AgentAction['effect'], string>> = {
  save: 'It saves, which is left to the user.',
  confirm: 'It can’t be undone or reaches outside HackDesk, so it is left to the user.',
};

/** What a command was called before RFC 0002, for an agent that still has the old skill in its context. */
const REPLACED: Record<string, string> = {
  status: 'hackdesk state',
  workspaces: 'hackdesk state',
  editor: 'hackdesk state, and hackdesk read for the text',
  draft: 'hackdesk new',
  propose: 'hackdesk edit <uri> --old <text> --new <text>',
  proposal: 'hackdesk state',
};

function readLimit(value: string | undefined, usual: number, most = Infinity) {
  if (value === undefined) return usual;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > most) {
    throw new CliError(`--limit must be a whole number from 1${most === Infinity ? '' : ` to ${most}`}.`, 2);
  }
  return limit;
}

function describeSelection(content: string, { from, text }: { from: number; text: string }) {
  return {
    line: content.slice(0, from).split('\n').length,
    text: text.slice(0, MAX_SELECTION_LENGTH),
    ...(text.length > MAX_SELECTION_LENGTH ? { length: text.length } : {}),
  };
}

/** Standard input is to come, and the hackdesk command runs again with it. */
class NeedsStdin extends Error {}

const toLines = (text: string) => text.replace(/\r\n?/g, '\n');

/** The one place in `text` with `old`. */
function findOnce(text: string, old: string) {
  let from = text.indexOf(old);
  if (from < 0) throw new CliError('The note doesn’t have the text of --old. It may have changed: read it again, and copy the text exactly.');
  const first = from;
  let count = 0;
  for (; from >= 0; from = text.indexOf(old, from + 1)) count += 1;
  if (count > 1) throw new CliError(`${count} places in the note have the text of --old. Give more of the text around it, so that only one does.`);
  return first;
}

const NOT_SAVED = 'It is not saved: the user sees it in HackDesk, and can undo it.';

/** One that asks for the note's URI itself gets it as that argument. */
const takesNote = (action: AgentAction) => action.effect !== 'never' && action.target === 'note' && !action.args?.properties.uri;

/** The arguments of a command as `help` and `commands` show them. */
function getUsage(action: AgentAction) {
  const args = action.effect === 'never' ? undefined : action.args;
  const note = takesNote(action) ? (action.id === 'open-note' ? ' --note <uri>' : ' [--note <uri>]') : '';
  return note + Object.entries(args?.properties ?? {}).map(([name, property]) => {
    const value = property.type === 'string' && property.enum ? property.enum.join('|') : `<${property.type === 'string' ? 'text' : property.type}>`;
    const usage = `--${name} ${value}`;
    return args?.required.includes(name) ? ` ${usage}` : ` [${usage}]`;
  }).join('');
}

/**
 * What the hackdesk command does for agents (RFC 0002). The command itself knows none of this: it passes on what it was
 * given, so a change here needs no new command.
 */
export function createAgentCommands({ notes, editor, window, questions, plugins, listPlugins, runPluginCommand: runInPlugin }: Dependencies) {
  const listActions = async () => getAgentActions(await listPlugins());
  const listOpenUris = async () => {
    const result = await window.snapshot();
    return result.status === 'answered' ? result.value.tabs.map(({ uri }) => uri) : [];
  };

  async function findAction(id: string) {
    const action = (await listActions()).find((candidate) => candidate.id === id);
    if (!action) throw new CliError(`There is no command ${id}. List them with: hackdesk commands`, 2);
    return action;
  }

  async function state() {
    const [result, workspaces] = await Promise.all([window.snapshot(), notes.listWorkspaces()]);
    if (result.status === 'no-window') return { window: false, workspaces };
    const { workspace, tabs, activeTab } = getAnswer(result);
    const note = activeTab?.uri
      ? { uri: activeTab.uri, title: activeTab.title, version: getTextVersion(activeTab.content), unsaved: activeTab.unsaved }
      : null;
    return {
      note,
      selection: note && activeTab?.selection ? describeSelection(activeTab.content, activeTab.selection) : null,
      tabs: tabs.map(({ uri, title, unsaved, active }) => ({ uri, title, unsaved, active })),
      workspace,
      workspaces,
    };
  }

  /** A note as the window shows it when it is the active one, so its text and version fit what `state` says. */
  async function read(given: string | undefined) {
    const result = await window.snapshot();
    const active = result.status === 'answered' ? result.value.activeTab : null;
    const uri = given ?? active?.uri;
    if (!uri && result.status === 'timed-out') getAnswer(result);
    if (!uri) throw new CliError('No note is open. Give the URI of one, from hackdesk list or search.');
    if (active?.uri === uri) return { uri, title: active.title, unsaved: active.unsaved, text: active.content };
    await notes.checkReadable(uri, listOpenUris);
    return { uri, ...await notes.open(uri) };
  }

  /** The folder of a Local Vault note, by which the window finds its workspace. */
  async function findVault(uri: string) {
    const ref = parseResourceUri(uri);
    if (ref?.scheme !== 'vault') return null;
    const settingsId = await notes.getVaultSettingsId(ref.vaultId);
    return settingsId === null ? null : { vaultId: ref.vaultId, settingsId };
  }

  async function change(uri: string, getEdits: (text: string) => AgentTextChange[], describe: () => string) {
    await notes.checkReadable(uri, listOpenUris);
    const { edits, onScreen } = await editor.change(uri, await findVault(uri), getEdits);
    if (edits.length === 0) return 'The note already has that text.\n';
    return `${describe()} ${NOT_SAVED}${onScreen ? '' : ' It is open in another workspace than the one on screen.'}\n`;
  }

  async function edit(args: string[]) {
    const { words, options } = readOptions('edit', args, { old: 'value', new: 'value' });
    if (words.length > 1) throw new CliError('Edit one note at a time.', 2);
    if (!options.old || options.new === undefined) throw new CliError('edit needs --old <text> and --new <text>. To replace all of a note, use write.', 2);
    const uri = words[0] ?? getAnswer(await window.snapshot()).activeTab?.uri;
    if (!uri) throw new CliError('No note is open. Give the URI of one, from hackdesk list or search.');
    const [old, next] = [toLines(options.old), toLines(options.new)];
    let line = 0;
    return change(uri, (text) => {
      const start = findOnce(text, old);
      line = text.slice(0, start).split('\n').length;
      if (old === next) return [];
      const { from, to, insert } = minimalChange(old, next);
      return [{ from: start + from, to: start + to, insert }];
    }, () => `Edited line ${line}.`);
  }

  async function write(args: string[], stdin: string | undefined) {
    const { words, options } = readOptions('write', args, { version: 'value' });
    if (words.length !== 1 || !options.version) throw new CliError('Run: hackdesk write <uri> --version <version>. hackdesk read <uri> --json gives the version.', 2);
    if (stdin === undefined) throw new NeedsStdin();
    if (!stdin.trim()) throw new CliError('Standard input has no text. write replaces the whole note with it.', 2);
    const next = toLines(stdin);
    return change(words[0], (text) => {
      if (getTextVersion(text) !== options.version) throw new CliError('The note has changed since that version. Read it again, and make your change in the new text.');
      return lineChanges(text, next);
    }, () => 'Replaced the text of the note.');
  }

  async function create(args: string[], stdin: string | undefined) {
    const { words, options } = readOptions('new', args, { title: 'value' });
    if (words.length > 0) throw new CliError('new takes the text of the note from standard input, and --title <text>.', 2);
    if (stdin === undefined) throw new NeedsStdin();
    if (!stdin.trim()) throw new CliError('Standard input has no text for the note.', 2);
    return `${await editor.create(options.title?.trim() || 'Untitled', toLines(stdin))}\n`;
  }

  async function runAction(action: AgentAction, note: string | null, args: Record<string, unknown>) {
    const done = getAnswer(await window.runAction({ commandId: action.id, note, args }));
    if ('error' in done) throw new CliError(done.error);
    return done.said;
  }

  /** Folders have another id in HackDesk's settings, by which a window opens them. */
  async function readWorkspaceArg(id: string) {
    const scope = parseWorkspaceId(id);
    if (!scope) throw new CliError(`There is no workspace ${id}. hackdesk state lists them.`, 2);
    if (scope.type === 'hackmd') return { workspace: id };
    const folder = await notes.getVaultSettingsId(scope.vaultId);
    if (!folder) throw new CliError(`There is no workspace ${id}. hackdesk state lists them.`, 2);
    return { workspace: id, folder };
  }

  async function run([id, ...rest]: string[]) {
    if (!id || id.startsWith('-')) throw new CliError('Give the id of a command. List them with: hackdesk commands', 2);
    const action = await findAction(id);
    const { words, options } = readOptions(id, rest);
    if (words.length > 0) throw new CliError(`Give each argument as --<name> <value>. Run: hackdesk help ${id}`, 2);
    if (action.effect === 'never') throw new CliError(`Only the user can run ${id}. ${action.notForAgents}`);
    const left = LEFT_TO_USER[action.effect];
    if (left) throw new CliError(`${left} Ask the user to choose “${action.label}” in HackDesk.`);

    let note: string | null = null;
    if (takesNote(action) && options.note !== undefined) {
      note = options.note;
      delete options.note;
      await notes.checkReadable(note, listOpenUris);
    }
    if (id === 'open-note' && note === null) throw new CliError('open-note needs --note <uri>.', 2);
    let args: Record<string, unknown>;
    try {
      args = readCommandArgs({ id, args: action.args }, options) ?? {};
    } catch (error) {
      throw new CliError((error as Error).message, 2);
    }

    if (!action.fromPlugin) return `${await runAction(action, note, id === 'focus-workspace' ? await readWorkspaceArg(args.workspace as string) : args)}\n`;
    if (note !== null) await runAction(await findAction('open-note'), note, {});
    const value = await runInPlugin(id, action.args ? args : undefined);
    const text = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
    return text ? `${text}\n` : `Done: ${action.label}.\n`;
  }

  /** Why a command can't run now, or null. */
  function getProblem(action: AgentAction, problems: AgentWindowResult<Record<string, string>>) {
    if (action.effect === 'never') return `Only the user can run it. ${action.notForAgents}`;
    const left = LEFT_TO_USER[action.effect];
    if (left) return left;
    if (problems.status === 'answered') return problems.value[action.id] ?? null;
    // A plugin may do without one.
    return problems.status === 'no-window' && !action.fromPlugin ? 'No HackDesk window is open.' : null;
  }

  async function listCommands(text: string) {
    const [actions, problems] = await Promise.all([listActions(), window.listProblems()]);
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const found = actions.filter(({ id, label, description }) => {
      const searched = `${id} ${label} ${description}`.toLowerCase();
      return words.every((word) => searched.includes(word));
    });
    if (found.length === 0) throw new CliError(`No command has ${text} in it.`);
    return found.map((action) => {
      const problem = getProblem(action, problems);
      return toLine([`${action.id}${getUsage(action)}`, action.effect, action.description || action.label, ...(problem ? [`Not now: ${problem}`] : [])]);
    }).join('');
  }

  async function help([about, ...rest]: string[]) {
    if (rest.length > 0) throw new CliError('Ask for help with one command at a time.', 2);
    if (about === undefined) return GUIDE;
    if (about === 'plugin') return PLUGIN_HELP;
    const line = GUIDE.split('\n').filter((candidate) => candidate.startsWith(`hackdesk ${about} `) || candidate === `hackdesk ${about}`);
    if (line.length > 0) return `${line.join('\n')}\n`;
    const action = await findAction(about);
    const problem = getProblem(action, await window.listProblems());
    const args = Object.entries(action.effect === 'never' ? {} : action.args?.properties ?? {})
      .flatMap(([name, { description }]) => (description ? [`  --${name}  ${description}`] : []));
    return [
      `hackdesk run ${action.id}${getUsage(action)}`,
      `${action.label}. ${action.description}`.trim(),
      ...(takesNote(action) ? ['  --note  The URI of the note. Without it, the active one.'] : []),
      ...args,
      `Effect: ${action.effect}.`,
      ...(problem ? [`Not now: ${problem}`] : []),
    ].join('\n') + '\n';
  }

  async function answer(name: string | undefined, args: string[], stdin: string | undefined, ask: AskUser): Promise<string> {
    switch (name) {
      case undefined:
      case 'help':
        return help(args);
      case 'state':
        if (args.length > 0) throw new CliError('state takes nothing more.', 2);
        return `${JSON.stringify(await state(), null, 1)}\n`;
      case 'list': {
        const { words, options } = readOptions(name, args, { workspace: 'value', limit: 'value' });
        if (words.length > 0) throw new CliError('list takes only options. To find a note, run: hackdesk search <text>', 2);
        const limit = readLimit(options.limit, DEFAULT_LIST_LIMIT);
        const all = await notes.list(options.workspace ?? null);
        const more = all.length - limit;
        return all.slice(0, limit).map(({ uri, title }) => toLine([uri, title])).join('')
          + (more > 0 ? `There are ${more} more. Use hackdesk search <text>, --workspace <id> or --limit <n>.\n` : '');
      }
      case 'search': {
        const { words, options } = readOptions(name, args, { workspace: 'value', limit: 'value' });
        const query = words.join(' ').trim();
        if (!query) throw new CliError('What should HackDesk look for? Run: hackdesk search <text>', 2);
        if (query.length > MAX_NOTE_SEARCH_QUERY_LENGTH) throw new CliError(`Search for at most ${MAX_NOTE_SEARCH_QUERY_LENGTH} characters.`, 2);
        const found = await notes.search(options.workspace ?? null, query, readLimit(options.limit, DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT));
        return found.map(({ uri, title, snippet }) => toLine([uri, title, snippet])).join('') || 'No notes found.\n';
      }
      case 'read': {
        const { words, flags } = readOptions(name, args, { json: 'flag' });
        if (words.length > 1) throw new CliError('Read one note at a time.', 2);
        const { text, ...note } = await read(words[0]);
        return flags.has('json') ? `${JSON.stringify({ ...note, version: getTextVersion(text), text })}\n` : text;
      }
      case 'edit':
        return edit(args);
      case 'write':
        return write(args, stdin);
      case 'new':
        return create(args, stdin);
      case 'commands':
        return listCommands(readOptions(name, args, {}).words.join(' '));
      case 'run':
        return run(args);
      case 'plugin':
        if (!plugins) throw new CliError('This HackDesk has no plugins.');
        return runPluginCommand(plugins, args, ask);
      default: {
        const now = Object.hasOwn(REPLACED, name) ? REPLACED[name] : undefined;
        throw new CliError(now ? `hackdesk ${name} is gone. Run: ${now}` : `HackDesk has no command ${name}. Run: hackdesk help`, 2);
      }
    }
  }

  async function answerQuestion(args: string[]) {
    const { words } = readOptions('answer', args, {});
    if (words.length !== 1) throw new CliError('Give the id of the question, which the command that asked printed.', 2);
    return questions.wait(words[0]);
  }

  const toFailure = (error: unknown): CliAnswer => ({
    exit: error instanceof CliError ? error.exit : 1, output: `${error instanceof Error ? error.message : String(error)}\n`,
  });

  return async ({ args: [name, ...args], stdin }: CliInput): Promise<CliAnswer> => {
    if (name === 'answer') return answerQuestion(args).catch(toFailure);
    return questions.run(async (ask) => {
      try {
        return { exit: 0, output: await answer(name, args, stdin, ask) };
      } catch (error) {
        if (error instanceof NeedsStdin) return { exit: 1, output: 'It needs standard input.\n', needsStdin: true };
        return toFailure(error);
      }
    });
  };
}
