import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { expect, openPluginsPage, type HackDesk } from './hackdesk';

export async function writePluginFiles(home: string, id: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    const file = join(home, '.hackdesk/plugins', id, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
}

/** Turns on a plugin in Settings, and allows it what it says it uses. */
export async function turnOnPlugin({ page }: HackDesk, title: string) {
  const settings = await openPluginsPage({ page });
  await settings.getByRole('switch', { name: title }).click();
  const question = page.getByRole('alertdialog', { name: `Turn on “${title}”?` });
  await question.getByRole('button', { name: 'Turn On' }).click();
  await expect(settings.getByRole('switch', { name: title })).toBeChecked();
  // While the question fades out, it still gets the key.
  await expect(question).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
}

/** Turns on a plugin that has only a `main.ts`, which starts with HackDesk. */
export async function turnOnMainPlugin(desk: HackDesk, id: string, title: string, main: string) {
  await writePluginFiles(desk.home, id, {
    'plugin.json': JSON.stringify({ id, version: '0.1.0', api: '1', title, permissions: ['background', 'notes.read', 'notes.write'], activation: ['startup'] }),
    'main.ts': `import { definePlugin } from '@hackdesk/plugin/main';\n${main}`,
  });
  await turnOnPlugin(desk, title);
}
