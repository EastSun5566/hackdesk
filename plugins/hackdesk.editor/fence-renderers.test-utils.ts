import type { FenceRenderers } from './fence-renderers';

/** Renderers that show the source of `csvpreview`, `math` and `mermaid` fences, in upper case. */
export const testFenceRenderers: FenceRenderers = {
  title: (language) => ({ csvpreview: 'CSV', math: 'math', mermaid: 'Mermaid' })[language] ?? null,
  render: async (_language, { text }, element) => { element.textContent = text.toUpperCase(); },
};
