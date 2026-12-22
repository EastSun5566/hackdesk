import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { TextEdit } from '@hackdesk/plugin';

import { OutlineView } from './OutlineView';

const NOTE = '# Trip\nintro\n\n## Getting there\nfly\n\n### Tickets\nearly\n\n## Stay\ncentral\n\n## Days\none a day\n';

/** The outline of a note, which it can edit. */
function openOutline(text = NOTE, state?: unknown) {
  const reveal = vi.fn();
  const kept = vi.fn();
  let note = text;
  let setNote: (next: string) => void = () => undefined;
  function Host() {
    const [shown, setShown] = useState(text);
    setNote = setShown;
    const edit = (edits: TextEdit | TextEdit[]) => {
      note = [edits].flat().sort((a, b) => b.from - a.from)
        .reduce((all, { from, to = from, insert = '' }) => all.slice(0, from) + insert + all.slice(to), note);
      setShown(note);
    };
    return <OutlineView document={{ uri: 'draft://a', title: 'A', text: shown, edit, reveal }} state={state} setState={kept} />;
  }
  render(<Host />);
  const row = (name: string) => screen.getByRole('treeitem', { name });
  return {
    reveal,
    kept,
    row,
    text: () => note,
    /** The note as another pane changes it. */
    type: (next: string) => act(() => {
      note = next;
      setNote(next);
    }),
    rows: () => screen.getAllByRole('treeitem').map((item) => `${item.getAttribute('aria-level')} ${item.getAttribute('aria-label')}`),
    press: (key: string, options: object = {}) => fireEvent.keyDown(document.activeElement!, { key, ...options }),
  };
}

