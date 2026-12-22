import { Facet } from '@codemirror/state';

import type { Fence } from '@/core/plugin-api';

import { fenceOpenPattern } from './hfm-patterns';

/** What the editor shows in place of code fences, from outside: plugins register the renderers. */
export type FenceRenderers = {
  /** What fences of a language show, such as "Mermaid", or null for those that stay code. */
  title: (language: string) => string | null;
  /** Shows a fence in `element`, which is in the page by then. */
  render: (language: string, fence: Fence, element: HTMLElement) => Promise<void>;
};

const NO_RENDERERS: FenceRenderers = { title: () => null, render: async () => undefined };

export const fenceRenderers = Facet.define<FenceRenderers, FenceRenderers>({
  combine: ([renderers]) => renderers ?? NO_RENDERERS,
});

/** Math also has a syntax of its own, `$x$` and `$$`, shown by what renders `math` fences. */
export const MATH_LANGUAGE = 'math';

/** Reads a fence's opening line; null when it names no language. */
export function parseFenceOpening(text: string) {
  const [, , language, info = ''] = text.match(fenceOpenPattern) ?? [];
  return language ? { language: language.toLowerCase(), info } : null;
}
