import { _electron as electron, expect, test } from '@playwright/test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { defaultSettings } from '../../src/lib/settings';
import { definedEnvironment } from './fixtures/environment';

const repoRoot = resolve(import.meta.dirname, '../..');

// GDK_SCALE sets the display scale on X11; a Wayland compositor sets its own.
test.skip(process.platform !== 'linux' || !process.env.DISPLAY, 'needs an X11 display');

test('the first window fits a screen scaled smaller than its default size', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-display-scale-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings,
    localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' },
    onboarding: { hackmdTokenSetupDeferred: true },
  }));
  // At 200%, Xvfb's 1280×1024 screen is 640×512 in window units: smaller than the default window and
  // than the layout's minimum, as a 1920×1080 laptop screen at 200% is.
  const env: Record<string, string> = { ...definedEnvironment(process.env), HOME: home, GDK_SCALE: '2' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  delete env.WAYLAND_DISPLAY;
  const app = await electron.launch({
    args: [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`],
    cwd: repoRoot,
    env,
  });
  try {
    const geometry = () => app.evaluate(({ BrowserWindow, screen }) => {
      const window = BrowserWindow.getAllWindows().find((candidate) => candidate.isVisible());
      const display = screen.getPrimaryDisplay();
      return window ? { bounds: window.getBounds(), workArea: display.workArea, scaleFactor: display.scaleFactor } : null;
    });
    await expect.poll(geometry).not.toBeNull();
    const { bounds, workArea, scaleFactor } = (await geometry())!;

    expect(scaleFactor).toBe(2);
    expect(workArea.width).toBeLessThan(900);
    // The title bar, with the tabs and the window buttons, is on screen, and so is the status bar.
    expect(bounds.x).toBeGreaterThanOrEqual(workArea.x);
    expect(bounds.y).toBeGreaterThanOrEqual(workArea.y);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(workArea.x + workArea.width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(workArea.y + workArea.height);
  } finally {
    app.process().kill('SIGKILL');
  }
});
