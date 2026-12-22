import { describe, expect, it, vi } from 'vitest';

import { openDocument } from './open-documents';

function open(content: string, key = crypto.randomUUID()) {
  const onChange = vi.fn();
  return { ...openDocument(key, content, onChange), key, onChange, told: () => onChange.mock.calls.map(([text]) => text as string) };
}

describe('open documents', () => {
  it('gives every editor of a note the same document, and tells the owner of an edit once', () => {
    const first = open('text');
    const second = open('ignored, the note is already open', first.key);
    expect(second.document).toBe(first.document);
    first.document.edit({ from: 0, insert: '# ' }, 'editor');
    expect([...first.told(), ...second.told()]).toEqual(['# text']);
  });

  it('still tells the owner after the editor that opened the note closes', () => {
    const first = open('text');
    const second = open('text', first.key);
    first.close();
    second.document.edit({ from: 0, insert: '# ' }, 'editor');
    expect(first.told()).toEqual([]);
    expect(second.told()).toEqual(['# text']);
  });

  it('counts two editors that pass the same callback as two', () => {
    const onChange = vi.fn();
    const key = crypto.randomUUID();
    const first = openDocument(key, 'text', onChange);
    const second = openDocument(key, 'text', onChange);
    first.close();
    second.document.edit({ from: 0, insert: '# ' }, 'editor');
    expect(onChange.mock.calls).toEqual([['# text']]);
  });

  it('opens a new document after the last editor closed', () => {
    const first = open('old');
    first.close();
    expect(open('new', first.key).document.text.toString()).toBe('new');
  });

  it('takes in a text the owner changed, without telling it back', () => {
    const { document, takeContent, told } = open('a ![up](1) b');
    const versions: number[] = [];
    document.onDidChange(({ version }) => versions.push(version));
    takeContent('a ![done](2) b');
    takeContent('a ![done](2) b');
    expect(document.text.toString()).toBe('a ![done](2) b');
    expect(versions).toEqual([1]);
    expect(told()).toEqual([]);
  });

  it('ignores a text it told the owner about, however late it comes back', () => {
    const { document, takeContent } = open('');
    document.edit({ from: 0, insert: 'a' }, 'editor');
    document.edit({ from: 1, insert: 'b' }, 'editor');
    takeContent('a');
    expect(document.text.toString()).toBe('ab');
    takeContent('ab');
    expect(document.text.toString()).toBe('ab');
    // Only once: the owner going back to it later, as a restored version does, is a change.
    takeContent('a');
    expect(document.text.toString()).toBe('a');
  });

  it('tells the owner when an edit is taken back before it answered', () => {
    const { document, told } = open('a');
    document.edit({ from: 1, insert: 'b' }, 'editor');
    document.edit({ from: 1, to: 2 }, 'editor');
    expect(told()).toEqual(['ab', 'a']);
  });

  it('reads Windows line endings as the same text', () => {
    const { document, takeContent, told } = open('One\r\nTwo');
    takeContent('One\nTwo');
    expect(document.version).toBe(0);
    expect(told()).toEqual([]);
  });
});
