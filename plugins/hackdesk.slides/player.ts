import mathStyle from 'katex/dist/katex.min.css?inline';
import Reveal from 'reveal.js';
import RevealHighlight from 'reveal.js/plugin/highlight';
import highlightStyle from 'reveal.js/plugin/highlight/monokai.css?inline';
import revealStyle from 'reveal.js/reveal.css?inline';

import type { SlideDeck } from './deck';
import { renderSlides } from './render-slides';
import { loadThemeStyle } from './themes';

/** The slide shown, by its column and its place in the column. */
export type SlidePlace = { h: number; v: number };

export type SlidePlayer = {
  /** Shows a changed deck, on the same slide. */
  show: (deck: SlideDeck) => void;
  stop: () => void;
};

const F_KEY = 70;

const VIEW_STYLE = `
.reveal-viewport { position: absolute; inset: 0; overflow: hidden; }
/* The highlighter adds these to the page, which the slides don't see. */
.hljs-ln { border-collapse: collapse; }
.hljs-ln td { padding: 0; }
.hljs-ln-n::before { content: attr(data-line-number); }
`;

/** What reveal.js may not take from the note here: the slides share the page with the rest of HackDesk. */
const EMBEDDED_OPTIONS = {
  embedded: true,
  // These read or write the page's address, focus, wheel and messages.
  hash: false,
  history: false,
  respondToHashChanges: false,
  focusBodyOnPageVisibilityChange: false,
  mouseWheel: false,
  postMessage: false,
  // Its scroll view, which it also turns to in a narrow pane, fails when the slides change.
  view: null,
  scrollActivationWidth: 0,
  // It writes its animations into the page, where they don't reach the slides.
  autoAnimate: false,
};

const pageFonts = new Set<string>();

/** Browsers read `@font-face` only from the page itself, so a deck's fonts go there. Nothing else of its style does. */
function addFontsToPage(css: string) {
  const fonts = (css.match(/@font-face\s*\{[^}]*\}/g) ?? []).filter((font) => !pageFonts.has(font));
  if (fonts.length === 0) return;
  for (const font of fonts) pageFonts.add(font);
  const style = document.createElement('style');
  style.textContent = fonts.join('\n');
  document.head.append(style);
}

/**
 * Plays a deck inside `host`, in a shadow tree: the deck's theme and the note's own `<style>` can't
 * reach the rest of HackDesk, nor HackDesk's styles the slides.
 */
export function playSlides(host: HTMLElement, first: SlideDeck, place: SlidePlace, { onMove, onError }: {
  onMove: (place: SlidePlace) => void;
  onError: (error: unknown) => void;
}): SlidePlayer {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const slides = document.createElement('div');
  slides.className = 'slides';
  let deck = first;
  let drawn: SlideDeck | null = null;
  let reveal: InstanceType<typeof Reveal> | null = null;
  let ready = false;
  let stopped = false;

  const highlighter = RevealHighlight();
  function draw() {
    drawn = deck;
    slides.replaceChildren(...renderSlides(deck));
    for (const code of slides.querySelectorAll<HTMLElement>('pre code')) {
      code.parentElement?.classList.add('code-wrapper');
      highlighter.highlightBlock(code);
    }
  }

  function redraw(player: InstanceType<typeof Reveal>) {
    const { h, v } = player.getIndices();
    draw();
    player.sync();
    player.slide(h, v);
  }

  async function start() {
    const css = [revealStyle, await loadThemeStyle(deck.theme), highlightStyle, mathStyle].join('\n');
    if (stopped) return;
    addFontsToPage(css);
    const style = document.createElement('style');
    style.textContent = `${css.replace(/:root\b/g, ':host')}\n${VIEW_STYLE}`;
    const viewport = document.createElement('div');
    viewport.className = 'reveal-viewport';
    const element = document.createElement('div');
    element.className = 'reveal';
    if (deck.lang) element.lang = deck.lang;
    element.append(slides);
    viewport.append(element);
    root.replaceChildren(style, viewport);
    draw();

    const { keyboard } = deck.options;
    reveal = new Reveal(element, {
      ...deck.options,
      ...EMBEDDED_OPTIONS,
      // Full screen is for Present.
      keyboard: { ...(typeof keyboard === 'object' ? keyboard : {}), [F_KEY]: () => undefined },
      keyboardCondition: () => document.activeElement === host,
    });
    await reveal.initialize();
    if (stopped) return;
    ready = true;
    if (drawn !== deck) redraw(reveal);
    reveal.slide(place.h, place.v);
    reveal.on('slidechanged', () => {
      const { h, v } = reveal!.getIndices();
      onMove({ h, v: v ?? 0 });
    });
    resized.observe(host);
  }

  const resized = new ResizeObserver(() => reveal?.layout());

  /** Web links open in the browser. Any other would load in place of HackDesk, so it moves to its slide or does nothing. */
  function followLink(event: Event) {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    const href = link?.getAttribute('href') ?? link?.getAttribute('xlink:href') ?? '';
    if (!link || /^[a-z][a-z\d+.-]*:/i.test(href)) return;
    event.preventDefault();
    const slide = href.startsWith('#') ? root.getElementById(href.replace(/^#\/?/, ''))?.closest('section') : null;
    if (!reveal || !slide) return;
    const { h, v } = reveal.getIndices(slide);
    reveal.slide(h, v);
  }
  const ignore = (event: Event) => event.preventDefault();
  root.addEventListener('click', followLink);
  root.addEventListener('submit', ignore);

  start().catch((error: unknown) => {
    if (!stopped) onError(error);
  });

  return {
    show(next) {
      if (next === deck) return;
      deck = next;
      if (reveal && ready) redraw(reveal);
    },
    stop() {
      stopped = true;
      resized.disconnect();
      root.removeEventListener('click', followLink);
      root.removeEventListener('submit', ignore);
      reveal?.destroy();
      // reveal.js keeps a timer, and with it these elements, after it is destroyed; at least let go of the slides.
      slides.replaceChildren();
    },
  };
}
