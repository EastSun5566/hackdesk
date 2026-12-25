import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  findOpenableLinkAt,
  findOpenableLinkAtCursor,
  hackmdLinkOpenAffordance,
  isLinkOpenClick,
  linkOpenTooltipText,
  type OpenLinkRef,
} from './preview-links';

/** What the app was last told, by any editor. */
const reported: Record<'pointer' | 'cursor', string | null> = { pointer: null, cursor: null };
const report = (place: 'pointer' | 'cursor', url: string | null) => { reported[place] = url; };

function stateOf(doc: string, extensions: Extension = []) {
  return EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), extensions] });
}

function linkAt(doc: string, text: string, offset = 1) {
  const state = stateOf(doc);
  const link = findOpenableLinkAt(state, doc.indexOf(text) + offset, 1);
  return link && { ...link, source: state.sliceDoc(link.from, link.to) };
}

describe('findOpenableLinkAt', () => {
  it('finds a Markdown link from its text or its URL', () => {
    const doc = 'See [Docs](https://example.com/docs "Title") here.';
    expect(linkAt(doc, 'Docs')).toEqual({
      from: 4, to: 44, url: 'https://example.com/docs', source: '[Docs](https://example.com/docs "Title")',
    });
    expect(linkAt(doc, 'example.com')?.url).toBe('https://example.com/docs');
  });

  it('finds autolinks and bare URLs', () => {
    expect(linkAt('Mail <https://example.com/a> now', 'https')).toMatchObject({ url: 'https://example.com/a', source: '<https://example.com/a>' });
    expect(linkAt('Mail <https://example.com/a> now', '<', 0)).toMatchObject({ url: 'https://example.com/a' });
    expect(linkAt('Visit https://google.com for search.', 'google')).toMatchObject({ url: 'https://google.com/', source: 'https://google.com' });
  });

  it('goes where the link points, not to a URL in its text', () => {
    expect(linkAt('[https://a.com](https://b.com)', 'a.com')?.url).toBe('https://b.com/');
    expect(linkAt('[*https://a.com*](https://b.com)', 'a.com')?.url).toBe('https://b.com/');
    expect(linkAt('[https://a.com](https://b.com "https://c.com")', 'b.com')?.url).toBe('https://b.com/');
  });

  it('treats a URL in brackets with no destination as a link of its own', () => {
    expect(linkAt('ref [https://example.com] here', 'example')).toMatchObject({ url: 'https://example.com/', source: 'https://example.com' });
    expect(linkAt('ref [text] here', 'text')).toBeNull();
  });

  it('goes where the definition of a reference link says', () => {
    const definitions = '\n\n[Docs  page]: <https://example.com/docs> "Title"\n[docs page]: https://second.example\n[plan]: ./plan.md';
    for (const link of ['[text][docs page]', '[Docs Page][]', '[docs page]', '[*text*][Docs page]', '[![alt](https://example.com/a.png)][docs page]']) {
      expect(linkAt(`see ${link} here${definitions}`, link, 3)).toMatchObject({ url: 'https://example.com/docs', source: link });
    }
    expect(linkAt(`see [text][plan] here${definitions}`, 'text')?.url).toBe('./plan.md');
    expect(linkAt(`see [text][docs page] here${definitions}`, 'docs page')?.url).toBe('https://example.com/docs');
    // Not the URL in its text, and its definition's own URL opens as well.
    expect(linkAt('see [HTTPS://A.com] here\n\n[https://a.com]: https://b.com', 'A.com')?.url).toBe('https://b.com/');
    expect(linkAt('[a]\n\n[a]: https://b.com', 'b.com')?.url).toBe('https://b.com/');
  });

  it('opens no reference without a definition, to an unsafe address, or to a footnote', () => {
    expect(linkAt('see [text][nope] here', 'text')).toBeNull();
    expect(linkAt('see [text][bad] here\n\n[bad]: javascript:alert(1)', 'text')).toBeNull();
    expect(linkAt('see [^1] here\n\n[^1]: https://a.com', '^1')).toBeNull();
    expect(linkAt('see ![text][img] here\n\n[img]: https://a.com/a.png', 'text')).toBeNull();
  });

  it('opens no URL in brackets that an empty destination makes a link', () => {
    expect(linkAt('see [https://a.com]() here', 'a.com')).toBeNull();
  });

  it('keeps relative note links and HackMD links for the app to route', () => {
    expect(linkAt('See [B](./B.md#goals).', 'B]')?.url).toBe('./B.md#goals');
    expect(linkAt('See [Gamma](https://hackmd.io/@fixture/gamma).', 'Gamma')?.url).toBe('https://hackmd.io/@fixture/gamma');
  });

  it('gives scheme-less GFM autolinks the scheme HackMD would', () => {
    expect(linkAt('see www.example.com now', 'example')?.url).toBe('https://www.example.com/');
    expect(linkAt('mail foo@example.com now', 'foo')?.url).toBe('mailto:foo@example.com');
    expect(linkAt('mail <foo@example.com> now', 'foo')?.url).toBe('mailto:foo@example.com');
  });

  it('opens a linked image\'s link, but not a plain image', () => {
    const doc = '[![build](https://example.com/badge.png)](https://ci.example.com)';
    expect(linkAt(doc, 'build')).toMatchObject({ from: 0, to: doc.length, url: 'https://ci.example.com/' });
    expect(linkAt(doc, 'badge')?.url).toBe('https://ci.example.com/');
  });

  it('ignores images, unsafe schemes, other relative paths and plain text', () => {
    expect(linkAt('![Alt](https://example.com/a.png)', 'Alt')).toBeNull();
    expect(linkAt('![Alt](https://example.com/a.png)', 'example')).toBeNull();
    expect(linkAt('[Bad](javascript:alert(1))', 'Bad')).toBeNull();
    expect(linkAt('[File](./file.pdf)', 'File')).toBeNull();
    expect(linkAt('Just words here', 'words')).toBeNull();
  });
});

