import { expect, it } from 'vitest';

import { SLIDE_THEMES } from '../hackdesk.editor/hackmd-completions/front-matter';
import { THEME_STYLES } from './themes';

it('has the themes the editor suggests', () => {
  expect(Object.keys(THEME_STYLES).sort()).toEqual([...SLIDE_THEMES].sort());
});
