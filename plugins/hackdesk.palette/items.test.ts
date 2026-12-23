import { describe, expect, it } from 'vitest';

import type { AppCommand } from '@hackdesk/plugin/proposed';

import { getPaletteItems, SHOW_PALETTE } from './items';

function command(id: string, title: string, more: Partial<AppCommand> = {}): AppCommand {
  return { id, title, description: '', keywords: [], category: 'app', icon: null, ...more };
}

const commands = [
  command('open-settings', 'Open Settings', { keywords: ['preferences'] }),
  command('new-note', 'New Note', { category: 'create', description: 'Start a blank document.' }),
  command('toggle-book-contents', 'Hide Book Contents', { otherTitle: 'Toggle Book Contents', category: 'view' }),
  command(SHOW_PALETTE, 'Command Palette', { category: 'navigation' }),
];
const titles = (query: string) => getPaletteItems(commands, query).map((item) => item.title);

describe('palette items', () => {
  it('lists everyday commands first, and not the palette itself', () => {
    expect(titles('')).toEqual(['New Note', 'Hide Book Contents', 'Open Settings']);
    expect(titles('command palette')).not.toContain('Command Palette');
  });

  it('finds a command by its title, description or keywords, with typos', () => {
    expect(titles('setings')[0]).toBe('Open Settings');
    expect(titles('blank document')[0]).toBe('New Note');
    expect(titles('preferences')[0]).toBe('Open Settings');
    expect(titles('toggle book')[0]).toBe('Hide Book Contents');
  });

  it('offers the Finder for what was typed, last', () => {
    expect(getPaletteItems(commands, ' weekly ').at(-1)).toMatchObject({
      title: 'Show Finder Results for “weekly”', group: 'Finder', command: 'search-notes', args: { query: 'weekly' },
    });
    expect(titles('   ')).toEqual(titles(''));
  });
});
