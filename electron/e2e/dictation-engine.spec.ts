import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdir, mkdtemp, readdir, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { defaultSettings } from '../../src/lib/settings';
import { definedEnvironment } from './fixtures/environment';

const repoRoot = resolve(import.meta.dirname, '../..');
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

test.skip(process.platform === 'darwin', 'On macOS the system recognizes speech; see dictation.spec.ts.');

/**
 * Opens HackDesk on a one-note vault with dictation on. Chromium's fake microphone beeps once a second, and
 * the real recording code passes that to a stand-in for the engine.
 */
async function launch({ model = 'stand-in.gguf' as string | null, downloaded = false, standIn = true, dictation = { enabled: true, locale: 'en' as string | null } } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-dictation-engine-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await writeFile(join(vault, 'Draft.md'), '# Draft\n\nNotes:\n');
  const models = join(home, 'user-data', 'speech-models');
  if (downloaded) {
    await mkdir(models, { recursive: true });
    // As large as the model, but empty.
    await writeFile(join(models, 'Qwen3-ASR-0.6B-Q8_0.gguf'), '');
    await truncate(join(models, 'Qwen3-ASR-0.6B-Q8_0.gguf'), 850_423_456);
  }
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
    onboarding: { hackmdTokenSetupDeferred: true },
    dictation,
  }));
  const env: Record<string, string> = { ...definedEnvironment(process.env), HOME: home, USERPROFILE: home };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  if (standIn) env.HACKDESK_DICTATION_ENGINE = join(import.meta.dirname, 'fixtures/dictation-engine.cjs');
  if (model) env.HACKDESK_DICTATION_MODEL = model;
  const open = async () => {
    const app = await electron.launch({
      args: [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`, '--use-fake-device-for-media-stream'],
      cwd: repoRoot, env,
    });
    const page = await app.firstWindow();
    await page.locator('.cm-line', { hasText: 'Notes:' }).click();
    await page.keyboard.press('End');
    return { app, page };
  };
  return { ...await open(), models, reopen: open };
}

async function openSettings(page: Page) {
  await page.keyboard.press(`${mod}+,`);
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('tab', { name: /Dictation/ }).click();
  return settings;
}

test('records the microphone, shows each segment, then inserts them in one undoable edit', async () => {
  const { app, page } = await launch();
  try {
    // Outside a recording, the page can't use the microphone.
    const ask = (constraints: MediaStreamConstraints) => page.evaluate(
      given => navigator.mediaDevices.getUserMedia(given).then(() => 'granted', (error: Error) => error.name), constraints,
    );
    expect(await ask({ audio: true })).toBe('NotAllowedError');

    await page.keyboard.press(`${mod}+Shift+d`);
    await expect(page.locator('.cm-dictation-text')).toHaveText(' Hello world.');
    await expect(page.locator('.cm-dictation-pill')).toContainText('Esc to cancel');
    expect(await ask({ video: true })).toBe('NotAllowedError');

    await page.keyboard.press(`${mod}+Shift+d`);
    await expect(page.locator('.cm-dictation-pill')).toHaveCount(0);
    await expect(page.locator('.cm-line', { hasText: 'Notes:' })).toHaveText('Notes: Hello world. Second line.');
    expect(await ask({ audio: true })).toBe('NotAllowedError');

    await page.keyboard.press(`${mod}+z`);
    await expect(page.locator('.cm-line', { hasText: 'Notes:' })).toHaveText('Notes:');
  } finally {
    await app.close();
  }
});

test('Escape cancels, and dictation starts again', async () => {
  const { app, page } = await launch();
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await page.keyboard.press(`${mod}+Shift+d`);
      await expect(page.locator('.cm-dictation-text')).toHaveText(' Hello world.');
      await page.keyboard.press('Escape');
      await expect(page.locator('.cm-dictation-pill')).toHaveCount(0);
      await expect(page.locator('.cm-line', { hasText: 'Notes:' })).toHaveText('Notes:');
    }
  } finally {
    await app.close();
  }
});

/** Keeps the microphone's track where the test can reach it. */
async function watchMicrophone(page: Page) {
  await page.evaluate(() => {
    const devices = navigator.mediaDevices;
    const getUserMedia = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async (constraints) => {
      const stream = await getUserMedia(constraints);
      Object.assign(window, { microphoneTrack: stream.getAudioTracks()[0] });
      return stream;
    };
  });
  return {
    state: () => page.evaluate(() => (window as unknown as { microphoneTrack: MediaStreamTrack }).microphoneTrack.readyState),
    /** What Chromium does when the microphone is unplugged. */
    disconnect: () => page.evaluate(() => { (window as unknown as { microphoneTrack: MediaStreamTrack }).microphoneTrack.dispatchEvent(new Event('ended')); }),
  };
}

test('inserts what it heard when the microphone is disconnected, and says so', async () => {
  const { app, page } = await launch();
  try {
    const microphone = await watchMicrophone(page);
    await page.keyboard.press(`${mod}+Shift+d`);
    await expect(page.locator('.cm-dictation-text')).toHaveText(' Hello world.');
    await microphone.disconnect();
    await expect(page.getByLabel('Notifications', { exact: true })).toContainText('The microphone was disconnected');
    await expect(page.locator('.cm-line', { hasText: 'Notes:' })).toHaveText('Notes: Hello world. Second line.');

    await page.keyboard.press(`${mod}+z`);
    await expect(page.locator('.cm-line', { hasText: 'Notes:' })).toHaveText('Notes:');
  } finally {
    await app.close();
  }
});

test('lets go of the microphone when cancelled', async () => {
  const { app, page } = await launch();
  try {
    const microphone = await watchMicrophone(page);
    await page.keyboard.press(`${mod}+Shift+d`);
    await expect(page.locator('.cm-dictation-text')).toHaveText(' Hello world.');
    expect(await microphone.state()).toBe('live');
    await page.keyboard.press('Escape');
    await expect.poll(microphone.state).toBe('ended');
  } finally {
    await app.close();
  }
});

test('lets go of the microphone when its note closes', async () => {
  const { app, page } = await launch();
  try {
    const microphone = await watchMicrophone(page);
    await page.keyboard.press(`${mod}+Shift+d`);
    await expect(page.locator('.cm-dictation-text')).toHaveText(' Hello world.');
    await page.keyboard.press(`${mod}+w`);
    await expect(page.locator('.cm-editor')).toHaveCount(0);
    await expect.poll(microphone.state).toBe('ended');
  } finally {
    await app.close();
  }
});

test('says why it cannot record', async () => {
  const { app, page } = await launch();
  try {
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('', 'NotFoundError'));
    });
    await page.keyboard.press(`${mod}+Shift+d`);
    await expect(page.getByLabel('Notifications', { exact: true })).toHaveText(/^No microphone was found\./);
    await expect(page.locator('.cm-dictation-pill')).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('says that the speech model has to be downloaded first', async () => {
  const { app, page } = await launch({ model: null });
  try {
    await page.keyboard.press(`${mod}+Shift+d`);
    await expect(page.getByLabel('Notifications', { exact: true })).toContainText('Download the speech model');
    await expect(page.locator('.cm-dictation-pill')).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('runs the recognizer that comes with HackDesk', async () => {
  const { app, page } = await launch({ model: null, standIn: false });
  try {
    const settings = await openSettings(page);
    // It offers the model only after the recognizer has loaded.
    await expect(settings.getByText('The speech model needs a one-time download (850 MB)')).toBeVisible();
  } finally {
    await app.close();
  }
});

test('finds the speech model that was downloaded before, and deletes it', async () => {
  const { app, page, models } = await launch({ model: null, downloaded: true });
  try {
    await page.keyboard.press(`${mod}+Shift+d`);
    await expect(page.locator('.cm-dictation-text')).toHaveText(' Hello world.');
    await page.keyboard.press('Escape');

    const settings = await openSettings(page);
    await expect(settings.getByText('Speech model (850 MB)')).toBeVisible();
    await settings.getByRole('button', { name: 'Delete' }).click();
    await expect(settings.getByText('The speech model needs a one-time download (850 MB)')).toBeVisible();
    expect(await readdir(models)).toEqual([]);
  } finally {
    await app.close();
  }
});

test('is off until the user turns it on in Settings, which keeps the switch and the language', async () => {
  const { app, page, reopen } = await launch({ dictation: { enabled: false, locale: null } });
  let running = app;
  try {
    const pill = page.locator('.cm-dictation-pill');
    await page.keyboard.press(`${mod}+Shift+d`);
    await expect(page.getByLabel('Notifications', { exact: true })).toContainText('Turn on dictation in Settings › Dictation first.');
    await expect(pill).toHaveCount(0);

    const settings = await openSettings(page);
    const on = settings.getByRole('switch', { name: 'Dictate into notes' });
    await on.click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(on).not.toBeChecked();
    await on.click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Turn On' }).click();
    await expect(on).toBeChecked();
    await settings.getByRole('combobox', { name: 'Language' }).click();
    await page.getByRole('option', { name: 'Japanese' }).click();
    await expect(settings.getByRole('combobox', { name: 'Language' })).toHaveText('Japanese');
    await page.keyboard.press('Escape');
    await expect(settings).toHaveCount(0);

    // The note that was open all along.
    await page.locator('.cm-line', { hasText: 'Notes:' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press(`${mod}+Shift+d`);
    await expect(page.locator('.cm-dictation-text')).toHaveText(' Hello world.');
    await page.keyboard.press('Escape');
    await expect(pill).toHaveCount(0);

    await app.close();
    const again = await reopen();
    running = again.app;
    const reopened = await openSettings(again.page);
    await expect(reopened.getByRole('switch', { name: 'Dictate into notes' })).toBeChecked();
    await expect(reopened.getByRole('combobox', { name: 'Language' })).toHaveText('Japanese');

    await reopened.getByRole('button', { name: /^Reset Dictation/ }).click();
    await again.page.getByRole('alertdialog').getByRole('button', { name: 'Reset Dictation' }).click();
    await expect(reopened.getByRole('switch', { name: 'Dictate into notes' })).not.toBeChecked();
    await expect(reopened.getByRole('combobox', { name: 'Language' })).toHaveCount(0);
  } finally {
    await running.close();
  }
});
