import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import {
  StateField,
  type Extension,
  type Range,
  type EditorState,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from '@codemirror/view';

import type { Fence } from '@hackdesk/plugin';

import { activeLinesChanged, getActiveLines, getFrontmatterRange, revealInitialSelection } from './hfm-decoration-ranges';
import { ensureFontAwesomeCss, resolveEmojiShortcode } from './emoji-and-icons';
import { fenceRenderers, MATH_LANGUAGE, parseFenceOpening, type FenceRenderer, type FenceRenderers } from './fence-renderers';
import { findInlineMath } from './inline-math';
import { treeGrowthEffect } from './tree-progress';

const emojiPattern = /:([A-Za-z0-9_+-]+):/g;
const fontAwesomeTagPattern = /<i\s+class=(["'])([^"']+)\1\s*><\/i>/gi;
// Font Awesome 4.7 classes, as HackMD notes write them: `fa` plus `fa-*` names and modifiers.
const safeFontAwesomeClassPattern = /^(?:fa|fa-[a-z0-9-]+)$/;

class EmojiWidget extends WidgetType {
  constructor(
    private readonly shortcode: string,
    private readonly emoji: string,
  ) {
    super();
  }

  eq(other: EmojiWidget): boolean {
    return other.shortcode === this.shortcode && other.emoji === this.emoji;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-hackmd-rich-emoji';
    span.setAttribute('aria-label', this.shortcode);
    span.setAttribute('contenteditable', 'false');
    span.textContent = this.emoji;
    return span;
  }
}

class FontAwesomeIconWidget extends WidgetType {
  constructor(private readonly className: string) {
    super();
  }

  eq(other: FontAwesomeIconWidget): boolean {
    return other.className === this.className;
  }

  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-hackmd-rich-icon cm-hackmd-rich-icon-pending';
    span.setAttribute('contenteditable', 'false');
    span.setAttribute('aria-hidden', 'true');
    span.textContent = 'icon';

    ensureFontAwesomeCss()
      .then(() => {
        if (!span.isConnected) {
          return;
        }

        const icon = document.createElement('i');
        icon.className = this.className;
        span.classList.remove('cm-hackmd-rich-icon-pending');
        span.textContent = '';
        span.appendChild(icon);
        view.requestMeasure();
      })
      .catch(() => {
        if (!span.isConnected) {
          return;
        }

        span.classList.remove('cm-hackmd-rich-icon-pending');
        span.classList.add('cm-hackmd-rich-render-error');
        span.textContent = this.className;
        view.requestMeasure();
      });

    return span;
  }
}

/** CodeMirror puts a widget in the page right after it asks for its DOM; a renderer may measure, so it waits for that. */
async function renderFence(renderer: FenceRenderer, fence: Fence, element: HTMLElement) {
  await Promise.resolve();
  await renderer.render(fence, element);
}

/** A fence as what a plugin shows for its language. */
class FenceWidget extends WidgetType {
  constructor(
    private readonly renderer: FenceRenderer,
    private readonly language: string,
    private readonly fence: Fence,
    private readonly sourceFrom: number,
  ) {
    super();
  }

  eq(other: FenceWidget): boolean {
    return other.renderer === this.renderer
      && other.language === this.language
      && other.fence.text === this.fence.text
      && other.fence.info === this.fence.info
      && other.sourceFrom === this.sourceFrom;
  }

  get estimatedHeight(): number {
    return 220;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-hackmd-rich-block';
    wrap.dataset.fence = this.language;
    wrap.setAttribute('contenteditable', 'false');

    const pending = document.createElement('div');
    pending.className = 'cm-hackmd-rich-render-pending';
    pending.textContent = `Rendering ${this.renderer.title}...`;
    const body = document.createElement('div');
    body.className = 'cm-hackmd-rich-render-body';
    wrap.append(pending, body);

    void renderFence(this.renderer, this.fence, body)
      .catch((error: unknown) => {
        body.textContent = error instanceof Error ? error.message : `Unable to render ${this.renderer.title}.`;
        wrap.classList.add('cm-hackmd-rich-render-error');
      })
      .finally(() => {
        pending.remove();
        if (wrap.isConnected) view.requestMeasure();
      });

    wrap.addEventListener('mousedown', (event) => focusSourceLine(event, view, this.sourceFrom));
    return wrap;
  }

  ignoreEvent(event: Event): boolean {
    return event.type === 'mousedown' || event.type === 'click';
  }
}

/** Math within a line of text. */
class InlineMathWidget extends WidgetType {
  constructor(
    private readonly renderer: FenceRenderer,
    private readonly source: string,
    private readonly sourceFrom: number,
    /** `$$…$$` within a line: display math, centred on a row of its own as HackMD shows it. */
    private readonly display: boolean,
  ) {
    super();
  }

  eq(other: InlineMathWidget): boolean {
    return other.renderer === this.renderer && other.source === this.source && other.sourceFrom === this.sourceFrom && other.display === this.display;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'cm-hackmd-rich-math-inline cm-hackmd-rich-math-inline-pending';
    if (this.display) wrap.classList.add('cm-hackmd-rich-math-display');
    wrap.setAttribute('contenteditable', 'false');

    const pending = document.createTextNode('math');
    const body = document.createElement('span');
    wrap.append(pending, body);

    void renderFence(this.renderer, { text: this.source, info: '', display: this.display }, body)
      .catch(() => {
        body.textContent = this.source;
        wrap.classList.add('cm-hackmd-rich-render-error');
      })
      .finally(() => {
        pending.remove();
        wrap.classList.remove('cm-hackmd-rich-math-inline-pending');
        if (wrap.isConnected) view.requestMeasure();
      });

    wrap.addEventListener('mousedown', (event) => focusSourceLine(event, view, this.sourceFrom));
    return wrap;
  }

  ignoreEvent(event: Event): boolean {
    return event.type === 'mousedown' || event.type === 'click';
  }
}

type RichPreview = {
  /** Every widget the document has, as if no line were active; rebuilt only when the document or tree changes. */
  all: DecorationSet;
  /** `all` without the widgets on an active line, which show their source instead. */
  shown: DecorationSet;
};

const richPreviewField = StateField.define<RichPreview>({
  create(state) {
    const all = buildRichPreviewDecorations(state);
    return { all, shown: hideActiveWidgets(all, state) };
  },
  update(preview, transaction) {
    const treeGrew = transaction.effects.some((effect) => effect.is(treeGrowthEffect));
    const renderersChanged = transaction.startState.facet(fenceRenderers) !== transaction.state.facet(fenceRenderers);
    if (transaction.docChanged || treeGrew || renderersChanged) {
      const all = buildRichPreviewDecorations(transaction.state);
      return { all, shown: hideActiveWidgets(all, transaction.state) };
    }
    // Moving the cursor only changes which widgets open to their source.
    if (transaction.effects.some((effect) => effect.is(revealInitialSelection)) || (transaction.selection && activeLinesChanged(transaction.startState, transaction.state))) {
      return { all: preview.all, shown: hideActiveWidgets(preview.all, transaction.state) };
    }
    return preview;
  },
  provide: (field) => EditorView.decorations.from(field, (preview) => preview.shown),
});

/**
 * A widget shows its source while any line it covers is active. Each widget spans whole lines
 * (block widgets) or sits within one line (inline widgets), so touching an active line's range
 * means covering that line.
 */
function hideActiveWidgets(all: DecorationSet, state: EditorState): DecorationSet {
  const activeRanges = [...getActiveLines(state)].map((lineNumber) => state.doc.line(lineNumber));
  if (activeRanges.length === 0) return all;
  return all.update({
    filter: (from, to) => !activeRanges.some((line) => from <= line.to && to >= line.from),
  });
}

export function hackmdRichPreviewWidgets(renderers: FenceRenderers): Extension {
  return [fenceRenderers.of(renderers), richPreviewField];
}

function buildRichPreviewDecorations(state: EditorState): DecorationSet {
  const ranges: Array<Range<Decoration>> = [];
  const tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
  const fencedLineNumbers = new Set<number>();

  tree.iterate({
    enter(node) {
      if (node.name !== 'FencedCode') {
        return;
      }

      for (let lineNumber = state.doc.lineAt(node.from).number; lineNumber <= state.doc.lineAt(Math.max(node.from, node.to - 1)).number; lineNumber += 1) {
        fencedLineNumbers.add(lineNumber);
      }

      const fence = getFenceDecoration(state, node.from, node.to);
      if (fence) ranges.push(fence);
      return false;
    },
  });

  // Front matter is YAML: `:name:` or `$x$` in it is data, not an emoji or math.
  const frontmatter = getFrontmatterRange(state.doc);
  for (let lineNumber = 1; frontmatter && lineNumber <= frontmatter.endLine; lineNumber += 1) fencedLineNumbers.add(lineNumber);

  addDollarMathBlocks(state, fencedLineNumbers, ranges);
  addInlineWidgets(state, fencedLineNumbers, ranges);

  return Decoration.set(ranges, true);
}

function getFenceDecoration(state: EditorState, from: number, to: number): Range<Decoration> | null {
  const startLine = state.doc.lineAt(from);
  const endLine = state.doc.lineAt(Math.max(from, to - 1));
  const opening = parseFenceOpening(startLine.text);
  const renderer = opening && state.facet(fenceRenderers).get(opening.language);
  if (!renderer) return null;

  const contentLines: string[] = [];
  for (let lineNumber = startLine.number + 1; lineNumber <= endLine.number; lineNumber += 1) {
    const line = state.doc.line(lineNumber);
    if (lineNumber === endLine.number && /^(?:```|~~~)\s*$/.test(line.text.trim())) {
      continue;
    }
    contentLines.push(line.text);
  }

  const fence = { text: contentLines.join('\n'), info: opening.info.trim(), display: true };
  return Decoration.replace({
    block: true,
    widget: new FenceWidget(renderer, opening.language, fence, startLine.from),
  }).range(startLine.from, endLine.to);
}

function addDollarMathBlocks(
  state: EditorState,
  fencedLineNumbers: ReadonlySet<number>,
  ranges: Array<Range<Decoration>>,
) {
  const renderer = state.facet(fenceRenderers).get(MATH_LANGUAGE);
  if (!renderer) return;

  let opener: { from: number; to: number } | null = null;
  let lineNumber = 0;
  let from = 0;
  for (const text of state.doc.iterLines()) {
    lineNumber += 1;
    const lineFrom = from;
    from += text.length + 1;
    if (fencedLineNumbers.has(lineNumber)) {
      opener = null;
      continue;
    }

    if (!text.includes('$$') || text.trim() !== '$$') {
      continue;
    }

    if (opener === null) {
      opener = { from: lineFrom, to: lineFrom + text.length };
      continue;
    }

    const source = state.sliceDoc(opener.to + 1, lineFrom - 1);
    if (source.trim().length > 0) {
      ranges.push(Decoration.replace({
        block: true,
        widget: new FenceWidget(renderer, MATH_LANGUAGE, { text: source, info: '', display: true }, opener.from),
      }).range(opener.from, lineFrom + text.length));
    }

    opener = null;
  }
}

function addInlineWidgets(
  state: EditorState,
  fencedLineNumbers: ReadonlySet<number>,
  ranges: Array<Range<Decoration>>,
) {
  const mathRenderer = state.facet(fenceRenderers).get(MATH_LANGUAGE);
  let lineNumber = 0;
  let from = 0;
  for (const text of state.doc.iterLines()) {
    lineNumber += 1;
    const lineFrom = from;
    from += text.length + 1;
    if (fencedLineNumbers.has(lineNumber)) {
      continue;
    }

    // Each pattern needs its delimiter; most lines have none of them.
    if (text.includes(':')) addEmojiWidgets(text, lineFrom, ranges);
    if (text.includes('<')) addFontAwesomeWidgets(text, lineFrom, ranges);
    if (mathRenderer && text.includes('$')) addInlineMathWidgets(mathRenderer, text, lineFrom, ranges);
  }
}

function addEmojiWidgets(text: string, lineFrom: number, ranges: Array<Range<Decoration>>) {
  for (const match of text.matchAll(emojiPattern)) {
    const shortcode = match[1];
    const index = match.index;
    if (!shortcode || index === undefined) {
      continue;
    }

    const emoji = resolveEmojiShortcode(shortcode);
    if (!emoji) {
      continue;
    }

    ranges.push(Decoration.replace({
      widget: new EmojiWidget(shortcode, emoji),
    }).range(lineFrom + index, lineFrom + index + match[0].length));
  }
}

function addFontAwesomeWidgets(text: string, lineFrom: number, ranges: Array<Range<Decoration>>) {
  for (const match of text.matchAll(fontAwesomeTagPattern)) {
    const className = match[2];
    const index = match.index;
    if (!className || index === undefined || !isSafeFontAwesomeClassName(className)) {
      continue;
    }

    ranges.push(Decoration.replace({
      widget: new FontAwesomeIconWidget(normalizeFontAwesomeClassName(className)),
    }).range(lineFrom + index, lineFrom + index + match[0].length));
  }
}

function addInlineMathWidgets(renderer: FenceRenderer, text: string, lineFrom: number, ranges: Array<Range<Decoration>>) {
  for (const match of findInlineMath(text)) {
    ranges.push(Decoration.replace({
      widget: new InlineMathWidget(renderer, match.source, lineFrom + match.from, match.display),
    }).range(lineFrom + match.from, lineFrom + match.to));
  }
}

function isSafeFontAwesomeClassName(className: string): boolean {
  const classes = className.trim().split(/\s+/);
  return classes.length > 0
    && classes.every((part) => safeFontAwesomeClassPattern.test(part))
    && classes.some((part) => /^fa-[a-z0-9-]+$/.test(part) && part !== 'fa-fw');
}

function normalizeFontAwesomeClassName(className: string): string {
  // Font Awesome 4 needs the base `fa` class for every icon; HackMD notes sometimes leave it out.
  const classes = new Set(className.trim().split(/\s+/));
  classes.add('fa');
  return Array.from(classes).join(' ');
}

function focusSourceLine(event: Event, view: EditorView, sourceFrom: number) {
  event.preventDefault();
  event.stopPropagation();
  view.focus();
  view.dispatch({
    selection: { anchor: sourceFrom },
    scrollIntoView: false,
  });
}
