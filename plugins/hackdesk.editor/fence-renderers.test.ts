import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FenceRenderer, FenceRenderers } from './fence-renderers';
import { getRichPreviewSourceRanges } from './rich-preview-ranges';
import { hackmdRichPreviewWidgets } from './rich-preview-widgets';

const views: EditorView[] = [];

function open(doc: string, render: FenceRenderer['render'], languages = ['chart']) {
  const renderers: FenceRenderers = new Map(languages.map((language) => [language, { title: 'Chart', render }]));
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [markdown({ base: markdownLanguage }), hackmdRichPreviewWidgets(renderers)],
    }),
  });
  views.push(view);
  return view;
}

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

describe('fences shown by a renderer', () => {
  it('gives the renderer the fence and an empty element in the page', async () => {
    const seen: { inPage: boolean; content: string }[] = [];
    const render = vi.fn(async (_fence: unknown, element: HTMLElement) => {
      seen.push({ inPage: element.isConnected, content: element.innerHTML });
      element.textContent = 'a chart';
    });
    const view = open('```Chart kind="pie" \n1\n2\n```\n\nend', render);
    expect(view.dom).toHaveTextContent('Rendering Chart...');

    await vi.waitFor(() => expect(view.dom).toHaveTextContent('a chart'));
    expect(view.dom).not.toHaveTextContent('Rendering');
    expect(render).toHaveBeenCalledExactlyOnceWith({ text: '1\n2', info: 'kind="pie"', display: true }, expect.any(HTMLElement));
    expect(seen).toEqual([{ inPage: true, content: '' }]);
  });

  it('shows a fence again when its text or options change, and not when other text below it does', async () => {
    const render = vi.fn(async () => undefined);
    const view = open('```chart a\n1\n```\n\nend', render);
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));

    view.dispatch({ changes: { from: view.state.doc.length, insert: '!' } });
    await Promise.resolve();
    expect(render).toHaveBeenCalledTimes(1);

    view.dispatch({ changes: { from: 11, to: 12, insert: '2' } });
    await vi.waitFor(() => expect(render).toHaveBeenLastCalledWith({ text: '2', info: 'a', display: true }, expect.any(HTMLElement)));

    view.dispatch({ changes: { from: 9, to: 10, insert: 'b' } });
    await vi.waitFor(() => expect(render).toHaveBeenLastCalledWith({ text: '2', info: 'b', display: true }, expect.any(HTMLElement)));
  });

  it('draws again only the fences whose renderer changed', async () => {
    const renderer = (text: string): FenceRenderer => ({
      title: 'Chart', render: vi.fn(async (_fence, element) => { element.textContent = text; }),
    });
    const [stays, before, after] = [renderer('stays'), renderer('before'), renderer('after')];
    const compartment = new Compartment();
    const doc = '$x$\n\n```chart\n1\n```\n\n```map\n1\n```\n\nend';
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc,
        selection: { anchor: doc.length },
        extensions: [
          markdown({ base: markdownLanguage }),
          compartment.of(hackmdRichPreviewWidgets(new Map([['chart', stays], ['math', before]]))),
        ],
      }),
    });
    views.push(view);
    const shown = () => Array.from(view.dom.querySelectorAll('.cm-hackmd-rich-block, .cm-hackmd-rich-math-inline'), (element) => element.textContent);
    await vi.waitFor(() => expect(shown()).toEqual(['before', 'stays']));

    view.dispatch({ effects: compartment.reconfigure(hackmdRichPreviewWidgets(new Map([['chart', stays], ['math', after], ['map', after]]))) });
    await vi.waitFor(() => expect(shown()).toEqual(['after', 'stays', 'after']));
    expect(stays.render).toHaveBeenCalledOnce();

    view.dispatch({ effects: compartment.reconfigure(hackmdRichPreviewWidgets(new Map([['chart', stays]]))) });
    expect(shown()).toEqual(['stays']);
    expect(view.dom).toHaveTextContent('```map');
    expect(stays.render).toHaveBeenCalledOnce();

    view.dispatch({ effects: compartment.reconfigure(hackmdRichPreviewWidgets(new Map([['chart', after]]))) });
    await vi.waitFor(() => expect(shown()).toEqual(['after']));
  });

  it('leaves what no renderer shows as source, for the arrow keys too', () => {
    const doc = '```js\n1\n```\n\n$$\nx\n$$\n\n$x$ and $$y$$\n\nend';
    const none = open(doc, async () => undefined);
    expect(none.dom.querySelector('.cm-hackmd-rich-block, .cm-hackmd-rich-math-inline')).toBeNull();
    expect(getRichPreviewSourceRanges(none.state)).toEqual([]);

    const math = open(doc, async () => undefined, ['math']);
    expect(math.dom.querySelectorAll('.cm-hackmd-rich-block')).toHaveLength(1);
    expect(math.dom.querySelectorAll('.cm-hackmd-rich-math-inline')).toHaveLength(2);
    expect(getRichPreviewSourceRanges(math.state)).toMatchObject([{ kind: 'math-block' }]);
  });

  it('shows math within a line as its source when it cannot be rendered', async () => {
    const view = open('see $x$ here\n\nend', async () => { throw new Error('no fonts'); }, ['math']);
    const math = view.dom.querySelector('.cm-hackmd-rich-math-inline');
    await vi.waitFor(() => expect(math).toHaveClass('cm-hackmd-rich-render-error'));
    expect(math?.textContent).toBe('x');
  });

  it('opens the source when clicked, unless the click was for something in it', async () => {
    const view = open('```chart\n1\n```\n\nend', async (_fence, element) => {
      const button = element.appendChild(document.createElement('button'));
      button.addEventListener('mousedown', (event) => event.stopPropagation());
    });
    const button = await vi.waitFor(() => {
      const found = view.dom.querySelector('button');
      expect(found).not.toBeNull();
      return found!;
    });
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(view.dom).not.toHaveTextContent('```chart');

    button.parentElement!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(view.state.selection.main.head).toBe(0);
    expect(view.dom).toHaveTextContent('```chart');
  });
});
