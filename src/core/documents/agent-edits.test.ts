import type { ChangeSpec } from '@codemirror/state';
import { describe, expect, it } from 'vitest';

import { AGENT, createAgentEdits } from './agent-edits';
import { createDocument } from './document';

const NOTE = 'one two three four five';

function setup(text = NOTE) {
  const document = createDocument(text);
  let agent = createAgentEdits();
  let before = document.text;
  document.onDidChange(({ changes, origin }) => {
    agent.follow(before, changes, origin);
    before = document.text;
  });
  const replace = (origin: string) => (old: string, insert: string) => {
    const from = document.text.toString().indexOf(old);
    document.edit({ from, to: from + old.length, insert }, origin);
  };
  return {
    text: () => document.text.toString(),
    edit: (spec: ChangeSpec, origin = AGENT) => document.edit(spec, origin),
    agent: replace(AGENT),
    user: replace('editor'),
    count: () => agent.edits.length,
    isPartlyChanged: () => agent.isPartlyChanged,
    restart: () => { agent = createAgentEdits(structuredClone([...agent.edits])); },
    undone: () => {
      document.edit(agent.undo(), 'editor');
      return document.text.toString();
    },
  };
}

describe('what agents changed in a note', () => {
  it('is all undone at once, and what the user typed since stays', () => {
    const note = setup();
    note.agent('two', 'TWO');
    note.agent('four ', '');
    note.user('one', 'one, typed');
    note.user('five', 'five!');
    note.agent('five!', 'FIVE!');
    expect(note.text()).toBe('one, typed TWO three FIVE!');
    expect(note.undone()).toBe('one, typed two three four five!');
    expect(note.count()).toBe(0);
    expect(note.isPartlyChanged()).toBe(false);
  });

  it('is one edit where one was made over another', () => {
    const note = setup();
    note.agent('two', 'TWO');
    note.agent('three', 'THREE');
    note.agent('TWO THREE four', 'x');
    expect(note.count()).toBe(1);
    note.agent('one x', 'y');
    expect(note.undone()).toBe(NOTE);
  });

  it('can be several places in one change', () => {
    const note = setup();
    note.agent('three', 'THREE');
    note.edit([{ from: 0, to: 3, insert: 'ONE' }, { from: 8, to: 10, insert: 'xx' }, { from: 12, insert: '-' }, { from: 19, to: 23 }]);
    expect(note.text()).toBe('ONE two xxRE-E four ');
    expect(note.undone()).toBe(NOTE);
  });

  it('leaves words of the agent that the user changed, and says so', () => {
    const note = setup();
    note.agent('two', 'TWO');
    note.agent('four', 'FOUR');
    note.user('TWO', 'TwO');
    expect(note.isPartlyChanged()).toBe(true);
    expect(note.undone()).toBe('one TwO three four five');
  });

  it('is nothing once the user took it back', () => {
    const note = setup();
    note.agent('two ', '');
    note.agent('four', 'FOUR');
    note.agent('five', 'five six');
    note.edit({ from: 4, insert: 'two ' }, 'editor');
    note.user('FOUR', 'four');
    note.user(' six', '');
    expect(note.text()).toBe(NOTE);
    expect(note.count()).toBe(0);
    expect(note.isPartlyChanged()).toBe(false);
  });

  it('keeps the user’s text right beside it', () => {
    const note = setup();
    note.agent('two', 'TWO');
    note.agent('four ', '');
    note.edit({ from: 4, insert: '<' }, 'editor');
    note.edit({ from: 8, insert: '>' }, 'editor');
    note.user('five', '|five');
    expect(note.text()).toBe('one <TWO> three |five');
    expect(note.undone()).toMatch(/^one <two> three (four \||\|four )five$/);
  });

  it('gives back text around it that the user deleted only as far as the user left it', () => {
    const note = setup();
    note.agent('three ', '');
    note.user('two four', '');
    expect(note.isPartlyChanged()).toBe(true);
    expect(note.undone()).toBe('one  five');
  });

  it('goes on after a restart', () => {
    const note = setup();
    note.agent('two', 'TWO');
    note.restart();
    note.user('one', '1');
    expect(note.undone()).toBe('1 two three four five');
  });
});
