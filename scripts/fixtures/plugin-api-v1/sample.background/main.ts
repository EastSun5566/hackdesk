import { appendFileSync } from 'node:fs';
import {
  countWordsInText, definePlugin, fuzzySearch, minimalChange, splitFrontMatter,
  type CommandRun, type CommandRunOptions, type OpenedNote, type PluginDocument, type PluginMainApi, type ProvidedFolder, type ProvidedNote, type Provider, type TextEdit, type WillSaveListener,
} from '@hackdesk/plugin/main';

type Kept = ProvidedNote & { text: string; version: number };

/** Notes in memory, with all a provider can do. Each call is written down. */
function createProvider(log: (call: string) => void): Provider {
  const notes = new Map<string, Kept>([
    ['first', { id: 'first', title: 'First', text: '# First\n\nFirst body', version: 1, folder: 'box', updatedAt: Date.UTC(2026, 0, 2) }],
  ]);
  const folders = new Map<string, ProvidedFolder>([['box', { id: 'box', title: 'Box' }]]);
  let made = 0;
  const get = (id: string) => {
    const note = notes.get(id);
    if (!note) throw new Error(`There is no ${id}.`);
    return note;
  };
  const getFolder = (id: string) => {
    const folder = folders.get(id);
    if (!folder) throw new Error(`There is no folder ${id}.`);
    return folder;
  };
  return {
    list: () => ({ notes: [...notes.values()].map(({ id, title, folder, updatedAt }) => ({ id, title, folder, updatedAt })), folders: [...folders.values()] }),
    async read(id) {
      const note = notes.get(id);
      return note ? { title: note.title, text: note.text, revision: String(note.version) } : null;
    },
    write(id, { title, text, revision }) {
      const note = get(id);
      if (String(note.version) !== revision) return null;
      log(`write ${id} ${title}`);
      Object.assign(note, { title, text, version: note.version + 1 });
      return { revision: String(note.version) };
    },
    create({ title, text, folder }) {
      made += 1;
      const id = `made${made}`;
      notes.set(id, { id, title, text, folder, version: 1 });
      log(`create ${id} ${title} in ${folder}`);
      return { id, revision: '1' };
    },
    delete(id) {
      log(`delete ${id}`);
      notes.delete(id);
    },
    moveNote(id, folder) {
      log(`moveNote ${id} to ${folder}`);
      get(id).folder = folder;
    },
    createFolder({ title, parent }) {
      made += 1;
      const id = `made${made}`;
      folders.set(id, { id, title, parent });
      log(`createFolder ${id} ${title} in ${parent}`);
      return { id };
    },
    updateFolder(id, { title }) {
      log(`updateFolder ${id} ${title}`);
      getFolder(id).title = title;
    },
    moveFolder(id, parent) {
      log(`moveFolder ${id} to ${parent}`);
      getFolder(id).parent = parent;
    },
    deleteFolder(id) {
      log(`deleteFolder ${id}`);
      folders.delete(id);
    },
  };
}

export default definePlugin((hd: PluginMainApi) => {
  const file = process.env.SAMPLE_LOG;
  const log = (line: string) => { if (file) appendFileSync(file, `${line}\n`); };
  hd.providers.register('sample', createProvider(log));

  const addSuffix: WillSaveListener = (note: PluginDocument) => {
    const { yaml } = splitFrontMatter(note.text);
    if (yaml === null || note.text.includes('state: ' + hd.settings.get<string>('suffix'))) return null;
    const at = note.text.indexOf('state: ') + 'state: '.length;
    const edit: TextEdit = { from: at, to: note.text.indexOf('\n', at), insert: hd.settings.get('suffix') };
    return [edit];
  };
  hd.documents.onWillSave(addSuffix);
  const stopTelling = hd.documents.onWillSave(() => { throw new Error('This one was stopped.'); });
  stopTelling();
  hd.documents.onDidSave(({ uri, title, text }) => log(`saved ${uri.split(':')[0]} ${title} ${countWordsInText(text)}`));

  hd.settings.onDidChange(() => log(`suffix ${hd.settings.get('suffix')}`));
  hd.storage.onDidChange(() => log(`runs ${hd.storage.get<number>('runs')}`));
  hd.onStop(() => log('stopped'));

  hd.commands.handle('sample.background.edit', async (args) => {
    const note: OpenedNote = await hd.documents.open((args as { uri: string }).uri);
    const edited = await note.edit(minimalChange(note.text, `${note.text}\nFrom main`));
    await edited.edit([{ from: edited.text.length, insert: ', twice' }]);
  });
  const wait = async (by: unknown, { signal, progress }: CommandRun) => {
    const cancelled = new Promise((resolve) => { signal.addEventListener('abort', resolve); });
    progress(by);
    await cancelled;
    log(`waited for ${by}`);
  };
  hd.commands.handle('sample.background.wait', wait);
  hd.commands.handle('sample.background.report', async () => {
    await hd.storage.set('runs', (hd.storage.get<number>('runs') ?? 0) + 1);
    const controller = new AbortController();
    const options: CommandRunOptions = { signal: controller.signal, onProgress: () => controller.abort() };
    await hd.commands.run('sample.background.wait', 'main', options).catch(() => undefined);
    const token = await hd.secrets.get('token');
    const { echo } = await hd.commands.run('sample.window.echo', { text: 'from main' }) as { echo: { text: string } };
    hd.ui.notify('Sample is done', { description: 'In the background' });
    return `${token ?? 'no token'}, ${echo.text}, ${fuzzySearch([{ title: 'Alpha' }], 'alp', { primary: ({ title }) => title }).length} found`;
  });
});
