import { describe, expect, it } from 'vitest';

import { THEME_STYLES } from '../../plugins/hackdesk.slides/themes';
import { hasSlideType, SLIDE_THEMES } from './slides';

it('names the themes the slides plugin has', () => {
  expect(Object.keys(THEME_STYLES).sort()).toEqual([...SLIDE_THEMES].sort());
});

describe('hasSlideType', () => {
  it('is true when the front matter says type: slide', () => {
    expect(hasSlideType('---\ntitle: Deck\ntype: slide\n---\n# Deck')).toBe(true);
    expect(hasSlideType('---\ntype: "slide"\n---\n')).toBe(true);
    expect(hasSlideType('# Deck\n\ntype: slide')).toBe(false);
  });
});
