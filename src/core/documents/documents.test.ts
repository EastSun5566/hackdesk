import { ChangeSet, type ChangeSpec } from '@codemirror/state';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type DocumentChange, type ReplicaEdit } from './document';
import { createReplica } from './replica';

type TestDocument = ReturnType<typeof createDocument>;

/** A view with its own text. Messages wait in both directions until they are delivered. */
function openView(document: TestDocument, id: string) {
  let text = document.text;
  const toDocument: ReplicaEdit[] = [];
  const toView: DocumentChange[] = [];
  const applied: { text: string; origin: string }[] = [];
  const replica = createReplica({
    id,
    version: document.version,
    origin: 'editor',
    send: (edit) => toDocument.push(edit),
    apply: (changes, origin) => {
      text = changes.apply(text);
      applied.push({ text: text.toString(), origin });
    },
  });
  document.onDidChange((change) => toView.push(change));

  return {
    replica,
    applied,
    get text() {
      return text.toString();
    },
    type(spec: ChangeSpec) {
      const changes = ChangeSet.of(spec, text.length);
      text = changes.apply(text);
      replica.edit(changes);
    },
    /** Delivers the oldest waiting message in one direction. Returns whether there was one. */
    upload() {
      const edit = toDocument.shift();
      if (edit) document.receive(edit);
      return Boolean(edit);
    },
    download() {
      const change = toView.shift();
      if (change) replica.receive(change);
      return Boolean(change);
    },
  };
}

function settle(views: ReturnType<typeof openView>[]) {
  let moved = true;
  while (moved) {
    moved = false;
    for (const view of views) {
      while (view.upload()) moved = true;
      while (view.download()) moved = true;
    }
  }
}

