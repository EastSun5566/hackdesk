import { syntaxTree } from '@codemirror/language';
import {
  Facet,
  Prec,
  type EditorState,
  type Extension,
  type Range,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  hoverTooltip,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import type { EditorHost } from '@hackdesk/plugin/proposed';

import { getActiveLines, revealInitialSelection } from './hfm-decoration-ranges';
import { getReferenceDefinitions, getReferenceLabel } from './reference-labels';
import { isMac } from './shortcut-letters';
import { treeGrowthEffect } from './tree-progress';

export type OpenLinkHandler = (url: string) => void;

export type OpenLinkRef = {
  current: OpenLinkHandler | undefined;
};

type ReportLink = EditorHost['reportLink'];
type LinkPlace = Parameters<ReportLink>[0];

type TreeNode = ReturnType<ReturnType<typeof syntaxTree>['resolveInner']>;

class LinkOpenWidget extends WidgetType {
  constructor(private readonly url: string) {
    super();
  }

  eq(other: LinkOpenWidget): boolean {
    return other.url === this.url;
  }

  toDOM(view: EditorView): HTMLElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cm-hackmd-link-open';
    button.setAttribute('aria-label', 'Open link');
    button.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const openLinkRef = view.state.facet(openLinkFacet);
      openLinkRef?.current?.(this.url);
    });
    return button;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

/** How far the pointer may move between press and release for a Cmd/Ctrl-click to still count. */
const CLICK_SLOP_PX = 4;

const openLinkFacet = Facet.define<OpenLinkRef, OpenLinkRef | null>({
  combine: (values) => values.at(-1) ?? null,
});

const reportLinkFacet = Facet.define<ReportLink, ReportLink | null>({
  combine: (values) => values.at(-1) ?? null,
});

/** The editor whose link the app shows: when one is left or closed, another may have reported its own since. */
const linkSources: Record<LinkPlace, EditorView | null> = { pointer: null, cursor: null };

function reportLink(view: EditorView, place: LinkPlace, url: string | null) {
  linkSources[place] = url === null ? null : view;
  view.state.facet(reportLinkFacet)?.(place, url);
}

/** Clears the link only while it is this editor's. */
function releaseLink(view: EditorView, place: LinkPlace) {
  if (linkSources[place] === view) reportLink(view, place, null);
}

export function hackmdLinkOpenAffordance(onOpenLinkRef: OpenLinkRef, report: ReportLink, platform: string = navigator.platform): Extension {
  return [
    openLinkFacet.of(onOpenLinkRef),
    reportLinkFacet.of(report),
    // Before CodeMirror's own mouse handling, which would treat Cmd/Ctrl-click as adding a selection.
    Prec.highest(EditorView.domEventHandlers({
      mousedown(event, view) {
        if (!isLinkOpenClick(event, platform) || isInTableWidget(event.target)) return false;
        const link = findOpenableLinkAtCoords(view, event.clientX, event.clientY);
        if (!link) return false;
        openLinkOnRelease(view, link.url, event);
        return true;
      },
    })),
    linkHoverTooltip(platform),
    linkHoverStatus,
    linkCaretStatus,
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;

        constructor(view: EditorView) {
          this.decorations = buildLinkOpenDecorations(view.state, view.visibleRanges);
        }

        update(update: ViewUpdate) {
          if (update.docChanged || update.selectionSet || update.viewportChanged || update.transactions.some((tr) => tr.effects.some((effect) => effect.is(revealInitialSelection) || effect.is(treeGrowthEffect)))) {
            this.decorations = buildLinkOpenDecorations(update.state, update.view.visibleRanges);
          }
        }
      },
      {
        decorations: (plugin) => plugin.decorations,
      },
    ),
  ];
}

