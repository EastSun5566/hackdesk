import { describe, expect, it } from 'vitest';

import { renderMath } from './math';

describe('math', () => {
  it('renders inline math with KaTeX markup', async () => {
    const html = await renderMath('x^2 + y^2 = z^2', { display: false });

    expect(html).toContain('class="katex"');
    expect(html).toContain('x');
  });

  it('renders display math with KaTeX display markup', async () => {
    const html = await renderMath('\\frac{1}{x}', { display: true });

    expect(html).toContain('class="katex-display"');
    expect(html).toContain('class="katex"');
  });

  it('keeps invalid TeX renderable without throwing', async () => {
    const html = await renderMath('\\definitelyNotAKatexCommand{', { display: false });

    expect(html).toContain('class="katex-error"');
    expect(html).toContain('\\definitelyNotAKatexCommand{');
    expect(html).not.toContain('<script');
  });
});
