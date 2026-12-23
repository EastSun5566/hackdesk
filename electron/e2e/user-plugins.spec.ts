import { expect, primary, runCommand, test, type HackDesk } from './fixtures/hackdesk';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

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

async function writePlugin(home: string, files: Record<string, string>, id = 'acme.reading-time') {
  for (const [path, text] of Object.entries(files)) {
    const file = join(home, '.hackdesk/plugins', id, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
}

const readingTime = (label = 'Reads in') => ({
  'plugin.json': manifest(),
  'ui.tsx': ui(label),
  'minutes.ts': 'export const minutes = (words: number): number => Math.max(1, Math.round(words / 200));',
  'ui.css': '.reading-time { color: rgb(1, 2, 3); }',
});

async function openPluginsPage({ page }: Pick<HackDesk, 'page'>) {
  const settings = page.getByRole('dialog', { name: 'Settings' });
  // Right after launch the window can take the key before its shortcuts are listening.
  await expect(async () => {
    if (!(await settings.isVisible())) await page.keyboard.press(`${primary}+,`);
    await expect(settings).toBeVisible({ timeout: 1000 });
  }).toPass();
  await settings.getByRole('tab', { name: 'Plugins', exact: true }).click();
  return settings;
}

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
  await expect(row.getByRole('alert')).toContainText('The files on disk have an error, so 0.1.0 keeps running.');
  await expect(row.getByRole('alert')).toContainText(/ui\.tsx:\d+:\d+ /);
  await expect(page.getByRole('button', { name: 'Reads in 1', includeHidden: true })).toHaveCount(1);

  // The next version uses more, so HackDesk asks first.
  await writePlugin(home, { 'ui.tsx': ui('Takes'), 'plugin.json': manifest({ version: '0.2.0', permissions: ['notes.read', 'network'] }) });
  await row.getByRole('button', { name: 'Reload Reading Time' }).click();
  const more = page.getByRole('alertdialog', { name: 'Reload “Reading Time”?' });
  await expect(more).toContainText('Version 0.2.0 says it uses more than 0.1.0 did.');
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
  await expect(next.page.getByText('HackDesk crashed while starting your plugins, so this time it started without them.')).toBeVisible();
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
