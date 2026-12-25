import { expect, openPluginsPage, runCommand, test, type HackDesk } from './fixtures/hackdesk';
import { turnOnPlugin, writePluginFiles } from './fixtures/user-plugins';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const manifest = (more: Record<string, unknown> = {}) => JSON.stringify({
  id: 'acme.reading-time',
  version: '0.1.0',
  api: '1',
  title: 'Reading Time',
  description: 'Adds a reading time to Note Details.',
  contributes: {
    commands: [{ id: 'acme.reading-time.say', title: 'Say Reading Time' }],
    slots: [{ slot: 'details', id: 'acme.reading-time.details', title: 'Reading time' }],
  },
  permissions: ['notes.read'],
  ...more,
});

/** Uses React, its own second file and styles, and the package HackDesk provides. */
const ui = (label: string) => `
  import { useState } from 'react';
  import { countWordsInText, definePlugin } from '@hackdesk/plugin';
  import { minutes } from './minutes';
  import './ui.css';

  export default definePlugin((hd) => {
    hd.commands.handle('acme.reading-time.say', () => hd.ui.notify('${label}: ' + minutes(countWordsInText(hd.documents.active()?.text ?? '')) + ' min'));
    hd.slots.render('acme.reading-time.details', () => {
      const [count, setCount] = useState(0);
      return <button className="reading-time" onClick={() => setCount(count + 1)}>${label} {count}</button>;
    });
  });
`;

const writePlugin = (home: string, files: Record<string, string>, id = 'acme.reading-time') => writePluginFiles(home, id, files);

const readingTime = (label = 'Reads in') => ({
  'plugin.json': manifest(),
  'ui.tsx': ui(label),
  'minutes.ts': 'export const minutes = (words: number): number => Math.max(1, Math.round(words / 200));',
  'ui.css': '.reading-time { color: rgb(1, 2, 3); }',
});

