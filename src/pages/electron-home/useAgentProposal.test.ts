import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { HackDeskElectronAPI } from '@/lib/electron-api';

import type { OpenNoteTab } from './note-workspace';
import { minimalChange, useAgentProposal } from './useAgentProposal';

const tab: OpenNoteTab = { tabId: 'tab-1', noteId: 'n1', teamPath: null, title: 'Plan', shortId: null, updatedAtMillis: null };
const blank: OpenNoteTab = { kind: 'blank', tabId: 'blank-1', title: 'New Tab' };
const input = { proposalId: 'p1', tabId: 'tab-1', baseContent: '# Plan\n\nold', content: '# Plan\n\nnew' };

function setup(initialContent = '# Plan\n\nold') {
  const contents: Record<string, string> = { 'tab-1': initialContent };
  const api = { app: { reportAgentProposal: vi.fn(async () => undefined) } } as unknown as HackDeskElectronAPI;
  const revealTab = vi.fn();
  const applyContent = vi.fn((target: OpenNoteTab, _before: string, after: string) => { contents[target.tabId] = after; });
  const hook = renderHook(() => useAgentProposal({
    api,
    tabs: { 'tab-1': tab, 'blank-1': blank },
    getTabTitle: target => target.title,
    getTabContent: target => contents[target.tabId] ?? '',
    revealTab,
    applyContent,
  }));
  return { ...hook, api, contents, revealTab, applyContent };
}

describe('minimal change', () => {
  it('replaces only the span that differs', () => {
    expect(minimalChange('# Plan\n\nold text', '# Plan\n\nnew text')).toEqual({ from: 8, to: 11, insert: 'new' });
    expect(minimalChange('abc', 'abXc')).toEqual({ from: 2, to: 2, insert: 'X' });
    expect(minimalChange('aaa', 'aa')).toEqual({ from: 2, to: 3, insert: '' });
    expect(minimalChange('', 'new')).toEqual({ from: 0, to: 0, insert: 'new' });
  });

  it('turns the old text into the new text', () => {
    for (const [before, after] of [['aaaa', 'aa'], ['abcabc', 'abc'], ['x', 'xyx'], ['same', 'same']]) {
      const { from, to, insert } = minimalChange(before, after);
      expect(before.slice(0, from) + insert + before.slice(to), `${before} → ${after}`).toBe(after);
    }
  });
});

describe('agent proposal', () => {
  it('shows a proposal for a tab with the text the agent read, and brings the tab forward', () => {
    const { result, revealTab } = setup();

    let shown;
    act(() => { shown = result.current.show(input); });

    expect(shown).toEqual({ shown: true });
    expect(result.current.proposal).toEqual({ proposalId: 'p1', tabId: 'tab-1', title: 'Plan', before: '# Plan\n\nold', after: '# Plan\n\nnew' });
    expect(revealTab).toHaveBeenCalledWith('tab-1');
  });

  it('refuses a missing or empty tab, changed text, and a second proposal while one waits', () => {
    const { result } = setup();

    expect(result.current.show({ ...input, tabId: 'gone' })).toMatchObject({ shown: false, reason: 'missing' });
    expect(result.current.show({ ...input, tabId: 'blank-1' })).toMatchObject({ shown: false, reason: 'missing' });
    expect(result.current.show({ ...input, baseContent: '# Plan\n\nolder' })).toMatchObject({ shown: false, reason: 'stale' });

    act(() => { result.current.show(input); });
    // A second command can arrive before React renders the first.
    expect(result.current.show({ ...input, proposalId: 'p2' })).toMatchObject({ shown: false, reason: 'busy' });
  });

  it('applies an accepted proposal and reports it', () => {
    const { result, api, applyContent } = setup();
    act(() => { result.current.show(input); });

    act(() => { result.current.accept(); });

    expect(applyContent).toHaveBeenCalledWith(tab, '# Plan\n\nold', '# Plan\n\nnew');
    expect(api.app.reportAgentProposal).toHaveBeenCalledWith({ proposalId: 'p1', status: 'accepted' });
    expect(result.current.proposal).toBeNull();
  });

  it('reports a discarded proposal without changing the note', () => {
    const { result, api, applyContent } = setup();
    act(() => { result.current.show(input); });

    act(() => { result.current.discard(); });

    expect(applyContent).not.toHaveBeenCalled();
    expect(api.app.reportAgentProposal).toHaveBeenCalledWith({ proposalId: 'p1', status: 'discarded' });
    expect(result.current.proposal).toBeNull();
  });

  it('does not apply a proposal once the note changed under it, and reports it expired', () => {
    const { result, api, applyContent, contents } = setup();
    act(() => { result.current.show(input); });
    contents['tab-1'] = '# Plan\n\nold, edited elsewhere';

    act(() => { result.current.accept(); });

    expect(applyContent).not.toHaveBeenCalled();
    expect(api.app.reportAgentProposal).toHaveBeenCalledWith({ proposalId: 'p1', status: 'expired' });
  });

  it('reports each proposal once', () => {
    const { result, api } = setup();
    act(() => { result.current.show(input); });
    act(() => {
      result.current.accept();
      result.current.discard();
    });
    expect(api.app.reportAgentProposal).toHaveBeenCalledOnce();
  });
});
