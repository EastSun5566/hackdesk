import { EventEmitter } from 'node:events';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createWindowNotifier, showNotification } from './notifications';

const electron = vi.hoisted(() => ({ supported: true, shown: [] as { options: unknown; emit: (event: string) => void }[] }));
vi.mock('electron', () => ({
  Notification: class extends EventEmitter {
    static isSupported = () => electron.supported;
    constructor(readonly options: unknown) { super(); }
    show() { electron.shown.push(this); }
  },
}));

beforeEach(() => {
  electron.supported = true;
  electron.shown = [];
});

describe('showNotification', () => {
  it('shows it and tells of a click', () => {
    const onClick = vi.fn();
    expect(showNotification({ title: 'Done', body: '25 minutes', onClick })).toBe(true);
    expect(electron.shown.map(({ options }) => options)).toEqual([{ title: 'Done', body: '25 minutes' }]);
    electron.shown[0].emit('click');
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('says when the desktop has no notifications', () => {
    electron.supported = false;
    expect(showNotification({ title: 'Done', onClick: vi.fn() })).toBe(false);
    expect(electron.shown).toEqual([]);
  });
});

describe('createWindowNotifier', () => {
  function setup({ inFront = false, shows = true } = {}) {
    const show = vi.fn(() => shows);
    return { show, notify: createWindowNotifier({ isInFront: () => inFront, show }) };
  }

  it('leaves it to the window while HackDesk is in front, or when it can\'t be shown', () => {
    const front = setup({ inFront: true });
    expect(front.notify(1, { title: 'Done' })).toBe(false);
    expect(front.show).not.toHaveBeenCalled();
    const unsupported = setup({ shows: false });
    expect(unsupported.notify(1, { title: 'Done' })).toBe(false);
    expect(unsupported.notify(2, { title: 'Done' })).toBe(false);
  });

  it('shows the same words of several windows once, and those of one window each time', () => {
    vi.useFakeTimers();
    try {
      const { notify, show } = setup();
      expect([notify(1, { title: 'Done' }), notify(2, { title: 'Done' }), notify(1, { title: 'Done' })]).toEqual([true, true, true]);
      expect(show.mock.calls).toEqual([[1, { title: 'Done' }], [1, { title: 'Done' }]]);
      notify(2, { title: 'Done', body: 'Again' });
      expect(show).toHaveBeenCalledTimes(3);
      vi.advanceTimersByTime(60_001);
      notify(2, { title: 'Done' });
      expect(show).toHaveBeenLastCalledWith(2, { title: 'Done' });
    } finally {
      vi.useRealTimers();
    }
  });
});
