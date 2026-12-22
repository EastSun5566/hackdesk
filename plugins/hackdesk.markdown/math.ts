import type { Fence } from '@hackdesk/plugin';

import { createCache } from './cache';

export type KatexApi = typeof import('katex');

let katex: Promise<KatexApi> | null = null;
const rendered = createCache<string>();

/** KaTeX and its fonts, loaded with the first math on screen. */
export function getKatex(): Promise<KatexApi> {
  katex ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([api]) => api);
  return katex;
}

export async function showMath({ text, display }: Fence, element: HTMLElement) {
  element.classList.add('hackdesk-math');
  element.innerHTML = await renderMath(text, { display });
}

/** The math as HTML. TeX that is wrong shows as it was written, in red. */
export async function renderMath(source: string, { display }: { display: boolean }): Promise<string> {
  const key = `${display ? 'display' : 'inline'}:${source}`;
  const cached = rendered.get(key);
  if (cached !== undefined) return cached;

  const { renderToString } = await getKatex();
  const html = renderToString(source, { displayMode: display, throwOnError: false, trust: false });
  rendered.set(key, html);
  return html;
}