test('runs a plugin of the user once they allow it, and the new version once they reload it', async ({ hackdesk }) => {
  const app = await hackdesk({ vault: { 'Note.md': '# Note\n\nSome words' } });
  const { page, home } = app;
  await page.getByRole('treeitem', { name: /^Note/ }).first().click();
  await writePlugin(home, readingTime());

  const settings = await openPluginsPage(app);
  const row = settings.getByRole('listitem').filter({ hasText: 'Reading Time' });
  await expect(row).toContainText('New');
  await expect(settings.getByRole('button', { name: /^Reset Plugins/ })).toHaveCount(0);
  const toggle = row.getByRole('switch', { name: 'Reading Time' });

  // Saying no leaves it off, and nothing of it ran.
  await toggle.click();
  const question = page.getByRole('alertdialog', { name: 'Turn on “Reading Time”?' });
  await expect(question).toContainText('Your notes (read)');
  await expect(question).toContainText('acme.reading-time');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await question.getByRole('button', { name: 'Turn On' }).click();
  await expect(toggle).toBeChecked();
  await expect(row).not.toContainText('New');
  await page.keyboard.press('Escape');

  await runCommand(page, 'Say Reading Time');
  await expect(page.getByText('Reads in: 1 min')).toBeVisible();
  await page.getByRole('button', { name: 'Expand note details' }).click();
  const button = page.getByRole('button', { name: /^Reads in/ });
  await button.click();
  await expect(button).toHaveText('Reads in 1');
  await expect(button).toHaveCSS('color', 'rgb(1, 2, 3)');

  // The files change; what runs doesn't, until the user reloads it.
  await writePlugin(home, { 'ui.tsx': ui('Takes').replace('</button>', '</button') });
  await openPluginsPage(app);
  await expect(row).toContainText('Files changed');
  await row.getByRole('button', { name: 'Reload Reading Time' }).click();
  await expect(row.getByRole('alert')).toContainText('The new files have an error. 0.1.0 keeps running.');
  await expect(row.getByRole('alert')).toContainText(/ui\.tsx:\d+:\d+ /);
  await expect(page.getByRole('button', { name: 'Reads in 1', includeHidden: true })).toHaveCount(1);

  // The next version uses more, so HackDesk asks first.
  await writePlugin(home, { 'ui.tsx': ui('Takes'), 'plugin.json': manifest({ version: '0.2.0', permissions: ['notes.read', 'network'] }) });
  await row.getByRole('button', { name: 'Reload Reading Time' }).click();
  const more = page.getByRole('alertdialog', { name: 'Reload “Reading Time”?' });
  await expect(more).toContainText('Version 0.2.0 uses more than 0.1.0.');
  await expect(more).toContainText('The network');
  await expect(more).not.toContainText('Your notes');
  await more.getByRole('button', { name: 'Reload' }).click();
  await expect(row).toContainText('0.2.0');
  await expect(row.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Takes 0', includeHidden: true })).toHaveCount(1);

  // It runs again after a restart, and goes at once when turned off or removed.
  await page.keyboard.press('Escape');
  const again = await app.restart();
  await runCommand(again.page, 'Say Reading Time');
  await expect(again.page.getByText('Takes: 1 min')).toBeVisible();
  await openPluginsPage(again);
  const rowAgain = again.page.getByRole('listitem').filter({ hasText: 'Reading Time' });
  await rowAgain.getByRole('switch').click();
  await expect(rowAgain.getByRole('switch')).not.toBeChecked();
  await expect(again.page.getByRole('button', { name: /^Takes/, includeHidden: true })).toHaveCount(0);
  await rowAgain.getByRole('switch').click();
  await expect(rowAgain.getByRole('switch')).toBeChecked();
  await rowAgain.getByRole('button', { name: 'Remove Reading Time' }).click();
  await again.page.getByRole('alertdialog', { name: 'Remove “Reading Time”?' }).getByRole('button', { name: 'Remove' }).click();
  await expect(again.page.getByText('No plugins yet')).toBeVisible();
  expect(await readdir(join(home, '.hackdesk/plugins'))).toEqual([]);
  expect(JSON.parse(await readFile(join(home, '.hackdesk/plugins.json'), 'utf8'))).toEqual({});
});

test('starts without the user\'s plugins after one of them hangs HackDesk as it starts', async ({ hackdesk }) => {
  const app = await hackdesk({ vault: { 'Note.md': '# Note' } });
  await writePlugin(app.home, {
    'plugin.json': manifest({ activation: ['startup'], contributes: {}, permissions: [] }),
    'ui.ts': 'export default () => {};',
  });
  const settings = await openPluginsPage(app);
  await settings.getByRole('switch', { name: 'Reading Time' }).click();
  await app.page.getByRole('button', { name: 'Turn On' }).click();
  await expect(settings.getByRole('switch', { name: 'Reading Time' })).toBeChecked();
  await writePlugin(app.home, { 'ui.ts': 'export default () => { document.title = "stuck"; for (;;); };' });
  await settings.getByRole('button', { name: 'Reload Reading Time' }).click();
  await expect.poll(() => readdir(join(app.home, '.hackdesk'))).toContain('plugins-starting');

  const next = await app.crash();
  await expect(next.page.getByText('HackDesk crashed while starting them.')).toBeVisible();
  await next.page.getByRole('button', { name: 'Review' }).click();
  const page = next.page.getByRole('dialog', { name: 'Settings' });
  await expect(page.getByText('Your plugins are not running')).toBeVisible();
  const toggle = page.getByRole('switch', { name: 'Reading Time' });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await page.getByRole('button', { name: 'Start Plugins' }).click();
  await expect(page.getByText('Your plugins are not running')).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Reading Time' })).not.toBeChecked();
});

test('keeps a plugin\'s settings and what it stores, until it is removed', async ({ hackdesk }) => {
  const app = await hackdesk({ vault: { 'Note.md': '# Note' } });
  const { page, home } = app;
  await writePlugin(home, {
    'plugin.json': JSON.stringify({
      id: 'me.pomodoro', version: '0.1.0', api: '1', title: 'Pomodoro',
      contributes: {
        commands: [{ id: 'me.pomodoro.finish', title: 'Finish Pomodoro' }],
        settings: {
          minutes: { type: 'number', title: 'Minutes', default: 25, min: 5, max: 90 },
          sound: { type: 'boolean', title: 'Play a sound', default: true },
        },
      },
    }),
    'ui.ts': `import { definePlugin } from '@hackdesk/plugin';
      export default definePlugin((hd) => {
        hd.settings.onDidChange(() => hd.ui.notify('Now ' + hd.settings.get('minutes') + ' minutes'));
        hd.commands.handle('me.pomodoro.finish', async () => {
          await hd.storage.set('done', (hd.storage.get<number>('done') ?? 0) + 1);
          hd.ui.notify(hd.storage.get('done') + ' done, ' + hd.settings.get('minutes') + ' minutes each');
        });
      });`,
  }, 'me.pomodoro');
  const turnOn = async (current: Pick<HackDesk, 'page'>) => {
    const settings = await openPluginsPage(current);
    await settings.getByRole('switch', { name: 'Pomodoro' }).click();
    await current.page.getByRole('button', { name: 'Turn On' }).click();
    return settings;
  };
  const settings = await turnOn(app);
  await expect(settings.getByLabel('Minutes')).toHaveValue('25');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await runCommand(page, 'Finish Pomodoro');
  await expect(page.getByText('1 done, 25 minutes each')).toBeVisible();

  await openPluginsPage(app);
  await settings.getByLabel('Search settings').fill('minutes');
  await settings.getByRole('option', { name: /Minutes/ }).click();
  await settings.getByLabel('Minutes').fill('50');
  await expect(page.getByText('Now 50 minutes')).toBeVisible();
  await expect.poll(async () => JSON.parse(await readFile(join(home, '.hackdesk/plugin-data/me.pomodoro.json'), 'utf8')) as unknown)
    .toEqual({ settings: { minutes: 50 }, storage: { done: 1 } });

  const again = await app.restart();
  await runCommand(again.page, 'Finish Pomodoro');
  await expect(again.page.getByText('2 done, 50 minutes each')).toBeVisible();
  const page2 = await openPluginsPage(again);
  await expect(page2.getByLabel('Minutes')).toHaveValue('50');
  await page2.getByRole('button', { name: 'Remove Pomodoro' }).click();
  await again.page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page2.getByLabel('Minutes')).toHaveCount(0);
  await expect.poll(() => readdir(join(home, '.hackdesk/plugin-data'))).toEqual([]);
});

