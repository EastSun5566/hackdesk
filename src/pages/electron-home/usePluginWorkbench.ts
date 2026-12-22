import { useLayoutEffect, useRef } from 'react';

import type { AppCommand } from '@/core/plugin-api';
import { getElectronAction, isElectronAction } from '@/lib/electron-actions';
import type { ElectronActionId } from '@/lib/electron-api';

import { providePluginWorkbench } from './built-in-plugins';
import { pickFromList } from './pick-from-list';
import type { ChoiceCommand } from './workbench-commands';
import type { OverlayStore } from './WorkbenchOverlaysContext';

/**
 * Gives plugins the window's commands and its list to pick from, as `hd.proposed.commands`,
 * `hd.commands.run` and `hd.ui.pick`. Returns what to call once that list has closed.
 */
export function usePluginWorkbench({ overlayStore, listActions, listChoices, runAction, openQuickOpen, showFinderResults }: {
  overlayStore: OverlayStore;
  listActions: () => AppCommand[];
  listChoices: () => ChoiceCommand[];
  runAction: (actionId: ElectronActionId) => void;
  openQuickOpen: (openedFrom?: 'commands') => void;
  showFinderResults: (query: string) => void;
}) {
  const runOnceClosed = useRef<(() => void) | null>(null);

  function runCommand(commandId: string, args?: unknown) {
    const run = getRunner(commandId, (args ?? {}) as { openedFrom?: unknown; query?: unknown });
    const { picker } = overlayStore.getState();
    if (picker?.mode !== 'plugin' || !picker.request.picked) {
      run();
      return;
    }

    // The list this was picked from closes in the same step, so only what the command shows is seen.
    overlayStore.controls.close('picker');
    const context = isElectronAction(commandId) && getElectronAction(commandId).keyboardContext;
    // These act on the focused part of the workbench, which can't take the focus while the list is there.
    if (context === 'region' || context === 'scroll') runOnceClosed.current = run;
    else run();
  }

  function getRunner(commandId: string, { openedFrom, query }: { openedFrom?: unknown; query?: unknown }) {
    if (commandId === 'open-quick-open' && openedFrom === 'commands') return () => openQuickOpen(openedFrom);
    if (commandId === 'search-notes' && typeof query === 'string') return () => showFinderResults(query);
    if (isElectronAction(commandId)) return () => runAction(commandId);
    const choice = listChoices().find(({ id }) => id === commandId);
    if (!choice) throw new Error(`Unknown command: ${commandId}`);
    return choice.run;
  }

  // Every render, so a plugin always gets the commands as they are now.
  useLayoutEffect(() => providePluginWorkbench({
    pick: (options) => pickFromList(overlayStore, options),
    listCommands: () => [...listActions(), ...listChoices()],
    runCommand,
  }));

  return () => {
    const run = runOnceClosed.current;
    runOnceClosed.current = null;
    run?.();
  };
}
