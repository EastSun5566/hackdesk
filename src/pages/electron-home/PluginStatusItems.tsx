import { Suspense, type ComponentType } from 'react';

import { Tooltip } from '@/components/ui/tooltip';
import { isElectronAction } from '@/lib/electron-actions';
import type { ElectronActionId } from '@/lib/electron-api';
import { cn } from '@/lib/utils';

import { PluginBoundary } from './PluginBoundary';
import type { StatusItem } from './plugins';
import { FOCUS_RING_INSET_CLASS } from './ui';

// An item that shows nothing for now takes no space.
const ITEM_CLASS = 'block h-6 min-w-0 max-w-48 truncate leading-6 tabular-nums empty:hidden';

/** What plugins show in the status line, each with its name in a tooltip. */
export function PluginStatusItems({ items, onRunCommand }: {
  items: StatusItem[];
  onRunCommand: (commandId: ElectronActionId) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="ml-auto flex max-w-1/2 min-w-0 shrink-0 items-center gap-3 overflow-hidden">
      {items.map(({ key, pluginId, title, command, Component }) => {
        // It gets no props.
        const Item = Component as ComponentType;
        const content = <Suspense fallback={null}><Item /></Suspense>;
        return (
          <PluginBoundary key={key} pluginId={pluginId} title={title} className={ITEM_CLASS}>
            <Tooltip content={title} side="top">
              {command && isElectronAction(command) ? (
                <button
                  type="button"
                  aria-description={title}
                  // Who clicks it while writing goes on writing.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onRunCommand(command)}
                  className={cn(ITEM_CLASS, 'rounded-sm px-1 hover:text-text-default', FOCUS_RING_INSET_CLASS)}
                >
                  {content}
                </button>
              ) : <span className={ITEM_CLASS}>{content}</span>}
            </Tooltip>
          </PluginBoundary>
        );
      })}
    </div>
  );
}
