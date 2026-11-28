import { useMemo } from 'react';

import { NoteComparisonView } from '@/components/NoteComparisonView';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export type PendingAgentProposal = {
  proposalId: string;
  tabId: string;
  title: string;
  before: string;
  after: string;
};

/** Shows a coding agent's proposed text for an open note beside the current text, to accept or discard. */
export function AgentProposalDialog({ proposal, onAccept, onDiscard }: {
  proposal: PendingAgentProposal;
  onAccept: () => void;
  onDiscard: () => void;
}) {
  const input = useMemo(() => ({ kind: 'text' as const, before: proposal.before, after: proposal.after }), [proposal.after, proposal.before]);
  return <Dialog open onOpenChange={(open) => { if (!open) onDiscard(); }}>
    <DialogContent size="comparison" onKeyDown={event => event.stopPropagation()}>
      <DialogHeader variant="beside-close" className="shrink-0">
        <DialogTitle>An agent proposed changes to {proposal.title || 'this note'}</DialogTitle>
        <DialogDescription>Accept puts the change in the editor, unsaved; you can undo it or save it as usual.</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 overflow-auto p-1">
        <NoteComparisonView input={input} beforeLabel="Current" afterLabel="Agent's version" />
      </div>
      <DialogFooter className="shrink-0">
        <Button variant="secondary" onClick={onDiscard}>Discard</Button>
        <Button onClick={onAccept}>Accept</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
