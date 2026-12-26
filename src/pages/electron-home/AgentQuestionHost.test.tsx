import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentQuestion } from '@/lib/agent-bridge';

import { AgentQuestionHost } from './AgentQuestionHost';

const question = (id: string, title = 'Daily'): AgentQuestion => ({
  id,
  kind: 'plugin',
  about: 'turn-on',
  plugin: {
    id: 'me.daily', title, description: '', version: '0.1.0', path: '~/.hackdesk/plugins/me.daily',
    on: false, allowed: null, files: { version: '0.1.0', permissions: ['network'] }, canGoBack: false, changed: false, error: null, problem: null,
  },
});

let ask: (question: AgentQuestion | null) => void;
let current: Promise<AgentQuestion | null>;
const answer = vi.fn(async () => undefined);
const stop = vi.fn();

beforeEach(() => {
  current = Promise.resolve(null);
  window.hackdeskAPI = {
    getRuntimeEnvironment: () => 'electron',
    agentBridge: { getQuestion: () => current, onDidAsk: (callback: typeof ask) => { ask = callback; return stop; }, answer },
  } as unknown as typeof window.hackdeskAPI;
});
afterEach(() => { delete window.hackdeskAPI; vi.clearAllMocks(); });

const open = async () => {
  const view = render(<AgentQuestionHost />);
  await act(async () => undefined);
  return view;
};
const click = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

describe('a coding agent\'s question', () => {
  it('says who asks and what the plugin uses, and passes on the answer', async () => {
    const { unmount } = await open();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    act(() => ask(question('1')));
    const dialog = screen.getByRole('alertdialog', { name: 'Turn on “Daily”?' });
    expect(dialog).toHaveTextContent('A plugin can do anything HackDesk can. Only turn on ones you trust. A coding agent asked for this and can update it later without asking.');
    expect(dialog).toHaveTextContent('The network');
    await click('Turn On');
    expect(answer).toHaveBeenCalledExactlyOnceWith('1', true);
    expect(screen.queryByRole('alertdialog')).toBeNull();

    act(() => ask(question('2')));
    await click('Cancel');
    expect(answer).toHaveBeenLastCalledWith('2', false);
    unmount();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('shows what was asked before the window opened, unless it has heard since', async () => {
    current = Promise.resolve(question('1'));
    const { unmount } = await open();
    expect(screen.getByRole('alertdialog', { name: 'Turn on “Daily”?' })).toBeInTheDocument();
    unmount();

    render(<AgentQuestionHost />);
    await act(async () => ask(question('2', 'Other')));
    expect(screen.getByRole('alertdialog', { name: 'Turn on “Other”?' })).toBeInTheDocument();
  });

  it('goes when another window answered', async () => {
    await open();
    act(() => ask(question('1')));
    act(() => ask(null));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(answer).not.toHaveBeenCalled();
  });

  it('asks before something that can’t be undone', async () => {
    await open();
    act(() => ask({ id: '1', kind: 'confirm', title: 'Delete “Plan”?', detail: 'You cannot undo this.', about: [['Folder', 'Plans/2026']], confirmLabel: 'Delete', destructive: true }));
    expect(screen.getByRole('alertdialog', { name: 'Delete “Plan”?' })).toHaveTextContent('You cannot undo this. A coding agent asked for this.');
    expect(screen.getByText('Plans/2026')).toBeInTheDocument();
    await click('Delete');
    expect(answer).toHaveBeenCalledExactlyOnceWith('1', true);
  });

  it('shows an edit before it is made', async () => {
    await open();
    const review = (id: string): AgentQuestion => ({ id, kind: 'review', title: 'Plan', before: 'Ship it.', after: 'Ship nothing.' });
    act(() => ask(review('1')));
    expect(screen.getByRole('dialog', { name: 'An agent wants to edit Plan' })).toBeInTheDocument();
    await click('Accept');
    act(() => ask(review('2')));
    await click('Reject');
    act(() => ask(review('3')));
    await click('Close');
    expect(answer.mock.calls).toEqual([['1', true], ['2', false], ['3', false]]);
  });
});
