import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createQuitWait } from './quit-wait';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function setup(work: Promise<unknown> | null) {
  const quit = vi.fn();
  const wait = createQuitWait({ getWork: () => work, quit });
  /** Whether quitting was held up. */
  const tryQuit = () => {
    const event = { preventDefault: vi.fn() };
    const isHeld = wait(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(isHeld ? 1 : 0);
    return isHeld;
  };
  return { quit, tryQuit };
}

describe('quitting while notes are being saved', () => {
  it('goes on at once with nothing to wait for', () => {
    const { quit, tryQuit } = setup(null);
    expect(tryQuit()).toBe(false);
    expect(quit).not.toHaveBeenCalled();
  });

  it('quits once the saves are done, even when one was asked for twice', async () => {
    const work = Promise.withResolvers<void>();
    const { quit, tryQuit } = setup(work.promise);
    expect([tryQuit(), tryQuit()]).toEqual([true, true]);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(quit).not.toHaveBeenCalled();
    work.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(quit).toHaveBeenCalledOnce();
    expect(tryQuit()).toBe(false);
  });

  it('quits after ten seconds at the most', async () => {
    const { quit, tryQuit } = setup(new Promise(() => undefined));
    expect(tryQuit()).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(quit).toHaveBeenCalledOnce();
    expect(tryQuit()).toBe(false);
  });
});