/** A relative link to a Markdown note, such as `./plan.md` or `../notes/a.md#goals`. */
export function getRelativeNoteLink(rawUrl: string): string | null {
  const trimmed = rawUrl.trim().replace(/^<|>$/g, '');
  if (!trimmed || trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
  return /\.(?:md|markdown)(?:[?#].*)?$/i.test(trimmed) ? trimmed : null;
}

export function getSafeExternalLink(rawUrl: string): string | null {
  const trimmed = rawUrl.trim().replace(/^<|>$/g, '');
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:'
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export function findClosestElement(target: EventTarget | null, selector: string): HTMLElement | null {
  if (target instanceof Element) {
    return target.closest<HTMLElement>(selector);
  }
  if (target instanceof Node) {
    return target.parentElement?.closest<HTMLElement>(selector) ?? null;
  }
  return null;
}

/**
 * Where a link node points: a bare URL is its own text, an autolink its `URL` child, and a Markdown
 * link the URL after its `](`, never a URL in its text (`[https://a.com](https://b.com)` goes to b).
 * A link without a `](` goes where its definition says, if it has one.
 */
function extractLinkUrl(state: EditorState, node: TreeNode): string {
  if (node.name === 'URL') return state.sliceDoc(node.from, node.to);
  if (node.name === 'Autolink') {
    const url = node.getChild('URL');
    return url ? state.sliceDoc(url.from, url.to) : '';
  }
  if (!hasDestination(state, node)) return getReferenceUrl(state, node);
  let afterParen = false;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === 'LinkMark' && state.sliceDoc(child.from, child.to) === '(') afterParen = true;
    else if (afterParen && child.name === 'URL') return state.sliceDoc(child.from, child.to);
  }
  return '';
}

/** Whether a Markdown link has a `](destination)`, even an empty one, as opposed to `[text]` or `[text][label]`. */
function hasDestination(state: EditorState, link: TreeNode): boolean {
  return link.getChildren('LinkMark').some((mark) => state.sliceDoc(mark.from, mark.to) === '(');
}

function getReferenceUrl(state: EditorState, link: TreeNode): string {
  const label = getReferenceLabel(state, link);
  // `[^1]: https://a.com` is a footnote, though the parser reads it as a definition.
  return label.startsWith('^') ? '' : getReferenceDefinitions(state).get(label) ?? '';
}

/**
 * Whether a `URL` node is a link of its own (GFM's bare URLs): not a link's destination or text
 * (even under emphasis), an image's source, or an autolink's inside. Brackets with no destination,
 * as in `see [https://a.com] here`, leave the URL in them a link of its own, unless a
 * `[https://a.com]: url` definition makes them a reference link.
 */
function isBareUrl(state: EditorState, node: TreeNode): boolean {
  if (node.name !== 'URL') return false;
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === 'Image' || parent.name === 'Autolink') return false;
    if (parent.name === 'Link') return isPlainBrackets(state, parent);
  }
  return true;
}

/** Whether a Markdown link is only brackets: it has no `(destination)`, and no definition makes it a reference link. */
function isPlainBrackets(state: EditorState, link: TreeNode): boolean {
  return !hasDestination(state, link) && !getReferenceDefinitions(state).has(getReferenceLabel(state, link));
}

/** Where a link may open: a web or mail address, or a relative link to a Markdown note. */
function resolveOpenableUrl(rawUrl: string): string | null {
  // The page decides where a note link goes: a tab for a known note, the browser otherwise.
  return getSafeExternalLink(rawUrl) ?? getRelativeNoteLink(rawUrl);
}

export type OpenableLink = { from: number; to: number; url: string };

/**
 * The link at `pos` that a click may open: a Markdown link, also by reference (`[text][label]`), an
 * autolink (`<url>`) or a bare URL. `side` says which side of `pos` the pointer is on, as in
 * `hoverTooltip`. Plain images and unsafe schemes such as `javascript:` give null.
 */
export function findOpenableLinkAt(state: EditorState, pos: number, side: -1 | 0 | 1 = 0): OpenableLink | null {
  for (let node: TreeNode | null = syntaxTree(state).resolveInner(pos, side); node; node = node.parent) {
    // An image opens nothing itself, but a linked image (a badge) opens its link: keep climbing.
    if (node.name === 'Image') {
      while (node.parent && node.parent.name !== 'Link') node = node.parent;
      continue;
    }
    if (node.name !== 'Link' && node.name !== 'Autolink' && !isBareUrl(state, node)) continue;
    const rawUrl = extractLinkUrl(state, node);
    if (!rawUrl) continue;
    const url = resolveOpenableUrl(node.name === 'Link' ? rawUrl : withAutolinkScheme(rawUrl));
    return url ? { from: node.from, to: node.to, url } : null;
  }
  return null;
}

/** GFM also links `www.` hosts and mail addresses without a scheme; give them the one HackMD would. */
function withAutolinkScheme(rawUrl: string): string {
  if (/^www\./i.test(rawUrl)) return `https://${rawUrl}`;
  if (/^[^\s@:/]+@[^\s@:/]+\.[^\s@:/]+$/.test(rawUrl)) return `mailto:${rawUrl}`;
  return rawUrl;
}

