import { describe, expect, it, vi } from 'vitest';

import { createTrayHint, trayHintText } from './tray-hint';

function setup(trayHintShown = false) {
  const stored = { trayHintShown, toggleShortcut: 'control+alt+h' };
  const options = {
    readSettings: vi.fn(async () => ({ ...stored })),
    markShown: vi.fn(async () => {
      stored.trayHintShown = true;
    }),
    notify: vi.fn(),
    platform: 'linux' as const,
  };
  return { options, showHint: createTrayHint(options) };
}

describe('the tray hint', () => {
  it('names the Quick Hack hotkey and where to quit', () => {
    expect(trayHintText('control+alt+h', 'win32')).toEqual({
      title: 'HackDesk is still running',
      body: 'Closed windows leave HackDesk in the tray. Press Ctrl+Alt+H for Quick Hack, or quit from the tray icon\'s menu.',
    });
    expect(trayHintText('none', 'linux').body)
      .toBe('Closed windows leave HackDesk in the tray. Quit from the tray icon\'s menu.');
  });

  it('shows once and records it', async () => {
    const { options, showHint } = setup();

    await showHint();
    await showHint();

    expect(options.notify).toHaveBeenCalledOnce();
    expect(options.notify).toHaveBeenCalledWith('HackDesk is still running', expect.stringContaining('Ctrl+Alt+H'));
    expect(options.markShown).toHaveBeenCalledOnce();
  });

  it('shows once when asked twice at the same time', async () => {
    const { options, showHint } = setup();

    await Promise.all([showHint(), showHint()]);

    expect(options.notify).toHaveBeenCalledOnce();
  });

  it('stays quiet once an earlier run showed it', async () => {
    const { options, showHint } = setup(true);

    await showHint();

    expect(options.notify).not.toHaveBeenCalled();
    expect(options.markShown).not.toHaveBeenCalled();
  });
});