describe('findOpenableLinkAtCursor', () => {
  const at = (doc: string, head: number, anchor = head) =>
    findOpenableLinkAtCursor(stateOf(doc).update({ selection: { anchor, head } }).state)?.url ?? null;

  it('finds the link the cursor is in or right beside, but not under a selection', () => {
    const doc = 'See [Docs](https://example.com/docs) and https://b.com now';
    expect(at(doc, doc.indexOf('Docs') + 2)).toBe('https://example.com/docs');
    expect(at(doc, doc.indexOf('[Docs'))).toBe('https://example.com/docs');
    expect(at(doc, doc.indexOf(' and'))).toBe('https://example.com/docs');
    expect(at(doc, doc.indexOf('b.com') + 1)).toBe('https://b.com/');
    expect(at(doc, 1)).toBeNull();
    expect(at(doc, doc.indexOf('Docs') + 2, doc.indexOf('Docs'))).toBeNull();
  });
});

describe('isLinkOpenClick', () => {
  const click = { button: 0, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };

  it('is a primary click with only Cmd held on macOS', () => {
    expect(isLinkOpenClick({ ...click, metaKey: true }, 'darwin')).toBe(true);
    expect(isLinkOpenClick(click, 'darwin')).toBe(false);
    // Ctrl-click is a right-click on macOS.
    expect(isLinkOpenClick({ ...click, ctrlKey: true }, 'darwin')).toBe(false);
    expect(isLinkOpenClick({ ...click, metaKey: true, ctrlKey: true }, 'darwin')).toBe(false);
    expect(isLinkOpenClick({ ...click, metaKey: true, altKey: true }, 'darwin')).toBe(false);
    expect(isLinkOpenClick({ ...click, metaKey: true, shiftKey: true }, 'darwin')).toBe(false);
    expect(isLinkOpenClick({ ...click, metaKey: true, button: 2 }, 'darwin')).toBe(false);
  });

  it('is a primary click with only Ctrl held on Windows and Linux', () => {
    for (const platform of ['win32', 'linux']) {
      expect(isLinkOpenClick({ ...click, ctrlKey: true }, platform)).toBe(true);
      expect(isLinkOpenClick({ ...click, metaKey: true }, platform)).toBe(false);
      expect(isLinkOpenClick({ ...click, altKey: true }, platform)).toBe(false);
      expect(isLinkOpenClick({ ...click, ctrlKey: true, altKey: true }, platform)).toBe(false);
      expect(isLinkOpenClick({ ...click, ctrlKey: true, button: 1 }, platform)).toBe(false);
    }
  });
});

