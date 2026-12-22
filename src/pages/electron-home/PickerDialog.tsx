import { Check, X } from 'lucide-react';
import { memo } from 'react';

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/command';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { PickItem } from '@/core/plugin-api';

import { HighlightedText } from './HighlightedText';

export type PickerItem = PickItem & {
  /** Marks the part of `detail` that matches the query, too. */
  highlightDetail?: boolean;
};

const KEY_HINT_CLASS = 'rounded-sm border border-border-default px-1 leading-4 text-text-subtle';

function KeyHint({ keys, label }: { keys: string; label: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <kbd className={KEY_HINT_CLASS}>{keys}</kbd>
      {label}
    </span>
  );
}

/**
 * One result row: icon, title, details and an accessory (a shortcut or a check) in columns on a single
 * line, so every kind of result has the same height and the list never jumps as results change.
 */
function PickerRow({ item, query, onSelect }: { item: PickerItem; query: string; onSelect: () => void }) {
  const { id, title, detail, icon, shortcut, current, disabled, highlight, highlightDetail } = item;
  return (
    <CommandItem variant="row" value={id} disabled={disabled} onSelect={onSelect}>
      <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center text-command-item-meta">{icon}</span>
      <span className="min-w-0 flex-1 truncate font-medium text-command-item-title">
        {highlight === false ? title : <HighlightedText text={title} query={query} />}
      </span>
      {detail ? (
        <span className="max-w-2/5 shrink-0 truncate text-xs text-command-item-meta">
          {highlightDetail ? <HighlightedText text={detail} query={query} acronym={false} /> : detail}
        </span>
      ) : null}
      {shortcut ? <CommandShortcut className="ml-0 shrink-0">{shortcut}</CommandShortcut> : null}
      {current ? (
        <span className="inline-flex shrink-0 items-center text-primary-default">
          <Check aria-hidden="true" className="h-4 w-4" />
          <span className="sr-only">{current}</span>
        </span>
      ) : null}
    </CommandItem>
  );
}

/** Items that follow each other in the same group, under its heading. */
function groupItems<Item extends PickerItem>(items: Item[]) {
  const groups: { heading?: string; items: Item[] }[] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last && last.heading === item.group) last.items.push(item);
    else groups.push({ heading: item.group, items: [item] });
  }
  return groups;
}

type PickerContentProps = {
  open: boolean;
  /** Changes with what the list is for, so each list starts at its top. */
  pickerKey: string;
  title: string;
  /** What the field searches, such as "Search folders". */
  label: string;
  /** Shown when nothing matches. */
  empty: string;
  search: string;
  items: PickerItem[];
  /** Selected at first instead of the top item. */
  initialItemId?: string;
  onSearchChange: (search: string) => void;
  onPick: (item: PickerItem) => void;
  /** When given, Escape goes back to the commands instead of closing. */
  onBack?: () => void;
};

/** What the dialog shows. While it closes, that is what it last showed. */
const PickerContent = memo(function PickerContent({
  pickerKey,
  title,
  label,
  empty,
  search,
  items,
  initialItemId,
  onSearchChange,
  onPick,
  onBack,
}: PickerContentProps) {
  const query = search.trim();

  return (
    <DialogContent placement="top" layout="flush" motion="quick" className="max-w-xl overflow-hidden" showCloseButton={false}>
      <DialogHeader className="sr-only">
        <DialogTitle>{title}</DialogTitle>
        {onBack ? <DialogDescription>Press Esc for commands.</DialogDescription> : null}
      </DialogHeader>
      <Command variant="palette" loop key={pickerKey} label={label} shouldFilter={false} defaultValue={initialItemId}>
        <CommandInput
          variant="palette"
          autoFocus
          value={search}
          onValueChange={onSearchChange}
          placeholder={`${label}…`}
          trailing={(
            <DialogClose size="field" aria-label={`Close ${title.toLowerCase()}`}>
              <X aria-hidden="true" className="h-4 w-4" />
            </DialogClose>
          )}
        />
        <CommandList variant="palette">
          <CommandEmpty variant="fill">{empty}</CommandEmpty>
          {groupItems(items).map((group) => (
            <CommandGroup key={`${group.heading}:${group.items[0].id}`} heading={group.heading} variant="palette">
              {group.items.map((item) => (
                <PickerRow key={item.id} item={item} query={query} onSelect={() => onPick(item)} />
              ))}
            </CommandGroup>
          ))}
        </CommandList>
        <div aria-hidden="true" className="flex h-8 shrink-0 items-center gap-4 border-t border-border-subtle px-4 text-2xs text-text-subtle">
          <KeyHint keys="↑↓" label="Navigate" />
          <KeyHint keys="↵" label="Select" />
          <span className="ml-auto"><KeyHint keys="esc" label={onBack ? 'Commands' : 'Close'} /></span>
        </div>
      </Command>
    </DialogContent>
  );
}, (_, next) => !next.open);

/** A searchable list to pick from. The caller finds the items; this shows them and says which was picked. */
export function PickerDialog<Item extends PickerItem>({ onClose, onClosed, onPick, ...content }: Omit<PickerContentProps, 'items' | 'onPick'> & {
  items: Item[];
  onPick: (item: Item) => void;
  onClose: () => void;
  /** Runs once the dialog is gone and what is behind it can take the focus. */
  onClosed: () => void;
}) {
  const { open, onBack } = content;

  return (
    <Dialog
      open={open}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) onClosed();
      }}
      onOpenChange={(isOpen, details) => {
        if (isOpen) return;
        if (details.reason === 'escape-key' && onBack) {
          details.cancel();
          onBack();
          return;
        }
        onClose();
      }}
    >
      <PickerContent {...content} onPick={(item) => onPick(item as Item)} />
    </Dialog>
  );
}