/** A small seeded generator, so a failing run can be repeated. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) % below;
  };
}

function randomEdit(pick: (below: number) => number, length: number): ChangeSpec {
  const from = pick(length + 1);
  const to = pick(3) === 0 ? from + pick(Math.min(6, length - from) + 1) : from;
  const insert = ['', 'a', 'BC', '\n', '中文', 'x\ny'][pick(6)];
  return { from, to, insert };
}

describe('documents', () => {
  afterEach(() => vi.restoreAllMocks());

  it('gives every edit the next version and tells listeners who made it', () => {
    const document = createDocument('Plan');
    const heard: Pick<DocumentChange, 'version' | 'origin' | 'replicaId'>[] = [];
    const stop = document.onDidChange(({ version, origin, replicaId }) => heard.push({ version, origin, replicaId }));

    document.edit({ from: 0, insert: '# ' }, 'agent');
    document.edit({ from: 0, insert: '' }, 'agent');
    document.edit({ from: 6, insert: '\n' }, 'plugin');
    stop();
    document.edit({ from: 7, insert: 'End' }, 'agent');

    expect(document.text.toString()).toBe('# Plan\nEnd');
    expect(document.version).toBe(3);
    expect(heard).toEqual([
      { version: 1, origin: 'agent', replicaId: null },
      { version: 2, origin: 'plugin', replicaId: null },
    ]);
  });

  it('refuses an edit outside the text, or from a version it never had, and stays as it was', () => {
    const document = createDocument('Plan');
    expect(() => document.edit({ from: 9, insert: 'x' }, 'agent')).toThrow(RangeError);
    expect(() => document.receive({ replicaId: 'a', version: 1, changes: ChangeSet.empty(4), origin: 'editor' }))
      .toThrow('The document is at version 0, not 1.');
    expect(document.text.toString()).toBe('Plan');
    expect(document.version).toBe(0);
  });

  it('moves an edit made on an older text over what changed since', () => {
    const document = createDocument('one two three');
    document.edit({ from: 0, insert: '# ' }, 'editor');
    document.edit({ from: 6, to: 9 }, 'editor');
    expect(document.text.toString()).toBe('# one  three');
    // 'three' and the end, as they were at version 0; 'two' is gone, so replacing it only inserts.
    document.edit([{ from: 8, to: 13, insert: '3' }, { from: 13, insert: '!' }, { from: 4, to: 7, insert: '2' }], 'plugin', 0);
    expect(document.text.toString()).toBe('# one 2 3!');
    expect(() => document.edit({ from: 13, insert: 'x' }, 'plugin')).toThrow(RangeError);
    expect(() => document.edit({ from: 0, insert: 'x' }, 'plugin', 9)).toThrow(RangeError);
  });

  it('is dirty while its text differs from what was saved, and clean again after undoing', () => {
    const document = createDocument('Plan');
    expect(document.dirty).toBe(false);
    document.edit({ from: 4, insert: '!' }, 'editor');
    expect(document.dirty).toBe(true);
    document.edit({ from: 4, to: 5 }, 'editor');
    expect(document.dirty).toBe(false);
  });

  it('keeps what was typed during a save unsaved', () => {
    const document = createDocument('Plan');
    document.edit({ from: 4, insert: ' A' }, 'editor');
    const written = document.text;
    document.edit({ from: 6, insert: ' B' }, 'editor');

    document.markSaved(written);

    expect(document.savedText.toString()).toBe('Plan A');
    expect(document.dirty).toBe(true);
    document.edit({ from: 6, to: 8 }, 'editor');
    expect(document.dirty).toBe(false);
  });

  it('is not dirty just because the note uses Windows line endings', () => {
    const document = createDocument('One\r\nTwo\rThree');
    expect(document.text.toString()).toBe('One\nTwo\nThree');
    expect(document.dirty).toBe(false);
  });

  it('delivers changes in order when a listener edits the document or fails', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const document = createDocument('');
    document.onDidChange((change) => {
      if (change.version === 1) document.edit({ from: 1, insert: 'b' }, 'plugin');
      throw new Error('boom');
    });
    const heard: number[] = [];
    document.onDidChange((change) => heard.push(change.version));

    document.edit({ from: 0, insert: 'a' }, 'editor');

    expect(document.text.toString()).toBe('ab');
    expect(heard).toEqual([1, 2]);
    expect(logged).toHaveBeenCalledTimes(2);
  });
});

describe('replicas', () => {
  it('shows an edit in its own view at once and in the others once the document has it', () => {
    const document = createDocument('Plan');
    const left = openView(document, 'left');
    const right = openView(document, 'right');

    left.type({ from: 4, insert: '!' });
    expect(left.text).toBe('Plan!');
    expect(left.replica.pending?.toJSON()).toBeTruthy();
    expect(right.text).toBe('Plan');

    settle([left, right]);
    expect(right.text).toBe('Plan!');
    expect(right.applied).toEqual([{ text: 'Plan!', origin: 'editor' }]);
    expect(left.applied).toEqual([]);
    expect(left.replica.pending).toBeNull();
  });

  it('keeps an agent\'s edit and typing that cross on the way', () => {
    const document = createDocument('One\nTwo');
    const view = openView(document, 'view');

    view.type({ from: 7, insert: ' more' });
    document.edit({ from: 0, insert: '# ' }, 'agent');
    view.type({ from: 12, insert: '!' });
    settle([view]);

    expect(document.text.toString()).toBe('# One\nTwo more!');
    expect(view.text).toBe('# One\nTwo more!');
    expect(view.applied.map((change) => change.origin)).toEqual(['agent']);
  });

  it('puts two inserts at the same place in the same order everywhere', () => {
    const document = createDocument('');
    const left = openView(document, 'left');
    const right = openView(document, 'right');
    left.type({ from: 0, insert: 'left' });
    right.type({ from: 0, insert: 'right' });

    settle([left, right]);

    expect(left.text).toBe(document.text.toString());
    expect(right.text).toBe(document.text.toString());
    expect(document.text.toString()).toHaveLength('leftright'.length);
  });

  it('works with a document that answers during the call', () => {
    const document = createDocument('');
    let text = document.text;
    const replica = createReplica({
      id: 'view',
      version: 0,
      origin: 'editor',
      send: document.receive,
      apply: (changes) => {
        text = changes.apply(text);
      },
    });
    document.onDidChange(replica.receive);
    for (const insert of ['a', 'b', 'c']) {
      const changes = ChangeSet.of({ from: text.length, insert }, text.length);
      text = changes.apply(text);
      replica.edit(changes);
    }
    document.edit({ from: 0, insert: '>' }, 'agent');

    expect(document.text.toString()).toBe('>abc');
    expect(text.toString()).toBe('>abc');
    expect(replica.pending).toBeNull();
  });

  it('refuses a change that arrives out of order', () => {
    const document = createDocument('');
    const view = openView(document, 'view');
    const changes = ChangeSet.of({ from: 0, insert: 'a' }, 0);
    expect(() => view.replica.receive({ version: 2, changes, origin: 'agent', replicaId: null }))
      .toThrow('Replica view is at version 0 and got version 2.');
  });

  it('refuses every change after one the view could not apply', () => {
    const document = createDocument('One');
    const apply = vi.fn(() => { throw new Error('The view is gone.'); });
    const replica = createReplica({ id: 'a', version: 0, origin: 'editor', send: vi.fn(), apply });
    const changes: DocumentChange[] = [];
    document.onDidChange((change) => changes.push(change));
    document.edit({ from: 3, insert: ' two' }, 'agent');
    document.edit({ from: 0, insert: '# ' }, 'agent');

    expect(() => replica.receive(changes[0])).toThrow('The view is gone.');
    expect(() => replica.receive(changes[1])).toThrow('Replica a is at version 0 and got version 2.');
    expect(apply).toHaveBeenCalledOnce();
  });

  it('ends with the same text everywhere, whatever the order of edits and messages', () => {
    for (let seed = 1; seed <= 500; seed += 1) {
      const pick = random(seed);
      const document = createDocument('# Plan\n\nShip it.');
      const views = ['a', 'b', 'c'].map((id) => openView(document, id));
      for (let step = 0; step < 60; step += 1) {
        const view = views[pick(views.length)];
        const action = pick(8);
        if (action < 3) view.type(randomEdit(pick, view.text.length));
        else if (action < 5) view.upload();
        else if (action < 7) view.download();
        else document.edit(randomEdit(pick, document.text.length), 'agent');
      }
      settle(views);

      for (const view of views) {
        expect(view.text, `seed ${seed}`).toBe(document.text.toString());
        expect(view.replica.pending, `seed ${seed}`).toBeNull();
      }
    }
  });
});
