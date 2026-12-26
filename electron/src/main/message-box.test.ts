import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ dialog: { showMessageBox: vi.fn() } }));

import { dialog, type BrowserWindow, type MessageBoxOptions } from 'electron';
import { showMessageBox } from './message-box';

const confirm = { message: 'Delete it?', buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1 };
const recover = { message: 'It stopped', buttons: ['Reload', 'Export Logs', 'Relaunch', 'Quit'], defaultId: 0, cancelId: 3 };

/** Clicks the button with this label, and gives the options the system got. */
function click(label: string) {
  const shown: MessageBoxOptions[] = [];
  vi.mocked(dialog.showMessageBox).mockImplementation(async (...args: unknown[]) => {
    const options = args.at(-1) as MessageBoxOptions;
    shown.push(options);
    return { response: options.buttons!.indexOf(label), checkboxChecked: false };
  });
  return shown;
}

describe('showMessageBox', () => {
  beforeEach(() => {
    vi.mocked(dialog.showMessageBox).mockReset();
  });

  it.each([
    [confirm, ['Cancel', 'Delete'], 0, 0],
    [recover, ['Quit', 'Relaunch', 'Export Logs', 'Reload'], 3, 0],
  ])('puts Cancel first and the main action last on Linux', async (options, buttons, defaultId, cancelId) => {
    const shown = click(buttons[0]!);
    await showMessageBox(null, options, 'linux');
    expect(shown).toEqual([{ ...options, buttons, defaultId, cancelId }]);
  });

  it.each(['darwin', 'win32'] as const)('keeps the order on %s', async (platform) => {
    const shown = click('Reload');
    await showMessageBox(null, recover, platform);
    expect(shown).toEqual([recover]);
  });

  it.each(['darwin', 'linux', 'win32'] as const)('answers with the index of the given buttons on %s', async (platform) => {
    for (const [index, label] of recover.buttons.entries()) {
      click(label);
      expect((await showMessageBox(null, recover, platform)).response).toBe(index);
    }
  });

  it('keeps a message with one button, and shows it over its window', async () => {
    const window = {} as BrowserWindow;
    click('OK');
    await showMessageBox(window, { message: 'Done', buttons: ['OK'] }, 'linux');
    expect(dialog.showMessageBox).toHaveBeenCalledWith(window, expect.objectContaining({ buttons: ['OK'] }));
  });
});