describe('linkOpenTooltipText', () => {
  it('names Cmd on macOS and Ctrl elsewhere', () => {
    expect(linkOpenTooltipText('darwin')).toBe('Cmd+Click to open link');
    expect(linkOpenTooltipText('MacIntel')).toBe('Cmd+Click to open link');
    expect(linkOpenTooltipText('win32')).toBe('Ctrl+Click to open link');
    expect(linkOpenTooltipText('linux')).toBe('Ctrl+Click to open link');
  });
});

describe('link under the cursor', () => {
  let view: EditorView | null = null;

  afterEach(() => {
    view?.destroy();
    view?.dom.remove();
    view = null;
    reported.cursor = null;
  });

  it('reports it while the editor has focus, and stops when it loses it', () => {
    const doc = 'See [Docs](https://example.com/docs) here.';
    view = new EditorView({ parent: document.body, state: stateOf(doc, hackmdLinkOpenAffordance({ current: vi.fn() }, report, 'darwin')) });
    view.dispatch({ selection: { anchor: doc.indexOf('Docs') + 1 } });
    // Without focus, the cursor is not where the keys go.
    expect(reported.cursor).toBeNull();

    view.focus();
    view.dispatch({ selection: { anchor: doc.indexOf('Docs') + 1 } });
    expect(reported.cursor).toBe('https://example.com/docs');

    view.dispatch({ selection: { anchor: doc.indexOf('here') } });
    expect(reported.cursor).toBeNull();

    view.dispatch({ selection: { anchor: doc.indexOf('Docs') + 1 } });
    expect(reported.cursor).toBe('https://example.com/docs');
    view.destroy();
    expect(reported.cursor).toBeNull();
  });

  it('keeps the link of the editor that took focus, even one to the same place', async () => {
    const doc = 'See [Docs](https://example.com/docs) here.';
    const extension = hackmdLinkOpenAffordance({ current: vi.fn() }, report, 'darwin');
    view = new EditorView({ parent: document.body, state: stateOf(doc, extension) });
    const other = new EditorView({ parent: document.body, state: stateOf(doc, extension) });
    try {
      view.focus();
      view.dispatch({ selection: { anchor: doc.indexOf('Docs') + 1 } });
      other.focus();
      other.dispatch({ selection: { anchor: doc.indexOf('Docs') + 1 } });
      // The first editor hears of its blur late.
      await new Promise((resolve) => setTimeout(resolve, 50));
      view.dispatch({ selection: { anchor: doc.indexOf('here') } });
      expect(reported.cursor).toBe('https://example.com/docs');
    } finally {
      other.destroy();
      other.dom.remove();
    }
  });

  it('leaves another editor\'s link alone', () => {
    view = new EditorView({ parent: document.body, state: stateOf('Just words', hackmdLinkOpenAffordance({ current: vi.fn() }, report, 'darwin')) });
    reported.cursor = 'https://other.example/';
    view.destroy();
    expect(reported.cursor).toBe('https://other.example/');
  });
});

