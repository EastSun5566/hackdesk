import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { appChangeReason } from './app-changes';

const root = join(import.meta.dirname, '..');

it('skips the app tests when only documents change', () => {
  expect(appChangeReason(['rfcs/0002-agent-access.md', 'docs/features.md', 'docs/public/editor.png', 'README.md'])).toBeNull();
});

it.each([
  'src/App.tsx',
  'package.json',
  '.github/workflows/build.yml',
  'plugins/hackdesk.ai/README.md',
  'scripts/fixtures/render-preview/Render Preview.md',
])('asks for the app tests when %s changes', file => {
  expect(appChangeReason(['docs/features.md', file])).toBe(`${file} changed`);
});

it('asks for the app tests when a document that they or the app use changes', () => {
  const specs = join(root, 'electron/e2e');
  const sources = [
    join(root, 'scripts/plugin-tools.ts'),
    ...readdirSync(specs).filter(name => name.endsWith('.ts')).map(name => join(specs, name)),
  ].map(path => readFileSync(path, 'utf8')).join('\n');
  const used = [...new Set(sources.match(/\b(?:docs|rfcs)\/[\w./-]+\.md\b/g))].sort();
  expect(used).toEqual(['docs/plugin-api.md', 'docs/plugins.md']);
  for (const file of used) expect(appChangeReason([file])).toBe(`${file} changed`);
});
