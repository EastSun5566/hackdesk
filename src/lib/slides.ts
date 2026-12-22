import { splitFrontMatter } from './front-matter';

/** The themes a HackMD slide deck can name in `slideOptions`; the slides plugin has a style for each. */
export const SLIDE_THEMES = [
  'black', 'white', 'league', 'beige', 'sky', 'night', 'serif', 'simple',
  'solarized', 'blood', 'moon', 'dracula', 'black-contrast', 'white-contrast',
] as const;

/** Whether the note's front matter says `type: slide`. */
export function hasSlideType(markdown: string) {
  if (!markdown.startsWith('---')) return false;
  const { yaml } = splitFrontMatter(markdown);
  return yaml !== null && /^type:\s*["']?slide["']?\s*$/m.test(yaml);
}