describe('the outline of a note', () => {
  it('shows its headings by level, with the words under each', () => {
    const { row, rows } = openOutline();
    expect(rows()).toEqual(['1 Trip', '2 Getting there', '3 Tickets', '2 Stay', '2 Days']);
    expect(within(row('Getting there')).getByTitle('5 words')).toHaveTextContent('5');
    expect(row('Trip')).toHaveAttribute('aria-expanded', 'true');
    expect(row('Stay')).not.toHaveAttribute('aria-expanded');
  });

  it('starts at the outermost level there is, and says when there is none', () => {
    const { rows, type } = openOutline('### A\n#### B\n');
    expect(rows()).toEqual(['1 A', '2 B']);
    type('Only text');
    expect(screen.getByText(/^No headings yet/)).toBeVisible();
    type('# New');
    expect(rows()).toEqual(['1 New']);
  });

  it('goes to a section on a click or Enter', () => {
    const { press, reveal, row } = openOutline();
    fireEvent.click(row('Stay'));
    expect(reveal).toHaveBeenLastCalledWith(NOTE.indexOf('## Stay'));
    act(() => row('Stay').focus());
    press('ArrowDown');
    expect(row('Days')).toHaveFocus();
    press('Enter');
    expect(reveal).toHaveBeenLastCalledWith(NOTE.indexOf('## Days'));
  });

  it('folds and unfolds, and keeps that with the tab', () => {
    const { kept, press, reveal, row, rows } = openOutline();
    act(() => row('Trip').focus());
    press('ArrowDown');
    press('ArrowLeft');
    expect(rows()).toEqual(['1 Trip', '2 Getting there', '2 Stay', '2 Days']);
    expect(row('Getting there')).toHaveAttribute('aria-expanded', 'false');
    expect(kept).toHaveBeenLastCalledWith({ folded: ['1 Getting there'], selected: '1 Getting there' });
    press('ArrowRight');
    press('ArrowRight');
    expect(row('Tickets')).toHaveFocus();

    // The selected row is never one that is out of sight.
    fireEvent.click(row('Trip').querySelector('[data-fold]')!);
    expect(rows()).toEqual(['1 Trip']);
    expect(row('Trip')).toHaveAttribute('tabindex', '0');
    expect(reveal).not.toHaveBeenCalled();
  });

  it('opens as the tab left it, and ignores what it can\'t read', () => {
    const { rows, row } = openOutline(NOTE, { folded: ['1 Getting there', 4], selected: '1 Stay' });
    expect(rows()).toEqual(['1 Trip', '2 Getting there', '2 Stay', '2 Days']);
    expect(row('Stay')).toHaveAttribute('tabindex', '0');
    expect(row('Trip')).toHaveAttribute('tabindex', '-1');
  });

  it('opens with a state that isn\'t one', () => {
    expect(openOutline(NOTE, 'nonsense').rows()).toHaveLength(5);
  });

  it('moves a section with Alt and the arrow keys, which keeps the keyboard', () => {
    const { press, row, rows, text } = openOutline();
    act(() => row('Days').focus());
    press('ArrowUp', { altKey: true });
    expect(rows()).toEqual(['1 Trip', '2 Getting there', '3 Tickets', '2 Days', '2 Stay']);
    expect(row('Days')).toHaveFocus();
    // Before Tickets it could not keep its level, so it goes on to the next place.
    press('ArrowUp', { altKey: true });
    expect(rows()).toEqual(['1 Trip', '2 Days', '2 Getting there', '3 Tickets', '2 Stay']);
    press('ArrowDown', { altKey: true });
    press('ArrowDown', { altKey: true });
    press('ArrowDown', { altKey: true });
    expect(text()).toBe(NOTE);

    press('ArrowRight', { altKey: true });
    expect(text()).toBe(NOTE.replace('## Days', '### Days'));
    press('ArrowRight', { altKey: true });
    expect(text()).toBe(NOTE.replace('## Days', '### Days'));
    press('ArrowLeft', { altKey: true });
    expect(text()).toBe(NOTE);
    expect(row('Days')).toHaveFocus();
  });

  it('opens a folded section that something moves into', () => {
    const { press, row, rows } = openOutline('# A\n## B\n### C\n## D\n', { folded: ['1 B'] });
    act(() => row('D').focus());
    press('ArrowRight', { altKey: true });
    expect(rows()).toEqual(['1 A', '2 B', '3 C', '3 D']);
  });

  it('keeps the keyboard on a section whose title is there twice', () => {
    const { press, row, rows } = openOutline('# Day\none\n\n# Night\n\n# Day\ntwo\n');
    const second = screen.getAllByRole('treeitem', { name: 'Day' })[1]!;
    act(() => second.focus());
    press('ArrowUp', { altKey: true });
    press('ArrowUp', { altKey: true });
    expect(rows()).toEqual(['1 Day', '1 Day', '1 Night']);
    expect(screen.getAllByRole('treeitem', { name: 'Day' })[0]).toHaveFocus();
    expect(row('Night')).not.toHaveFocus();
  });

  it('says why a section can\'t move, until something else happens', () => {
    const { press, row, text } = openOutline('# A\n\n# B\n```\nno end');
    act(() => row('B').focus());
    press('ArrowUp', { altKey: true });
    expect(screen.getByRole('alert')).toHaveTextContent('“B” can\'t go there');
    expect(text()).toBe('# A\n\n# B\n```\nno end');
    press('ArrowUp');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('leaves the app\'s own keys alone', () => {
    const { press, row, text } = openOutline();
    act(() => row('Days').focus());
    expect(press('ArrowUp', { altKey: true, ctrlKey: true })).toBe(true);
    expect(press('k', { metaKey: true })).toBe(true);
    expect(text()).toBe(NOTE);
  });

  describe('a drag', () => {
    /** Drags a row; the tree starts at the top, so a row is 32 high. */
    function drag(name: string, { to, dx = 0, release = true }: { to: number; dx?: number; release?: boolean }) {
      const row = screen.getByRole('treeitem', { name });
      fireEvent.pointerDown(row, { button: 0, buttons: 1, clientX: 100, clientY: 10 });
      fireEvent.pointerMove(row, { buttons: 1, clientX: 100 + dx, clientY: to * 32 });
      const line = document.querySelector('[data-drop-line]');
      const shown = line && { level: line.getAttribute('data-drop-line'), label: line.textContent };
      if (release) {
        fireEvent.pointerUp(row, { button: 0 });
        fireEvent.click(row);
      }
      return shown;
    }

    it('moves the section with what is under it, to the level it is held at', () => {
      const { reveal, rows, text } = openOutline();
      expect(drag('Stay', { to: 1 })).toEqual({ level: '2', label: '' });
      expect(rows()).toEqual(['1 Trip', '2 Stay', '2 Getting there', '3 Tickets', '2 Days']);
      expect(drag('Days', { to: 5, dx: 26 })).toEqual({ level: '3', label: 'H2 → H3' });
      expect(text()).toContain('### Days');
      expect(drag('Getting there', { to: 0, dx: -40 })).toEqual({ level: '1', label: 'H2 → H1' });
      expect(rows()).toEqual(['1 Getting there', '2 Tickets', '2 Days', '1 Trip', '2 Stay']);
      expect(reveal).not.toHaveBeenCalled();
    });

    it('does nothing in its own place, on Escape, or for another button', () => {
      const { row, text } = openOutline();
      expect(drag('Getting there', { to: 2 })).toBeNull();
      act(() => row('Days').focus());
      expect(drag('Days', { to: 1, release: false })).not.toBeNull();
      fireEvent.keyDown(row('Days'), { key: 'Escape' });
      expect(document.querySelector('[data-drop-line]')).toBeNull();
      fireEvent.pointerMove(row('Days'), { buttons: 1, clientX: 100, clientY: 32 });
      fireEvent.pointerUp(row('Days'), { button: 0 });
      fireEvent.pointerDown(row('Days'), { button: 2, buttons: 2, clientX: 100, clientY: 10 });
      fireEvent.pointerMove(row('Days'), { buttons: 2, clientX: 100, clientY: 32 });
      fireEvent.pointerUp(row('Days'), { button: 2 });
      expect(text()).toBe(NOTE);
    });

    it('starts only once the pointer has moved a little', () => {
      const { reveal, row } = openOutline();
      fireEvent.pointerDown(row('Days'), { button: 0, buttons: 1, clientX: 100, clientY: 140 });
      fireEvent.pointerMove(row('Days'), { buttons: 1, clientX: 103, clientY: 142 });
      fireEvent.pointerUp(row('Days'), { button: 0 });
      fireEvent.click(row('Days'));
      expect(reveal).toHaveBeenCalledOnce();
    });
  });
});
