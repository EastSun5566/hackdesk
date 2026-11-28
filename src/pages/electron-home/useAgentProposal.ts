import { useCallback, useRef, useState } from 'react';

import { toast } from '@/components/ui/toast';
import type { AgentProposalDecision, AgentProposalInput, AgentProposalShown } from '@/lib/agent-bridge';
import type { HackDeskElectronAPI } from '@/lib/electron-api';

import type { PendingAgentProposal } from './AgentProposalDialog';
import type { OpenNoteTab } from './note-workspace';

/** The one span that differs between two texts, as a single change: text before and after it stays. */
export function minimalChange(before: string, after: string) {
  let start = 0;
  const shorter = Math.min(before.length, after.length);
  while (start < shorter && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) };
}

/**
 * A coding agent's proposal for an open tab: shown for review only while the tab still has the text
 * the agent read, one at a time, and applied only while the tab still has that text.
 */
export function useAgentProposal({ api, tabs, getTabTitle, getTabContent, revealTab, applyContent }: {
  api?: HackDeskElectronAPI;
  tabs: Record<string, OpenNoteTab>;
  getTabTitle: (tab: OpenNoteTab) => string;
  getTabContent: (tab: OpenNoteTab) => string;
  revealTab: (tabId: string) => void;
  /** Puts `after` in the tab's editor in place of `before`, unsaved. */
  applyContent: (tab: OpenNoteTab, before: string, after: string) => void;
}) {
  const [proposal, setProposal] = useState<PendingAgentProposal | null>(null);
  // Commands arrive between renders; the ref sees a proposal shown a moment ago.
  const proposalRef = useRef<PendingAgentProposal | null>(null);

  const show = useCallback((input: AgentProposalInput): AgentProposalShown => {
    if (proposalRef.current) {
      return { shown: false, reason: 'busy', error: 'Another proposal is waiting for the user. Check it with GET /v1/proposals/<id>.' };
    }
    const tab = tabs[input.tabId];
    if (!tab || tab.kind === 'blank') {
      return { shown: false, reason: 'missing', error: 'No open note tab has that id. Get the tabs from GET /v1/editor.' };
    }
    if (getTabContent(tab) !== input.baseContent) {
      return { shown: false, reason: 'stale', error: 'The tab text changed since you read it. Read it again from GET /v1/editor.' };
    }
    const next = { proposalId: input.proposalId, tabId: tab.tabId, title: getTabTitle(tab), before: input.baseContent, after: input.content };
    proposalRef.current = next;
    setProposal(next);
    revealTab(tab.tabId);
    return { shown: true };
  }, [getTabContent, getTabTitle, revealTab, tabs]);

  const finish = useCallback((status: AgentProposalDecision['status']) => {
    const current = proposalRef.current;
    if (!current) return;
    proposalRef.current = null;
    setProposal(null);
    void api?.app.reportAgentProposal?.({ proposalId: current.proposalId, status });
  }, [api]);

  const accept = useCallback(() => {
    const current = proposalRef.current;
    if (!current) return;
    const tab = tabs[current.tabId];
    if (!tab || getTabContent(tab) !== current.before) {
      toast.info('The note changed, so the agent’s proposal no longer applies.');
      finish('expired');
      return;
    }
    applyContent(tab, current.before, current.after);
    finish('accepted');
  }, [applyContent, finish, getTabContent, tabs]);

  const discard = useCallback(() => finish('discarded'), [finish]);

  return { proposal, show, accept, discard };
}
