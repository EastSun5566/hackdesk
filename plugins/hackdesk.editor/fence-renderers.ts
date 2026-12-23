import { Facet } from '@codemirror/state';

import type { Fence } from '@hackdesk/plugin';

import { fenceOpenPattern } from './hfm-patterns';

/** What fences of a language are shown as. */
export type FenceRenderer = {
  /** Such as "Mermaid". */
  title: string;
  /** Shows a fence in `element`, which is in the page by then. */
  render: (fence: Fence, element: HTMLElement) => Promise<void>;
};

/** What the editor shows in place of code fences, by language: plugins register the renderers. */
export type FenceRenderers = ReadonlyMap<string, FenceRenderer>;

const NO_RENDERERS: FenceRenderers = new Map();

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
