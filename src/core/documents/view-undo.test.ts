import { describe, expect, it, vi } from 'vitest';

import { createDocument } from './document';
import { keepDocument, openDocument } from './open-documents';
import { createViewUndo } from './view-undo';

const NOTE = '# A\none\n\n# B\ntwo\n\n# C\nthree\n';

function setup(text = NOTE) {
  const document = createDocument(text);
  const undo = createViewUndo(document, 'outline');
  return {
    ...undo,
    text: () => document.text.toString(),
    edit: (spec: Parameters<typeof document.edit>[0]) => document.edit(spec, 'outline'),
    type: (from: number, insert: string) => document.edit({ from, insert }, 'editor'),
    editor: (spec: Parameters<typeof document.edit>[0]) => document.edit(spec, 'editor'),
    /** Moves C before B, as an outline does. */
    moveC: () => document.edit([{ from: 9, insert: '# C\nthree\n\n' }, { from: 16, to: 27 }], 'outline'),
  };
}
const MOVED = '# A\none\n\n# C\nthree\n\n# B\ntwo\n';

describe('undo in a view', () => {
  it('takes back its edits one by one, and makes them again', () => {
    const { edit, moveC, redo, text, undo } = setup();
    moveC();
    expect(text()).toBe(MOVED);
    edit({ from: 0, insert: '#' });
    undo();
    expect(text()).toBe(MOVED);
    undo();
    expect(text()).toBe(NOTE);
    undo();
    expect(text()).toBe(NOTE);
    redo();
    redo();
    redo();
    expect(text()).toBe(`#${MOVED}`);
  });

  it('forgets what it took back once the view edits again', () => {
    const { edit, moveC, redo, text, undo } = setup();
    moveC();
    undo();
    edit({ from: 0, insert: '#' });
    redo();
    expect(text()).toBe(`#${NOTE}`);
  });

  it('leaves what was typed elsewhere in the note', () => {
    const { edit, moveC, redo, text, type, undo } = setup();
    moveC();
    edit({ from: 0, insert: '#' });
    type(4, '!');
    type(text().length - 1, '!');
    undo();
    undo();
    expect(text()).toBe('# A!\none\n\n# B\ntwo!\n\n# C\nthree\n');
    type(2, '? ');
    redo();
    expect(text()).toBe('# ? A!\none\n\n# C\nthree\n\n# B\ntwo!\n');
  });

  it('leaves an edit whose text was changed since, and those before it', () => {
    const { edit, moveC, text, type, undo } = setup();
    edit({ from: 2, insert: 'The ' });
    edit({ from: 2, to: 6 });
    moveC();
    type(MOVED.indexOf('three') + 2, '-');
    for (let step = 0; step < 3; step += 1) {
      undo();
      expect(text()).toBe(MOVED.replace('three', 'th-ree'));
    }
  });

  it('does not put text back twice when an editor took the edit back first', () => {
    const { editor, moveC, redo, text, undo } = setup();
    moveC();
    editor([{ from: 9, to: 20 }, { from: 28, insert: '\n# C\nthree\n' }]);
    expect(text()).toBe(NOTE);
    undo();
    redo();
    expect(text()).toBe(NOTE);
  });

  it('does not put a deleted text back twice either', () => {
    const { edit, editor, text, undo } = setup();
    edit({ from: 4, to: 7 });
    editor({ from: 4, insert: 'one' });
    undo();
    expect(text()).toBe(NOTE);
  });

  it('works for a note whose tab went to the editor and back', () => {
    const key = crypto.randomUUID();
    const open = (content: string) => openDocument(key, content, vi.fn());
    const stopKeeping = keepDocument(key);
    const alsoKept = keepDocument(key);
    const view = open(NOTE);
    view.undoFor('outline');
    view.document.edit({ from: 0, insert: '#' }, 'outline');
    view.takeContent(`#${NOTE}`);
    view.close();
    alsoKept();
    // The workspace took in a newer text while nothing showed the note.
    const back = open(`#${NOTE}More\n`);
    expect(back.document.text.toString()).toBe(`#${NOTE}More\n`);
    back.undoFor('outline').undo();
    expect(back.document.text.toString()).toBe(`${NOTE}More\n`);

    back.close();
    stopKeeping();
    expect(open('new').document).not.toBe(back.document);
  });
});
