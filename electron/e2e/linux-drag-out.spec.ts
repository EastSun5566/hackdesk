import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { definedEnvironment } from './fixtures/environment';
import { expect, test } from './fixtures/hackdesk';

const run = promisify(execFile);

// Only the system can carry a drag to another app, so this moves the real pointer of an X server.
test.skip(process.platform !== 'linux' || process.env.HACKDESK_DRAG_OUT !== 'x11', 'run scripts/e2e-linux-drag-out.sh');

const row = (page: Page, name: string) => page.getByRole('tree').getByRole('treeitem', { name, exact: true });
const xdotool = (...args: (string | number)[]) => run('xdotool', args.map(String));
const list = async (folder: string) => (await readdir(folder)).filter((name) => !name.startsWith('.')).sort();

const WINDOW = { x: 200, y: 0, width: 900, height: 700 };
type Point = { x: number; y: number };

/** Where a row is on the screen. */
async function locate(page: Page, name: string): Promise<Point> {
  const box = (await row(page, name).boundingBox())!;
  return { x: Math.round(WINDOW.x + box.x + 40), y: Math.round(WINDOW.y + box.y + box.height / 2) };
}

let pointer: Point = { x: 0, y: 0 };
/** Moves the pointer there as a hand does: `steps` moves, 10 ms apart. */
async function moveTo(to: Point, steps = 20) {
  const from = pointer;
  const moves = Array.from({ length: steps }, (_, index) => ['mousemove', Math.round(from.x + (to.x - from.x) * (index + 1) / steps), Math.round(from.y + (to.y - from.y) * (index + 1) / steps), 'sleep', 0.01]);
  await xdotool(...moves.flat());
  pointer = to;
}
async function press(at: Point) {
  await moveTo(at, 2);
  await xdotool('mousedown', 1);
}
const release = () => xdotool('mouseup', 1);
/** Lets go as a hand does, that is never quite still: on X11 the next move is what tells that a drop is accepted. */
async function drop() {
  const { x, y } = pointer;
  for (const offset of [1, 0, 1, 0]) await moveTo({ x: x + offset, y }, 1);
  await release();
}

/** Drags out of the window to there, and goes on once the system has the drag. */
async function dragOut(page: Page, name: string, to: Point) {
  await press(await locate(page, name));
  await page.evaluate(() => document.addEventListener('pointercancel', () => { document.body.dataset.handedOver = 'true'; }, { once: true }));
  await moveTo(to);
  await expect(page.locator('body')).toHaveAttribute('data-handed-over', 'true');
  await page.evaluate(() => { delete document.body.dataset.handedOver; });
  await moveTo({ x: to.x, y: to.y + 40 });
}

async function place(app: ElectronApplication) {
  await app.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setBounds(bounds), WINDOW);
}

test('rows are dragged to another app as files, and the tree goes on to move its own', async ({ hackdesk }) => {
  const { app, page, vault } = await hackdesk({ vault: { 'Archive/Old.md': '# Old\n', 'Trip/Plan.md': '# Plan\n', 'Alpha.md': '# Alpha\n', 'Beta.md': '# Beta\n' } });
  const root = await realpath(vault);
  const receiver = await electron.launch({ args: ['--no-sandbox', `--user-data-dir=${join(vault, '..', 'receiver')}`, join(import.meta.dirname, 'fixtures/file-receiver.cjs')], env: definedEnvironment(process.env) });
  try {
    const outside = await receiver.firstWindow();
    const received = () => outside.evaluate(() => (window as unknown as { received: string[][] }).received.map((paths) => [...paths].sort()));
    const other = { x: 1300, y: 300 };
    await place(app);
    await expect(row(page, 'Alpha')).toBeVisible();
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(WINDOW.width);

    // Several items go out together, and stay in the vault.
    await row(page, 'Alpha').click();
    await expect(row(page, 'Alpha')).toHaveAttribute('aria-selected', 'true');
    await row(page, 'Trip').click({ modifiers: ['ControlOrMeta'] });
    await dragOut(page, 'Trip', other);
    await expect(page.getByTestId('drag-count')).toHaveCount(0);
    await drop();
    await expect.poll(received).toEqual([[join(root, 'Alpha.md'), join(root, 'Trip')]]);
    expect(await list(root)).toEqual(['Alpha.md', 'Archive', 'Beta.md', 'Trip']);

    // The next click and the next drag inside the tree work as before.
    await press(await locate(page, 'Beta'));
    await release();
    await expect(row(page, 'Beta')).toHaveAttribute('aria-selected', 'true');
    await press(await locate(page, 'Beta'));
    await moveTo(await locate(page, 'Archive'));
    await release();
    await expect.poll(() => list(join(root, 'Archive'))).toEqual(['Beta.md', 'Old.md']);

    // Out and back in: it still moves, and makes no copy.
    await dragOut(page, 'Alpha', { x: 120, y: 300 });
    await moveTo(await locate(page, 'Archive'));
    await expect(page.getByTestId('file-drop-highlight')).toBeVisible();
    await drop();
    await expect.poll(() => list(join(root, 'Archive'))).toEqual(['Alpha.md', 'Beta.md', 'Old.md']);
    expect(await list(root)).toEqual(['Archive', 'Trip']);

    // Let go right after leaving the window: nothing is left hanging on the pointer.
    await press(await locate(page, 'Trip'));
    await moveTo({ x: 1050, y: 300 }, 5);
    await xdotool('mousemove', 1300, 300, 'mouseup', 1);
    pointer = other;
    await moveTo(await locate(page, 'Trip'), 50);
    await expect(page.getByTestId('file-drop-highlight')).toHaveCount(0);
    expect(await received()).toHaveLength(1);

    // Escape ends the system's drag.
    await dragOut(page, 'Trip', other);
    await xdotool('key', 'Escape');
    await drop();
    await moveTo(await locate(page, 'Trip'));
    await expect(page.getByTestId('file-drop-highlight')).toHaveCount(0);
    expect(await received()).toHaveLength(1);
    expect(await list(root)).toEqual(['Archive', 'Trip']);
  } finally {
    await receiver.close();
  }
});
