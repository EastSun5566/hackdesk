import { fuzzySearch, type PickItem } from '@hackdesk/plugin';
import type { AppCommand } from '@hackdesk/plugin/proposed';

/** The palette's own command, which it doesn't list. */
export const SHOW_PALETTE = 'hackdesk.palette.show';

/** A line of the palette, and what it runs. */
export type PaletteItem = PickItem & { command: string; args?: unknown };

const EVERYDAY = new Set(['create', 'note', 'folder', 'view']);

/** Commands that show only while searching, under a heading of their own, in this order. */
const SEARCHED_ONLY = [
  { category: 'account', group: 'Account' },
  { category: 'settings', group: 'Settings' },
  { category: 'appearance', group: 'Appearance' },
  { category: 'theme', group: 'Appearance' },
];
const SEARCHED_ONLY_CATEGORIES = new Set(SEARCHED_ONLY.map(({ category }) => category));

/** How many commands a search shows, besides those under a heading of their own. */
const RESULT_LIMIT = 8;

function search(commands: AppCommand[], query: string) {
  return fuzzySearch(commands, query, {
    primary: ({ title, otherTitle }) => [otherTitle, title],
    secondary: ({ description, category, keywords }) => [description, category, ...keywords],
  });
}

function toItem(group: string, { id, title, icon, shortcut, disabledReason, current }: AppCommand): PaletteItem {
  return {
    id, command: id, group, title, icon, shortcut, current,
    detail: disabledReason,
    disabled: Boolean(disabledReason ?? current),
  };
}

/** What the palette shows for a query: every command, everyday ones first, when it is empty. */
export function getPaletteItems(commands: AppCommand[], query: string): PaletteItem[] {
  const text = query.trim();
  const ordinary = commands.filter(({ id, category }) => id !== SHOW_PALETTE && !SEARCHED_ONLY_CATEGORIES.has(category));
  if (!text) {
    return [
      ...ordinary.filter(({ category }) => EVERYDAY.has(category)),
      ...ordinary.filter(({ category }) => !EVERYDAY.has(category)),
    ].map((command) => toItem('Commands', command));
  }

  return [
    ...search(ordinary, text).slice(0, RESULT_LIMIT).map((command) => toItem('Actions', command)),
    ...SEARCHED_ONLY.flatMap(({ category, group }) => (
      search(commands.filter((command) => command.category === category), text).map((command) => toItem(group, command))
    )),
    {
      id: 'finder',
      command: 'search-notes',
      args: { query: text },
      group: 'Finder',
      title: `Show Finder Results for “${text}”`,
      icon: commands.find(({ id }) => id === 'search-notes')?.icon,
      highlight: false,
    },
  ];
}
