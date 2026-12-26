import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { createFakeCli } from '../../plugins/hackdesk.ai/fake-cli-fixtures';
import { defaultAiSettings } from '../../plugins/hackdesk.ai/settings';
import { expect, primary, test, type HackDesk } from './fixtures/hackdesk';

/** The AI page of Settings. */
async function openAiPage({ page }: HackDesk) {
  const settings = page.getByRole('dialog', { name: 'Settings' });
  // Right after launch the window can take the key before its shortcuts are listening.
  await expect(async () => {
    if (!(await settings.isVisible())) await page.keyboard.press(`${primary}+,`);
    await expect(settings).toBeVisible({ timeout: 1000 });
  }).toPass();
  await settings.getByRole('tab', { name: /^AI/ }).click();
  return settings;
}
const stored = async ({ home }: HackDesk) => (JSON.parse(await readFile(join(home, '.hackdesk/plugin-data/hackdesk.ai.json'), 'utf8')) as { storage: Record<string, unknown> }).storage;

test('the AI settings from before it was a plugin are copied once, and stay where an older HackDesk reads them', async ({ hackdesk }) => {
  const { executable } = await createFakeCli('claude');
  const command = { id: '0b6a8f4e-2d64-4f0e-9a6c-3f1f2a1c9d10', name: 'Meeting notes', prompt: 'Turn into meeting notes', delivery: 'insert-below' };
  const ai = {
    ...defaultAiSettings,
    providers: { ...defaultAiSettings.providers, claude: { ...defaultAiSettings.providers.claude, enabled: true, commandPath: executable } },
    translateLanguage: 'Japanese',
    customCommands: [command],
  };
  // Dictation became a plugin the same way; dictation-engine.spec.ts covers its settings.
  const dictation = { enabled: true, locale: 'ja' };
  let app = await hackdesk({ vault: { 'Note.md': '# Note' }, settings: { ai, dictation } });
  let settings = await openAiPage(app);
  await expect(settings.getByRole('switch', { name: 'Claude' })).toBeChecked();
  await expect(settings.getByText('Meeting notes', { exact: true })).toBeVisible();
  const language = settings.getByLabel('Translate into');
  await expect(language).toHaveValue('Japanese');
  await language.fill('French');
  await language.blur();
  await expect.poll(() => stored(app)).toMatchObject({ translateLanguage: 'French', customCommands: [command] });

  // Another save writes the whole of settings.json.
  await settings.getByRole('tab', { name: 'General' }).click();
  await settings.getByRole('textbox', { name: 'Window title' }).fill('Mine');
  await expect.poll(async () => (await app.readSettings()).title).toBe('Mine');
  expect(await app.readSettings()).toMatchObject({ ai, dictation });

  app = await app.restart();
  settings = await openAiPage(app);
  await expect(settings.getByLabel('Translate into')).toHaveValue('French');
  await settings.getByRole('button', { name: /^Reset AI/ }).click();
  await app.page.getByRole('alertdialog').getByRole('button', { name: /^Reset/ }).click();
  await expect(settings.getByRole('switch', { name: 'Claude' })).not.toBeChecked();
  await expect.poll(() => stored(app)).toEqual(defaultAiSettings);

  app = await app.restart();
  settings = await openAiPage(app);
  await expect(settings.getByText('Meeting notes', { exact: true })).toHaveCount(0);
  await expect(settings.getByRole('switch', { name: 'Claude' })).not.toBeChecked();
  expect((await app.readSettings()).ai).toEqual(ai);
});
