import { splitFrontMatter } from './front-matter';

/** Whether the note's front matter says `type: slide`. */
export function hasSlideType(markdown: string) {
  if (!markdown.startsWith('---')) return false;
  const { yaml } = splitFrontMatter(markdown);
  return yaml !== null && /^type:\s*["']?slide["']?\s*$/m.test(yaml);
}
