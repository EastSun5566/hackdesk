import * as React from 'react';
import { Command as CommandPrimitive } from 'cmdk';
import { Search } from 'lucide-react';

import { cn } from '@/lib/utils';
import { MENU_ITEM_ARIA_SELECTED_CLASS, MENU_SEPARATOR_CLASS, MENU_SHORTCUT_CLASS } from './layers';

const commandVariantClassNames = {
  default: 'bg-background-raised',
  // The command palette: on the page background, darker than a raised surface in dark themes,
  // which is also the background its --command-* text colours are checked against.
  palette: 'bg-background-default',
} as const;

const Command = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive> & { variant?: keyof typeof commandVariantClassNames }
>(({ className, variant = 'default', ...props }, ref) => (
  <CommandPrimitive
    ref={ref}
    className={cn(
      'flex h-full w-full flex-col overflow-hidden rounded text-text-default',
      commandVariantClassNames[variant],
      className,
    )}
    {...props}
  />
));
Command.displayName = CommandPrimitive.displayName;

const commandInputVariantClassNames = {
  default: { wrapper: 'px-5', icon: 'mr-2', trailing: '' },
  // Lines the icon, the text and the trailing button up with the icon, title and accessory of
  // `row` items in a `palette` list (6px list inset + 10px row padding, a 20px icon column).
  palette: { wrapper: 'px-4', icon: 'mr-2.5 size-5', trailing: '-mr-2' },
} as const;

const CommandInput = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Input>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Input> & {
    trailing?: React.ReactNode;
    variant?: keyof typeof commandInputVariantClassNames;
  }
>(({ className, trailing, variant = 'default', ...props }, ref) => (
  <div className={cn('flex items-center border-b border-border-subtle', commandInputVariantClassNames[variant].wrapper)} data-cmdk-input-wrapper="">
    <span aria-hidden="true" className={cn('flex shrink-0 items-center justify-center', commandInputVariantClassNames[variant].icon)}>
      <Search className="h-4 w-4 text-[color:var(--command-placeholder)]" />
    </span>
    <CommandPrimitive.Input
      ref={ref}
      className={cn(
        'flex h-11 w-full rounded bg-transparent py-3 text-sm text-[color:var(--command-item-title)] outline-hidden placeholder:text-[color:var(--command-placeholder)] disabled:opacity-50',
        className,
      )}
      {...props}
    />
    {trailing ? <div className={cn('ml-2 flex shrink-0 items-center self-stretch', commandInputVariantClassNames[variant].trailing)}>{trailing}</div> : null}
  </div>
));

CommandInput.displayName = CommandPrimitive.Input.displayName;

const commandListVariantClassNames = {
  default: 'max-h-[300px]',
  // A fixed height whatever the results, so typing never resizes the dialog; inset rows.
  palette: 'h-[min(22rem,calc(88dvh-8rem))] overscroll-contain p-1.5 scroll-py-1.5',
} as const;

const CommandList = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.List> & {
    /** Space above the first and below the last item, for a list in a popover. */
    padded?: boolean;
    variant?: keyof typeof commandListVariantClassNames;
  }
>(({ className, padded = false, variant = 'default', ...props }, ref) => (
  <CommandPrimitive.List
    ref={ref}
    className={cn('overflow-y-auto overflow-x-hidden', commandListVariantClassNames[variant], padded && 'py-1.5', className)}
    {...props}
  />
));

CommandList.displayName = CommandPrimitive.List.displayName;

const commandEmptyVariantClassNames = {
  default: 'py-6 text-center',
  // Centred in a fixed-height list.
  fill: 'flex h-full items-center justify-center text-[color:var(--command-item-meta)]',
} as const;

const CommandEmpty = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Empty>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Empty> & { variant?: keyof typeof commandEmptyVariantClassNames }
>(({ variant = 'default', ...props }, ref) => (
  <CommandPrimitive.Empty
    ref={ref}
    className={cn('text-sm', commandEmptyVariantClassNames[variant])}
    {...props}
  />
));

CommandEmpty.displayName = CommandPrimitive.Empty.displayName;

const commandGroupVariantClassNames = {
  default: '**:[[cmdk-group-heading]]:px-5 **:[[cmdk-group-heading]]:py-2',
  // A fixed-height heading, aligned with the text of inset `row` items.
  palette: '**:[[cmdk-group-heading]]:flex **:[[cmdk-group-heading]]:h-7 **:[[cmdk-group-heading]]:items-center **:[[cmdk-group-heading]]:px-2.5',
} as const;

const CommandGroup = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Group>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Group> & { variant?: keyof typeof commandGroupVariantClassNames }
>(({ className, variant = 'default', ...props }, ref) => (
  <CommandPrimitive.Group
    ref={ref}
    className={cn(
      'overflow-hidden text-text-default **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:font-semibold **:[[cmdk-group-heading]]:text-[color:var(--command-item-meta)]',
      commandGroupVariantClassNames[variant],
      className,
    )}
    {...props}
  />
));

CommandGroup.displayName = CommandPrimitive.Group.displayName;

const CommandSeparator = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.Separator
    ref={ref}
    className={cn(MENU_SEPARATOR_CLASS, className)}
    {...props}
  />
));
CommandSeparator.displayName = CommandPrimitive.Separator.displayName;

const commandItemVariantClassNames = {
  default: '',
  // One line of a fixed height, inset with rounded corners like the sidebar's rows.
  row: 'h-8 gap-2.5 rounded px-2.5 py-0',
} as const;

const CommandItem = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Item> & { variant?: keyof typeof commandItemVariantClassNames }
>(({ className, variant = 'default', ...props }, ref) => (
  <CommandPrimitive.Item
    ref={ref}
    className={cn(
      MENU_ITEM_ARIA_SELECTED_CLASS,
      commandItemVariantClassNames[variant],
      // The keyboard cursor jumps between items; a colour fade makes it trail behind the keys.
      'transition-none',
      'text-[color:var(--command-item-title)] outline-hidden aria-selected:[--command-item-title:var(--command-selected-title)] aria-selected:[--command-item-meta:var(--command-selected-meta)] aria-selected:[--command-item-match:var(--command-selected-match)]',
      className,
    )}
    {...props}
  />
));

CommandItem.displayName = CommandPrimitive.Item.displayName;

const CommandShortcut = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) => {
  return (
    <span
      className={cn(
        MENU_SHORTCUT_CLASS,
        'tabular-nums text-[color:var(--command-item-meta)]',
        className,
      )}
      {...props}
    />
  );
};
CommandShortcut.displayName = 'CommandShortcut';

export {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut,
  CommandSeparator,
};
