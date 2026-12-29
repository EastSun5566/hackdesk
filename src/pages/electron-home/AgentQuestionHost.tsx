import { useEffect, useMemo, useState } from 'react';

import { NoteComparisonView } from '@/components/NoteComparisonView';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { AgentConfirm, AgentQuestion } from '@/lib/agent-bridge';
import { getHackDeskAPI } from '@/lib/electron-api';

import { PluginQuestionDialog } from './PluginQuestionDialog';

type Answer = (agrees: boolean) => void;

/** Asks the user what an agent can't do on its own (RFC 0002, Waiting for the user), in every window. */
export function AgentQuestionHost() {
  const [question, setQuestion] = useState<AgentQuestion | null>(null);

  useEffect(() => {
    const api = getHackDeskAPI()?.agentBridge;
    if (!api?.getQuestion || !api.onDidAsk) return;
    let told = false;
    const stop = api.onDidAsk((next) => {
      told = true;
      setQuestion(next);
    });
    // An agent may have asked before this window opened.
    api.getQuestion().then((current) => { if (!told) setQuestion(current); }, (error: unknown) => {
      console.error('The question of an agent could not be read.', error);
    });
    return () => {
      told = true;
      stop();
    };
  }, []);

  if (!question) return null;
  const answer: Answer = (agrees) => {
    setQuestion(null);
    void getHackDeskAPI()?.agentBridge?.answer?.(question.id, agrees);
  };
  switch (question.kind) {
    case 'plugin':
      return <PluginQuestionDialog asked={question} fromAgent onCancel={() => answer(false)} onConfirm={() => answer(true)} />;
    case 'review':
      return <ReviewDialog {...question} onAnswer={answer} />;
    case 'confirm':
      return <AgentConfirmDialog {...question} onAnswer={answer} />;
  }
}

function AgentConfirmDialog({ title, detail, about, confirmLabel, destructive, onAnswer }: AgentConfirm & { onAnswer: Answer }) {
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) onAnswer(false); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{detail} A coding agent asked for this.</AlertDialogDescription>
        </AlertDialogHeader>
        {about?.length ? (
          <dl className="max-h-60 space-y-1 overflow-auto rounded border border-border-default bg-background-muted px-2.5 py-2 text-sm">
            {about.map(([name, value]) => (
              <div key={name} className="flex gap-3">
                <dt className="w-16 shrink-0 text-text-subtle">{name}</dt>
                <dd className="min-w-0 whitespace-pre-wrap wrap-anywhere">{value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={destructive ? 'destructive-solid' : 'primary'} onClick={() => onAnswer(true)}>{confirmLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ReviewDialog({ title, before, after, onAnswer }: { title: string; before: string; after: string; onAnswer: Answer }) {
  const input = useMemo(() => ({ kind: 'text' as const, before, after }), [before, after]);
  return (
    // A click beside the dialog is no answer.
    <Dialog open disablePointerDismissal onOpenChange={(open) => { if (!open) onAnswer(false); }}>
      <DialogContent size="comparison" onKeyDown={(event) => event.stopPropagation()}>
        <DialogHeader variant="beside-close" className="shrink-0">
          <DialogTitle>An agent wants to edit {title || 'Untitled'}</DialogTitle>
          <DialogDescription>The changes stay unsaved until you save the note.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-auto p-1">
          <NoteComparisonView input={input} beforeLabel="Now" afterLabel="With the changes" />
        </div>
        <DialogFooter className="shrink-0">
          <Button variant="secondary" onClick={() => onAnswer(false)}>Reject</Button>
          <Button variant="primary" onClick={() => onAnswer(true)}>Accept</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
