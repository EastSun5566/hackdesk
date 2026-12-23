import type { FenceRenderers } from './fence-renderers';

/** Renderers that show the source of `csvpreview`, `math` and `mermaid` fences, in upper case. */
export const testFenceRenderers: FenceRenderers = new Map(
  Object.entries({ csvpreview: 'CSV', math: 'math', mermaid: 'Mermaid' }).map(([language, title]) => [language, {
    title,
    render: async ({ text }, element) => { element.textContent = text.toUpperCase(); },
  }]),
);