test('shows a plugin\'s item in the status line, which goes on while the user writes', async ({ hackdesk }) => {
  const app = await hackdesk({ vault: { 'Note.md': '# Note' } });
  const { page, home } = app;
  await writePlugin(home, {
    'plugin.json': JSON.stringify({
      id: 'me.timer', version: '0.1.0', api: '1', title: 'Timer',
      contributes: {
        commands: [{ id: 'me.timer.toggle', title: 'Start or Stop Timer' }],
        slots: [{ slot: 'statusLine', id: 'me.timer.time', title: 'Time', command: 'me.timer.toggle' }],
      },
    }),
    'ui.tsx': `import { useEffect, useState } from 'react';
      import { definePlugin } from '@hackdesk/plugin';
      export default definePlugin((hd) => {
        hd.commands.handle('me.timer.toggle', () => hd.storage.set('on', !hd.storage.get('on')));
        hd.slots.render('me.timer.time', () => {
          const [on, setOn] = useState(hd.storage.get('on'));
          useEffect(() => hd.storage.onDidChange(() => setOn(hd.storage.get('on'))), []);
          return on ? 'Timer runs' : 'Start timer';
        });
      });`,
  }, 'me.timer');
  const settings = await openPluginsPage(app);
  await settings.getByRole('switch', { name: 'Timer' }).click();
  await page.getByRole('button', { name: 'Turn On' }).click();
  await expect(settings.getByRole('switch', { name: 'Timer' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);

  const bar = page.getByRole('note', { name: 'Keys you can press' });
  await page.getByRole('treeitem', { name: 'Note', exact: true }).click();
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+End');
  // A click doesn't take the focus from the note.
  await bar.getByRole('button', { name: 'Start timer' }).click();
  const item = bar.getByRole('button', { name: 'Timer runs' });
  await expect(item).toBeVisible();
  await expect(editor).toBeFocused();
  await page.keyboard.type(' typed');
  await expect(editor).toContainText('Note typed');
  await expect(bar).toHaveAttribute('data-typing', 'true');
  await expect(bar.getByTestId('key-hints')).toHaveCSS('opacity', '0');
  expect(await item.evaluate((element) => element.checkVisibility({ opacityProperty: true }))).toBe(true);

  await runCommand(page, 'Hide Key Hints');
  await expect(bar.getByTestId('key-hints')).toHaveCount(0);
  await expect(item).toBeVisible();
  await openPluginsPage(app);
  await settings.getByRole('switch', { name: 'Timer' }).click();
  await expect(bar).toHaveCount(0);
});

test('lets a plugin follow the notes, show one, and reach the user while HackDesk is behind', async ({ hackdesk }) => {
  const app = await hackdesk({ vault: { 'A.md': '# A\n\nSee [B](./B.md).\n', 'B.md': '# B\n', 'C.md': '# C\n' } });
  const { page, home } = app;
  await writePlugin(home, {
    'plugin.json': JSON.stringify({
      id: 'me.links', version: '0.1.0', api: '1', title: 'Links', permissions: ['notes.read'],
      contributes: {
        commands: [{ id: 'me.links.back', title: 'Go to Linking Note' }, { id: 'me.links.later', title: 'Tell Me Later' }],
        slots: [{ slot: 'statusLine', id: 'me.links.status', title: 'Links', command: 'me.links.back' }],
      },
    }),
    'ui.tsx': `import { useSyncExternalStore } from 'react';
      import { definePlugin } from '@hackdesk/plugin';
      export default definePlugin((hd) => {
        hd.commands.handle('me.links.back', async () => {
          const [note] = await hd.notes.backlinks(hd.documents.active()!.uri);
          await hd.notes.show(note.uri);
        });
        hd.commands.handle('me.links.later', () => hd.ui.notify('Later is now', { description: 'From Links' }));
        hd.slots.render('me.links.status', () => {
          const note = useSyncExternalStore(hd.documents.onDidChange, hd.documents.active);
          const notes = useSyncExternalStore(hd.notes.onDidChange, hd.notes.list);
          return (note ? note.title + ' has ' + note.text.trim().length : 'nothing') + ' of ' + notes.map(({ title }) => title).sort().join('');
        });
      });`,
  }, 'me.links');
  const settings = await openPluginsPage(app);
  await settings.getByRole('switch', { name: 'Links' }).click();
  await page.getByRole('button', { name: 'Turn On' }).click();
  await expect(settings.getByRole('switch', { name: 'Links' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);

  const item = page.getByRole('note', { name: 'Keys you can press' }).getByRole('button', { name: / of / });
  const editor = page.locator('.cm-content');
  await page.getByRole('treeitem', { name: 'B', exact: true }).click();
  await expect(item).toHaveText('B has 3 of ABC');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('more');
  await expect(item).toHaveText('B has 8 of ABC');
  await rm(join(app.vault, 'C.md'));
  await expect(item).toHaveText('B has 8 of AB');

  // A message is above the status line, so the item can be clicked at once.
  await runCommand(page, 'Tell Me Later');
  await expect(page.getByText('Later is now')).toBeVisible();
  await item.click();
  await expect(editor).toContainText('See B');
  await expect(item).toHaveText(/^A has/);

  // Playwright gives every page the focus, so the page has to be told that it lost it.
  await app.app.evaluate(({ BrowserWindow, Notification }) => {
    const shown: unknown[] = [];
    Object.assign(globalThis, { shownNotifications: shown });
    Notification.isSupported = () => true;
    Notification.prototype.show = function show(this: Electron.Notification) { shown.push([this.title, this.body]); };
    for (const window of BrowserWindow.getAllWindows()) window.isFocused = () => false;
  });
  await expect(page.getByText('Later is now')).toHaveCount(0, { timeout: 10_000 });
  await page.evaluate(() => { document.hasFocus = () => false; });
  await runCommand(page, 'Tell Me Later');
  await expect.poll(() => app.app.evaluate(() => (globalThis as unknown as { shownNotifications: unknown }).shownNotifications))
    .toEqual([['Later is now', 'From Links']]);
  await expect(page.getByText('Later is now')).toHaveCount(0);
});

test('lets a plugin search notes, go through folders and recent notes, and show them in the sidebar', async ({ hackdesk }) => {
  const app = await hackdesk({ vault: { 'A.md': '# A\n', 'Plans/Trip.md': '# Trip\n\nBuy milk first.\n' } });
  const { page, home } = app;
  const command = (name: string, title: string) => ({ id: `me.finder.${name}`, title });
  await writePlugin(home, {
    'plugin.json': JSON.stringify({
      id: 'me.finder', version: '0.1.0', api: '1', title: 'Finder', permissions: ['notes.read'],
      contributes: { commands: [command('milk', 'Find Milk'), command('recent', 'Opened Last'), command('folders', 'Go to Folder')] },
    }),
    'ui.tsx': `import { definePlugin } from '@hackdesk/plugin';
      export default definePlugin((hd) => {
        hd.commands.handle('me.finder.milk', async () => {
          // HackDesk reads the text of the notes once it has started.
          let found = await hd.notes.search('milk');
          while (!found.length) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            found = await hd.notes.search('milk');
          }
          const folder = hd.folders.list().find(({ id }) => id === found[0].folder);
          hd.ui.notify(found[0].title + ' in ' + folder?.title, { description: found[0].snippet });
          await hd.notes.show(found[0].uri, { reveal: true });
        });
        hd.commands.handle('me.finder.recent', async () => {
          const picked = await hd.ui.pick({ title: 'Opened Last', items: hd.notes.recent().map(({ uri, title }) => ({ id: uri, title })) });
          if (picked) await hd.notes.show(picked.id);
        });
        hd.commands.handle('me.finder.folders', async () => {
          const picked = await hd.ui.pick({
            title: 'Folders',
            items: hd.folders.list().map(({ id, title }) => ({ id, title, current: id === hd.folders.active() ? 'Selected' : undefined })),
            back: { label: 'Notes', run: () => void hd.commands.run('me.finder.recent') },
          });
          if (picked) await hd.folders.show(picked.id);
        });
      });`,
  }, 'me.finder');
  const settings = await openPluginsPage(app);
  await settings.getByRole('switch', { name: 'Finder' }).click();
  await page.getByRole('button', { name: 'Turn On' }).click();
  await expect(settings.getByRole('switch', { name: 'Finder' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);

  const noteA = page.getByRole('treeitem', { name: 'A', exact: true });
  await noteA.click();
  await runCommand(page, 'Toggle Sidebar');
  await expect(noteA).not.toBeInViewport();
  await runCommand(page, 'Find Milk');
  await expect(page.getByText('Trip in Plans')).toBeVisible();
  await expect(page.locator('.cm-content')).toContainText('Buy milk first.');
  await expect(page.getByRole('treeitem', { name: 'Trip', exact: true })).toBeInViewport();

  await runCommand(page, 'Go to Folder');
  const folders = page.getByRole('dialog', { name: 'Folders' });
  await expect(folders.getByRole('option')).toHaveText(['Root', /^Plans.*Selected$/]);
  await page.keyboard.press('Escape');
  const recent = page.getByRole('dialog', { name: 'Opened Last' });
  await expect(recent.getByRole('option')).toHaveText(['Trip', 'A']);
  await recent.getByRole('option', { name: 'A' }).click();
  await expect(page.locator('.cm-content')).not.toContainText('Buy milk first.');

  await runCommand(page, 'Go to Folder');
  await folders.getByRole('option', { name: 'Plans' }).click();
  await expect(page.getByRole('treeitem', { name: /^Plans/ })).toBeFocused();
});

test('runs a plugin\'s main.ts apart from the windows, and goes on when it fails', async ({ hackdesk }) => {
  const app = await hackdesk({ vault: { 'Note.md': '# Note' } });
  const command = (name: string, title: string) => ({ id: `me.timer.${name}`, title });
  await writePlugin(app.home, {
    'plugin.json': JSON.stringify({
      id: 'me.timer', version: '0.1.0', api: '1', title: 'Timer', permissions: ['background'], activation: ['startup'],
      contributes: {
        commands: [command('count', 'Count Up'), command('throw', 'Throw Later'), command('hang', 'Hang'), command('page', 'Set It Up'), command('exit', 'End It')],
        slots: [{ slot: 'statusLine', id: 'me.timer.status', title: 'Timer', command: 'me.timer.count' }],
      },
    }),
    'main.ts': `import { readFile } from 'node:fs/promises';
      import { definePlugin } from '@hackdesk/plugin/main';
      export default definePlugin(async (hd) => {
        const { title } = JSON.parse(await readFile(${JSON.stringify(join(app.home, '.hackdesk/plugins/me.timer/plugin.json'))}, 'utf8'));
        await hd.storage.set('starts', (hd.storage.get<number>('starts') ?? 0) + 1);
        hd.commands.handle('me.timer.count', async () => {
          await hd.storage.set('count', (hd.storage.get<number>('count') ?? 0) + 1);
          hd.ui.notify(title + ' counted ' + hd.storage.get('count'));
        });
        hd.commands.handle('me.timer.throw', () => { setTimeout(() => { throw new Error('Thrown later'); }, 0); });
        hd.commands.handle('me.timer.hang', () => { for (;;) { /* Never ends. */ } });
        hd.commands.handle('me.timer.page', () => hd.commands.run('open-settings'));
        hd.commands.handle('me.timer.exit', () => process.exit(1));
      });`,
    'ui.tsx': `import { useSyncExternalStore } from 'react';
      import { definePlugin } from '@hackdesk/plugin';
      export default definePlugin((hd) => {
        hd.slots.render('me.timer.status', () => {
          const count = useSyncExternalStore(hd.storage.onDidChange, () => hd.storage.get<number>('count') ?? 0);
          const starts = useSyncExternalStore(hd.storage.onDidChange, () => hd.storage.get<number>('starts') ?? 0);
          return 'Count ' + count + ' in ' + starts;
        });
      });`,
  }, 'me.timer');
  const settings = await openPluginsPage(app);
  await settings.getByRole('switch', { name: 'Timer' }).click();
  const question = app.page.getByRole('alertdialog', { name: 'Turn on “Timer”?' });
  await expect(question).toContainText('Everything on this computer, in the background');
  await question.getByRole('button', { name: 'Turn On' }).click();
  await expect(settings.getByRole('switch', { name: 'Timer' })).toBeChecked();
  await app.page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);

  const item = (page: HackDesk['page']) => page.getByRole('button', { name: /^Count / });
  await expect(item(app.page)).toHaveText('Count 0 in 1');
  await item(app.page).click();
  await expect(app.page.getByText('Timer counted 1')).toBeVisible();
  await expect(item(app.page)).toHaveText('Count 1 in 1');
  // An error nobody caught ends nothing.
  await runCommand(app.page, 'Throw Later');
  await item(app.page).click();
  await expect(item(app.page)).toHaveText('Count 2 in 1');
  // What needs a window runs in this one.
  await runCommand(app.page, 'Set It Up');
  await expect(settings).toBeVisible();

  // It starts with HackDesk, and knows what it stored.
  const { page, app: electron } = await app.restart();
  await expect(item(page)).toHaveText('Count 2 in 2');
  // While the user is in another app, it reaches them with a notification of the system.
  await electron.evaluate(({ BrowserWindow, Notification }) => {
    const shown: unknown[] = [];
    Object.assign(globalThis, { shownNotifications: shown });
    Notification.isSupported = () => true;
    Notification.prototype.show = function show(this: Electron.Notification) { shown.push(this.title); };
    for (const window of BrowserWindow.getAllWindows()) window.isFocused = () => false;
  });
  await item(page).click();
  await expect.poll(() => electron.evaluate(() => (globalThis as unknown as { shownNotifications: unknown }).shownNotifications))
    .toEqual(['Timer counted 3']);
  await expect(page.getByText('Timer counted 3')).toHaveCount(0);
  // A plugin that ends itself says so, and starts again when it is needed.
  await runCommand(page, 'End It');
  await expect(page.getByText('me.timer ended itself.')).toBeVisible();
  const row = (await openPluginsPage({ page })).getByRole('listitem').filter({ hasText: 'Timer' });
  await expect(row.getByRole('alert')).toContainText('me.timer ended itself.');
  await page.keyboard.press('Escape');
  await item(page).click();
  await expect(item(page)).toHaveText('Count 4 in 3');

  // HackDesk and its window go on while the plugin is in an endless loop. Turning it off ends that.
  const countHosts = () => electron.evaluate(({ app: current }) => current.getAppMetrics().filter(({ name }) => name === 'HackDesk Plugins').length);
  expect(await countHosts()).toBe(1);
  await runCommand(page, 'Hang');
  await openPluginsPage({ page });
  await expect(row.getByRole('alert')).toHaveCount(0);
  await row.getByRole('switch').click();
  await expect(row.getByRole('switch')).not.toBeChecked();
  await expect.poll(countHosts).toBe(0);
});

test('reads and saves the notes one plugin provides for another', async ({ hackdesk }) => {
  const app = await hackdesk({ vault: { 'Note.md': '# Note' } });
  const file = join(app.home, 'box.json');
  await writeFile(file, JSON.stringify({ a: { title: 'Plan', text: 'One', revision: 1 } }));
  await writePluginFiles(app.home, 'me.box', {
    'plugin.json': JSON.stringify({
      id: 'me.box', version: '0.1.0', api: '1', title: 'Box', permissions: ['background'],
      contributes: { providers: [{ scheme: 'box', title: 'Box' }] },
    }),
    'main.ts': `import { readFile, writeFile } from 'node:fs/promises';
      import { definePlugin } from '@hackdesk/plugin/main';
      const file = ${JSON.stringify(file)};
      type Notes = Record<string, { title: string; text: string; revision: number }>;
      const load = async () => JSON.parse(await readFile(file, 'utf8')) as Notes;
      export default definePlugin((hd) => {
        hd.resources.registerProvider('box', {
          list: async () => ({ notes: Object.entries(await load()).map(([id, { title }]) => ({ id, title })) }),
          read: async (id) => {
            const note = (await load())[id];
            return note ? { ...note, revision: String(note.revision) } : null;
          },
          write: async (id, { title, text, revision }) => {
            const notes = await load();
            if (String(notes[id].revision) !== revision) return null;
            notes[id] = { title, text, revision: notes[id].revision + 1 };
            await writeFile(file, JSON.stringify(notes));
            return { revision: String(notes[id].revision) };
          },
        });
      });`,
  });
  await writePluginFiles(app.home, 'me.log', {
    'plugin.json': JSON.stringify({
      id: 'me.log', version: '0.1.0', api: '1', title: 'Log', permissions: ['background', 'notes.write'],
      contributes: { commands: [{ id: 'me.log.add', title: 'Add to Log' }, { id: 'me.log.miss', title: 'Log Nowhere' }] },
    }),
    'main.ts': `import { definePlugin } from '@hackdesk/plugin/main';
      export default definePlugin((hd) => {
        const add = async (uri: string) => {
          const note = await hd.documents.open(uri);
          const { title, text } = await note.edit({ from: note.text.length, insert: ' more' });
          hd.ui.notify(title + ' has ' + text);
        };
        hd.commands.handle('me.log.add', () => add('box://note/a'));
        hd.commands.handle('me.log.miss', () => add('box://note/b'));
      });`,
  });
  await turnOnPlugin(app, 'Box');
  await turnOnPlugin(app, 'Log');
  const saved = async () => (JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>).a;

  await runCommand(app.page, 'Add to Log');
  await expect(app.page.getByText('Plan has One more', { exact: true })).toBeVisible();
  expect(await saved()).toEqual({ title: 'Plan', text: 'One more', revision: 2 });
  await runCommand(app.page, 'Log Nowhere');
  await expect(app.page.getByText('There is no note at box://note/b.')).toBeVisible();

  // The provider starts again with HackDesk, once a note is needed.
  const { page } = await app.restart();
  await runCommand(page, 'Add to Log');
  await expect(page.getByText('Plan has One more more', { exact: true })).toBeVisible();
  expect(await saved()).toMatchObject({ revision: 3 });

  const settings = await openPluginsPage({ page });
  await settings.getByRole('switch', { name: 'Box' }).click();
  await expect(settings.getByRole('switch', { name: 'Box' })).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await runCommand(page, 'Add to Log');
  await expect(page.getByText('There is no note at box://note/a.')).toBeVisible();
  expect(await saved()).toMatchObject({ revision: 3 });
});

test('--safe-mode starts without the user\'s plugins', async ({ hackdesk }) => {
  const app = await hackdesk({ vault: { 'Note.md': '# Note' } });
  await writePlugin(app.home, readingTime());
  const settings = await openPluginsPage(app);
  await settings.getByRole('switch', { name: 'Reading Time' }).click();
  await app.page.getByRole('button', { name: 'Turn On' }).click();
  await expect(settings.getByRole('switch', { name: 'Reading Time' })).toBeChecked();

  const next = await app.restart(['--safe-mode']);
  await expect(next.page.getByText('HackDesk started in safe mode.')).toBeVisible();
  await openPluginsPage(next);
  await next.page.getByRole('button', { name: 'Start Plugins' }).click();
  await next.page.keyboard.press('Escape');
  await runCommand(next.page, 'Say Reading Time');
  await expect(next.page.getByText('Reads in: 1 min')).toBeVisible();
});

test('the plugin in the docs works as they say', async ({ hackdesk }) => {
  // Git checks the file out with CRLF on Windows.
  const docs = (await readFile(join(import.meta.dirname, '../../docs/plugins.md'), 'utf8')).replaceAll('\r\n', '\n');
  const example = (language: string) => docs.split(`\`\`\`${language}\n`)[1].split('```')[0];
  const app = await hackdesk({ vault: { 'Note.md': 'word '.repeat(300) } });
  const folder = join(app.home, '.hackdesk/plugins/me.reading-time');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'plugin.json'), example('json'));
  await writeFile(join(folder, 'ui.tsx'), example('tsx'));
  await app.page.getByRole('treeitem', { name: /Note/ }).first().click();
  const settings = await openPluginsPage(app);
  await settings.getByRole('switch', { name: 'Reading Time' }).click();
  await app.page.getByRole('button', { name: 'Turn On' }).click();
  await expect(settings.getByRole('switch', { name: 'Reading Time' })).toBeChecked();
  await app.page.keyboard.press('Escape');
  await runCommand(app.page, 'Show Reading Time');
  await expect(app.page.getByText('Note: about 2 min')).toBeVisible();
});
