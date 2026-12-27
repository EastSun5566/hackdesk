import { Bot, Check, FileDiff, Undo2 } from 'lucide-react';
import { createContext, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';

import { NoteComparisonView } from '@/components/NoteComparisonView';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/toast';
import { TooltipContent, TooltipRoot, TooltipTrigger } from '@/components/ui/tooltip';
import { toDocumentKey } from '@/core/documents/document-key';
import type { AgentComparison } from '@/core/documents/unsaved-notes';

import { getDraftKey, type OpenNoteTab } from './note-workspace';
import type { UnsavedNotesConnection } from './unsaved-notes-connection';

type AgentEdits = {
  isEdited: (tab: OpenNoteTab) => boolean;
  view: (tab: OpenNoteTab) => void;
  undo: (tab: OpenNoteTab) => void;
  keep: (tab: OpenNoteTab) => void;
};

const AgentEditsContext = createContext<AgentEdits | null>(null);

const NONE: readonly string[] = [];
const noSubscription = () => () => undefined;

/** Lets each tab show that an agent edited its note, and the user see the changes and take them back. */
export function AgentEditsProvider({ notes, scopeKey, children }: {
  notes: UnsavedNotesConnection | null;
  scopeKey: string | null;
  children: ReactNode;
}) {
  const edited = useSyncExternalStore(notes?.subscribe ?? noSubscription, () => notes?.getState().agentEdited ?? NONE);
  const [shown, setShown] = useState<{ tab: OpenNoteTab; comparison: AgentComparison } | null>(null);
  const agentEdits = useMemo((): AgentEdits | null => {
    if (!notes || scopeKey === null) return null;
    const keyOf = (tab: OpenNoteTab) => toDocumentKey(scopeKey, getDraftKey(tab)!);
    return {
      isEdited: (tab) => getDraftKey(tab) !== null && edited.includes(keyOf(tab)),
      view(tab) {
        void notes.compareAgentEdits(keyOf(tab)).then(
          (comparison) => { if (comparison) setShown({ tab, comparison }); },
          () => toast.error('Could not show the changes.'),
        );
      },
      undo(tab) {
        void notes.undoAgentEdits(keyOf(tab)).then(
          ({ isPartlyChanged }) => {
            if (isPartlyChanged) toast.info('Some of the agent’s text is still there, because you changed it.');
          },
          () => toast.error('Could not undo the changes.'),
        );
      },
      keep(tab) {
        void notes.dismissAgentEdits(keyOf(tab)).catch(() => undefined);
      },
    };
  }, [edited, notes, scopeKey]);

  const finish = (act: 'undo' | 'keep') => {
    if (shown) agentEdits?.[act](shown.tab);
    setShown(null);
  };
  return (
    <AgentEditsContext.Provider value={agentEdits}>
      {children}
      {shown ? <AgentEditsDialog title={shown.tab.title || 'Untitled'} comparison={shown.comparison} onClose={() => setShown(null)} onFinish={finish} /> : null}
    </AgentEditsContext.Provider>
  );
}

function AgentEditsDialog({ title, comparison, onClose, onFinish }: {
  title: string;
  comparison: AgentComparison;
  onClose: () => void;
  onFinish: (act: 'undo' | 'keep') => void;
}) {
  const input = useMemo(() => ({ kind: 'text' as const, ...comparison }), [comparison]);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent size="comparison" onKeyDown={(event) => event.stopPropagation()}>
        <DialogHeader variant="beside-close" className="shrink-0">
          <DialogTitle>An agent edited {title}</DialogTitle>
          <DialogDescription>The changes are not saved yet.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-auto p-1">
          <NoteComparisonView input={input} beforeLabel="Before" afterLabel="Now" />
        </div>
        <DialogFooter className="shrink-0">
          <Button variant="secondary" onClick={() => onFinish('undo')}>Undo Changes</Button>
          <Button variant="primary" onClick={() => onFinish('keep')}>Keep Changes</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Whether to say in a tab's name that an agent edited its note. */
export const useIsAgentEdited = (tab: OpenNoteTab) => useContext(AgentEditsContext)?.isEdited(tab) ?? false;

/** The mark on the tab of a note that an agent edited, with what to do about it. */
export function AgentEditsMark({ tab, tabIndex }: { tab: OpenNoteTab; tabIndex?: number }) {
  const agentEdits = useContext(AgentEditsContext);
  if (!agentEdits?.isEdited(tab)) return null;
  return (
    <DropdownMenu>
      <TooltipRoot>
        <TooltipTrigger
          render={(
            <DropdownMenuTrigger
              render={(
                <Button
                  variant="ghost"
                  size="icon-sm"
                  tabIndex={tabIndex}
                  className="app-region-no-drag shrink-0"
                  aria-label={`Agent edits in ${tab.title || 'Untitled'}`}
                />
              )}
            >
              <Bot aria-hidden="true" className="h-3.5 w-3.5 text-primary-default" />
            </DropdownMenuTrigger>
          )}
        />
        <TooltipContent side="bottom">Edited by an agent</TooltipContent>
      </TooltipRoot>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={() => agentEdits.view(tab)}>
          <FileDiff aria-hidden="true" className="h-4 w-4" />
          View Changes
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => agentEdits.undo(tab)}>
          <Undo2 aria-hidden="true" className="h-4 w-4" />
          Undo Changes
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => agentEdits.keep(tab)}>
          <Check aria-hidden="true" className="h-4 w-4" />
          Keep Changes
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