/** The link drawn under the pointer, or null where the pointer is past a line's end or on hidden syntax. */
export function findOpenableLinkAtCoords(view: EditorView, x: number, y: number): OpenableLink | null {
  const hit = view.posAndSideAtCoords({ x, y });
  if (!hit) return null;
  const link = findOpenableLinkAt(view.state, hit.pos, hit.assoc);
  if (!link) return null;
  // The character on the pointer's side must be one of the link's, and drawn where the pointer is.
  const charPos = hit.assoc < 0 ? hit.pos - 1 : hit.pos;
  if (charPos < link.from || charPos >= link.to) return null;
  const rect = view.coordsForChar(charPos);
  return rect && x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top && y <= rect.bottom ? link : null;
}

/**
 * Opens `url` when the Cmd/Ctrl-press `down` is released as a click: a press that moves past a few
 * pixels (a drag), a second press of a double-click, or a press the window loses before release
 * opens nothing.
 */
function openLinkOnRelease(view: EditorView, url: string, down: MouseEvent): void {
  down.preventDefault();
  if (down.detail > 1) return;
  const stop = () => {
    window.removeEventListener('mouseup', release, true);
    window.removeEventListener('mousedown', stop, true);
    window.removeEventListener('blur', stop);
  };
  const release = (up: MouseEvent) => {
    if (up.button !== 0) return;
    stop();
    if (Math.hypot(up.clientX - down.clientX, up.clientY - down.clientY) > CLICK_SLOP_PX) return;
    view.state.facet(openLinkFacet)?.current?.(url);
  };
  window.addEventListener('mouseup', release, true);
  // A release the window never saw: the next press starts over.
  window.addEventListener('mousedown', stop, true);
  window.addEventListener('blur', stop);
}

/**
 * A primary click with only Cmd (macOS) or Ctrl (Windows, Linux) held: the gesture that opens a link,
 * as in VS Code and Obsidian's source mode. On macOS, Ctrl-click is a right-click and stays one.
 */
export function isLinkOpenClick(
  event: Pick<MouseEvent, 'button' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
  platform: string = navigator.platform,
): boolean {
  if (event.button !== 0 || event.altKey || event.shiftKey) return false;
  return isMac(platform) ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** Table cells draw their own links; `hackmd-tables` handles clicks and hovers there. */
function isInTableWidget(target: EventTarget | null): boolean {
  return findClosestElement(target, '.cm-hackmd-table') !== null;
}

export function linkOpenTooltipText(platform: string): string {
  return `${isMac(platform) ? 'Cmd' : 'Ctrl'}+Click to open link`;
}

function linkHoverTooltip(platform: string): Extension {
  return hoverTooltip((view, pos, side) => {
    const link = findOpenableLinkAt(view.state, pos, side);
    // Promise the click only where it works: on a character of the link that is drawn, not a widget.
    const charPos = side < 0 ? pos - 1 : pos;
    if (!link || charPos < link.from || charPos >= link.to || !view.coordsForChar(charPos)) return null;
    return {
      pos: link.from,
      end: link.to,
      above: true,
      create: () => {
        const dom = document.createElement('div');
        dom.className = 'cm-hackmd-link-tooltip';
        const hint = document.createElement('div');
        hint.textContent = linkOpenTooltipText(platform);
        const target = document.createElement('div');
        target.className = 'cm-hackmd-link-tooltip-target';
        target.textContent = link.url;
        dom.append(hint, target);
        return { dom };
      },
    };
  });
}

/** Reports the link under the pointer, and clears it when the pointer leaves. */
const linkHoverStatus = ViewPlugin.fromClass(
  class {
    private frame = 0;
    private pointer: { x: number; y: number; target: EventTarget | null } | null = null;
    private readonly visibility: IntersectionObserver | null;
    private readonly onMove = (event: MouseEvent) => this.track(event);
    private readonly onLeave = () => this.leave();
    private readonly onScroll = () => this.refresh();

    // On the whole editor, not only its text, so a move onto the padding or the tooltip is seen.
    constructor(private readonly view: EditorView) {
      view.dom.addEventListener('mousemove', this.onMove);
      view.dom.addEventListener('mouseleave', this.onLeave);
      // Scroll events do not bubble; capture sees the editor's own and a wide table's sideways scroll.
      view.dom.addEventListener('scroll', this.onScroll, true);
      // A tab switch can hide the editor under a still pointer without a mouseleave.
      this.visibility = typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => { if (entries.some((entry) => !entry.isIntersecting)) this.leave(); });
      this.visibility?.observe(view.dom);
    }

    track(event: MouseEvent) {
      this.pointer = { x: event.clientX, y: event.clientY, target: event.target };
      this.schedule();
    }

    private schedule() {
      if (!this.frame) this.frame = requestAnimationFrame(() => this.publish());
    }

    leave() {
      this.pointer = null;
      if (this.frame) cancelAnimationFrame(this.frame);
      this.frame = 0;
      releaseLink(this.view, 'pointer');
    }

    private publish() {
      this.frame = 0;
      if (!this.pointer) return;
      const { x, y } = this.pointer;
      // After a scroll the element under a still pointer is not the one the last move was over.
      const target = document.elementFromPoint?.(x, y) ?? this.pointer.target;
      // On the link's own tooltip, the link stays; under a dialog or palette, the editor is left.
      if (findClosestElement(target, '.cm-hackmd-link-tooltip')) return;
      if (!(target instanceof Node) || !this.view.dom.contains(target)) {
        this.leave();
        return;
      }
      const tableLink = findClosestElement(target, '.cm-hackmd-table-cell-link[data-url]');
      if (tableLink || isInTableWidget(target)) {
        reportLink(this.view, 'pointer', tableLink?.dataset.url ?? null);
        return;
      }
      // Over no link, this clears any link, even one a hidden editor left behind.
      reportLink(this.view, 'pointer', findOpenableLinkAtCoords(this.view, x, y)?.url ?? null);
    }

    /** The text under a still pointer changes with edits and scrolling; read it again. */
    refresh() {
      if (this.pointer) this.schedule();
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || update.geometryChanged) this.refresh();
    }

    destroy() {
      this.view.dom.removeEventListener('mousemove', this.onMove);
      this.view.dom.removeEventListener('mouseleave', this.onLeave);
      this.view.dom.removeEventListener('scroll', this.onScroll, true);
      this.visibility?.disconnect();
      this.leave();
    }
  },
);