describe('hackmdLinkOpenAffordance', () => {
  let view: EditorView | null = null;

  afterEach(() => {
    view?.destroy();
    view = null;
    vi.restoreAllMocks();
    reported.pointer = null;
  });

  /** jsdom has no layout, so the pointer "lands" on `target` in the source and its character is under it. */
  function mount(doc: string, target: string, { drawn = true }: { drawn?: boolean } = {}) {
    const onOpenLink = vi.fn();
    const ref: OpenLinkRef = { current: onOpenLink };
    view = new EditorView({ parent: document.body, state: stateOf(doc, hackmdLinkOpenAffordance(ref, report, 'darwin')) });
    const pos = doc.indexOf(target) + 1;
    vi.spyOn(view, 'posAndSideAtCoords').mockReturnValue({ pos, assoc: 1 });
    vi.spyOn(view, 'coordsForChar').mockReturnValue(drawn ? { left: 0, right: 20, top: 0, bottom: 20 } : null);
    return { onOpenLink, view };
  }

  /** A press and release; `moveTo` releases somewhere else, as a drag does. */
  function press(target: EventTarget, init: MouseEventInit, moveTo?: { clientX: number; clientY: number }) {
    const down = { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10, ...init };
    target.dispatchEvent(new MouseEvent('mousedown', down));
    target.dispatchEvent(new MouseEvent('mouseup', { ...down, ...moveTo }));
  }

  it('opens the link under a Cmd-click instead of placing the cursor', () => {
    const { onOpenLink, view } = mount('See [Docs](https://example.com/docs).', 'Docs');
    const before = view.state.selection.main.head;
    press(view.contentDOM, { metaKey: true });
    expect(onOpenLink).toHaveBeenCalledOnce();
    expect(onOpenLink).toHaveBeenCalledWith('https://example.com/docs');
    expect(view.state.selection.main.head).toBe(before);
  });

  it('opens a link once for a Cmd double-click', () => {
    const { onOpenLink, view } = mount('See [Docs](https://example.com/docs).', 'Docs');
    press(view.contentDOM, { metaKey: true, detail: 1 });
    press(view.contentDOM, { metaKey: true, detail: 2 });
    expect(onOpenLink).toHaveBeenCalledOnce();
  });

  it('waits for the primary button, and forgets the press when the window loses it', () => {
    const { onOpenLink, view } = mount('See [Docs](https://example.com/docs).', 'Docs');
    const at = { bubbles: true, clientX: 10, clientY: 10 };
    view.contentDOM.dispatchEvent(new MouseEvent('mousedown', { ...at, cancelable: true, button: 0, metaKey: true }));
    view.contentDOM.dispatchEvent(new MouseEvent('mouseup', { ...at, button: 2 }));
    expect(onOpenLink).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('blur'));
    view.contentDOM.dispatchEvent(new MouseEvent('mouseup', { ...at, button: 0 }));
    expect(onOpenLink).not.toHaveBeenCalled();
  });

  it('opens nothing for a Cmd-drag that starts on a link', () => {
    const { onOpenLink, view } = mount('See [Docs](https://example.com/docs).', 'Docs');
    press(view.contentDOM, { metaKey: true }, { clientX: 60, clientY: 40 });
    expect(onOpenLink).not.toHaveBeenCalled();
  });

  it('opens bare URLs and autolinks the same way', () => {
    const bare = mount('Visit https://google.com now.', 'google');
    press(bare.view.contentDOM, { metaKey: true });
    expect(bare.onOpenLink).toHaveBeenCalledWith('https://google.com/');
    bare.view.destroy();

    const auto = mount('Mail <https://example.com/a> now.', 'example');
    press(auto.view.contentDOM, { metaKey: true });
    expect(auto.onOpenLink).toHaveBeenCalledWith('https://example.com/a');
  });

  it('keeps a plain or other-modifier click as a click', () => {
    const { onOpenLink, view } = mount('See [Docs](https://example.com/docs).', 'Docs');
    press(view.contentDOM, {});
    press(view.contentDOM, { metaKey: true, ctrlKey: true });
    press(view.contentDOM, { metaKey: true, shiftKey: true });
    press(view.contentDOM, { metaKey: true, altKey: true });
    press(view.contentDOM, { ctrlKey: true });
    expect(onOpenLink).not.toHaveBeenCalled();
  });

  it('opens nothing when the pointer is not on the link\'s drawn text', () => {
    const { onOpenLink, view } = mount('See [Docs](https://example.com/docs).', 'Docs', { drawn: false });
    press(view.contentDOM, { metaKey: true });
    expect(onOpenLink).not.toHaveBeenCalled();
  });

  it('draws one open button per link, including a bracketed URL with no destination', () => {
    const { view } = mount('ref [https://a.com] and [https://b.com](https://c.com) and <https://d.com>', 'ref');
    expect(view.contentDOM.querySelectorAll('.cm-hackmd-link-open')).toHaveLength(3);
  });

  it('leaves the status bar when something covers the editor under a still pointer', async () => {
    const { view } = mount('See [Docs](https://example.com/docs).', 'Docs');
    view.contentDOM.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 10, clientY: 10 }));
    await vi.waitFor(() => expect(reported.pointer).toBe('https://example.com/docs'));

    const dialog = document.body.appendChild(document.createElement('div'));
    document.elementFromPoint = () => dialog;
    try {
      view.dispatch({ changes: { from: 0, insert: ' ' } });
      await vi.waitFor(() => expect(reported.pointer).toBeNull());
    } finally {
      Reflect.deleteProperty(document, 'elementFromPoint');
      dialog.remove();
    }
  });

  it('draws the open button for reference links, but not for plain brackets or footnotes', () => {
    const { view } = mount('see [a][ref], [ref] and [nope] [^1]\n\n[ref]: ./b.md\n[^1]: note', 'see');
    expect(view.contentDOM.querySelectorAll('.cm-hackmd-link-open')).toHaveLength(3); // The third is the definition's own address.
    // Taking the definition away takes the buttons with it.
    const from = view.state.doc.toString().indexOf('[ref]: ');
    view.dispatch({ changes: { from, to: from + '[ref]: ./b.md'.length } });
    expect(view.contentDOM.querySelectorAll('.cm-hackmd-link-open')).toHaveLength(0);
  });

  it('draws the open button for scheme-less autolinks too', () => {
    const { view } = mount('see www.example.com and <foo@example.com> now', 'www');
    expect(view.contentDOM.querySelectorAll('.cm-hackmd-link-open')).toHaveLength(2);
  });

  it('never opens an unsafe link', () => {
    const { onOpenLink, view } = mount('[Bad](javascript:alert(1))', 'Bad');
    press(view.contentDOM, { metaKey: true });
    expect(onOpenLink).not.toHaveBeenCalled();
  });

  it('clears a link another editor left behind once the pointer moves here over no link', async () => {
    reported.pointer = 'https://stale.example';
    const { view } = mount('Just words here', 'words');
    view.contentDOM.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 10, clientY: 10 }));
    await vi.waitFor(() => expect(reported.pointer).toBeNull());
  });

  it('leaves another editor\'s link alone when the pointer leaves this one', () => {
    const { view } = mount('Just words here', 'words');
    reported.pointer = 'https://other.example';
    view.dom.dispatchEvent(new MouseEvent('mouseleave', { clientX: 400, clientY: 400 }));
    expect(reported.pointer).toBe('https://other.example');
  });

  it('publishes the hovered link for the status bar and clears it on leave', async () => {
    const { view } = mount('See [Docs](https://example.com/docs).', 'Docs');
    view.contentDOM.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 10, clientY: 10 }));
    await vi.waitFor(() => expect(reported.pointer).toBe('https://example.com/docs'));

    // Onto the link's own tooltip, the link stays.
    const tooltip = document.createElement('div');
    tooltip.className = 'cm-tooltip cm-hackmd-link-tooltip';
    view.dom.append(tooltip);
    tooltip.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 10, clientY: 0 }));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(reported.pointer).toBe('https://example.com/docs');

    view.dom.dispatchEvent(new MouseEvent('mouseleave', { clientX: 400, clientY: 400 }));
    expect(reported.pointer).toBeNull();
  });

  it('closing an editor keeps the link another editor has since shown', async () => {
    const move = () => new MouseEvent('mousemove', { bubbles: true, clientX: 10, clientY: 10 });
    const { view: first } = mount('See [Docs](https://example.com/docs).', 'Docs');
    first.contentDOM.dispatchEvent(move());
    await vi.waitFor(() => expect(reported.pointer).toBe('https://example.com/docs'));
    const { view: second } = mount('Visit https://google.com now.', 'google');
    second.contentDOM.dispatchEvent(move());
    await vi.waitFor(() => expect(reported.pointer).toBe('https://google.com/'));
    first.destroy();
    expect(reported.pointer).toBe('https://google.com/');
  });

  it('clears the hovered link when the editor goes away', async () => {
    const { view } = mount('Visit https://google.com now.', 'google');
    view.contentDOM.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 10, clientY: 10 }));
    await vi.waitFor(() => expect(reported.pointer).toBe('https://google.com/'));
    view.destroy();
    expect(reported.pointer).toBeNull();
  });
});
