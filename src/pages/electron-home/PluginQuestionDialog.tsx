import { useEffect, useState } from 'react';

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
import type { PluginPermission } from '@/core/plugin-manifest';
import { getHackDeskAPI } from '@/lib/electron-api';
import { newPermissions, type PluginQuestion, type UserPlugin } from '@/lib/user-plugins';

export type AskedAboutPlugin = { plugin: UserPlugin; about: PluginQuestion['about'] | 'remove' };

const PERMISSION_LABELS: Record<PluginPermission, string> = {
  'notes.read': 'Your notes (read)',
  'notes.write': 'Your notes (change)',
  network: 'The network',
  files: 'Files on this computer',
  secrets: 'Passwords and keys you give it',
  shell: 'Other programs on this computer',
  background: 'Everything on this computer, in the background',
};

function describePermissions(permissions: PluginPermission[]) {
  const both = permissions.includes('notes.read') && permissions.includes('notes.write');
  const labels = permissions.map((permission) => PERMISSION_LABELS[permission]);
  if (!both) return labels.length > 0 ? labels : ['Nothing in particular'];
  return ['Your notes (read and change)', ...labels.filter((label) => !label.startsWith('Your notes'))];
}

/** Asks before a plugin runs, uses more than before, or goes. */
export function PluginQuestionDialog({ asked, fromAgent = false, onCancel, onConfirm }: {
  asked: AskedAboutPlugin | null;
  /** A coding agent wants it, not the user. */
  fromAgent?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={asked !== null} onOpenChange={(open) => { if (!open) onCancel(); }}>
      {asked ? (
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {{ 'turn-on': 'Turn on', reload: 'Reload', remove: 'Remove' }[asked.about]} “{asked.plugin.title}”?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {describeQuestion(asked)}{fromAgent ? ' A coding agent asked for this and can update it later without asking.' : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {asked.about === 'remove' ? null : (
            <dl className="grid grid-cols-4 gap-x-4 gap-y-1 text-xs leading-5">
              <dt className="text-text-subtle">{asked.about === 'reload' ? 'Now also uses' : 'Uses'}</dt>
              <dd className="col-span-3 text-text-default">
                {describePermissions(asked.about === 'reload' ? newPermissions(asked.plugin) : asked.plugin.files?.permissions ?? []).join(', ')}
              </dd>
              <dt className="text-text-subtle">Folder</dt>
              <dd className="col-span-3 break-all font-mono text-text-default">{asked.plugin.path}</dd>
            </dl>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant={asked.about === 'remove' ? 'destructive-solid' : 'primary'} onClick={onConfirm}>
              {{ 'turn-on': 'Turn On', reload: 'Reload', remove: 'Remove' }[asked.about]}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      ) : null}
    </AlertDialog>
  );
}

function describeQuestion({ plugin: { version, files }, about }: AskedAboutPlugin) {
  if (about === 'remove') return 'Its folder and settings move to the Trash.';
  if (about === 'reload') {
    return `Version ${files?.version} uses more than ${version}.`;
  }
  return 'A plugin can do anything HackDesk can. Only turn on ones you trust.';
}

/** Asks the user for the coding agent that ran `hackdesk plugin apply`, which waits for the answer. */
export function AgentPluginQuestion() {
  const [question, setQuestion] = useState<PluginQuestion | null>(null);

  useEffect(() => {
    const api = getHackDeskAPI()?.plugins;
    if (!api?.getQuestion || !api.onDidAsk) return;
    let told = false;
    const stop = api.onDidAsk((next) => {
      told = true;
      setQuestion(next);
    });
    // An agent may have asked before this window opened.
    api.getQuestion().then((current) => { if (!told) setQuestion(current); }, (error: unknown) => {
      console.error('The question about a plugin could not be read.', error);
    });
    return () => {
      told = true;
      stop();
    };
  }, []);

  const answer = (allowed: boolean) => {
    if (!question) return;
    setQuestion(null);
    void getHackDeskAPI()?.plugins?.answer?.(question.key, allowed);
  };
  return <PluginQuestionDialog asked={question} fromAgent onCancel={() => answer(false)} onConfirm={() => answer(true)} />;
}