/** The openable link the cursor is in, or right beside: an empty cursor only, not a selection. */
export function findOpenableLinkAtCursor(state: EditorState): OpenableLink | null {
  const { main } = state.selection;
  if (!main.empty) return null;
  return findOpenableLinkAt(state, main.head, 1) ?? findOpenableLinkAt(state, main.head, -1);
}

/** Reports the link the cursor is in while this editor has focus. */
const linkCaretStatus = ViewPlugin.fromClass(
  class {
    constructor(private readonly view: EditorView) {
      this.publish();
    }

    update(update: ViewUpdate) {
      // Parsing that reaches the cursor can find a link there with nothing else changed.
      if (update.selectionSet || update.docChanged || update.focusChanged || syntaxTree(update.state) !== syntaxTree(update.startState)) {
        this.publish();
      }
    }

    private publish() {
      const url = this.view.hasFocus ? findOpenableLinkAtCursor(this.view.state)?.url ?? null : null;
      // Only this editor's own link is cleared: the editor that has focus now may hold it.
      if (url === null) releaseLink(this.view, 'cursor');
      else reportLink(this.view, 'cursor', url);
    }

    destroy() {
      releaseLink(this.view, 'cursor');
    }
  },
);

/** Open buttons are inline widgets, so only the visible ranges need them (rebuilt as the viewport moves). */
function buildLinkOpenDecorations(state: EditorState, visibleRanges: readonly { from: number; to: number }[]): DecorationSet {
  const ranges: Array<Range<Decoration>> = [];
  const tree = syntaxTree(state);
  // A link that straddles two visible ranges is entered once per range.
  const seen = new Set<string>();

  for (const { from, to } of visibleRanges) tree.iterate({
    from,
    to,
    enter(node) {
      if (node.name !== 'Link' && node.name !== 'URL' && node.name !== 'Autolink') {
        return;
      }

      const key = `${node.name}:${node.from}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);

      if (node.name === 'URL' && !isBareUrl(state, node.node)) {
        return;
      }

      // Like the link's source, the open button follows the cursor in that link, not its line:
      // it hides only while the cursor or selection touches the link itself.
      if (!isSingleLineRange(state, node.from, node.to) || selectionTouches(state, node.from, node.to)) {
        return;
      }

      const rawUrl = extractLinkUrl(state, node.node);
      const url = resolveOpenableUrl(node.name === 'Link' ? rawUrl : withAutolinkScheme(rawUrl));
      if (!url) {
        return;
      }

      ranges.push(Decoration.widget({
        side: 1,
        widget: new LinkOpenWidget(url),
      }).range(node.to));
    },
  });

  return Decoration.set(ranges, true);
}

function isSingleLineRange(state: EditorState, from: number, to: number): boolean {
  return state.doc.lineAt(from).number === state.doc.lineAt(Math.max(from, to - 1)).number;
}

function selectionTouches(state: EditorState, from: number, to: number): boolean {
  // Before the editor is focused there is no cursor to speak of (see hideInitialSelection).
  if (getActiveLines(state).size === 0) return false;
  return state.selection.ranges.some((range) => range.from <= to && range.to >= from);
}
