import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseAst, transformWithEsbuild } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const EXTENSIONS = ['.ts', '.tsx', '/index.ts', '/index.tsx'];

function resolveImport(from: string, specifier: string) {
  let base: string;
  if (specifier.startsWith('@/')) base = path.join(ROOT, 'src', specifier.slice(2));
  else if (specifier.startsWith('.')) base = path.resolve(path.dirname(from), specifier);
  else return null; // A package: not ours to police here.
  if (/\.(css|svg|png|json)(\?.*)?$/.test(specifier)) return null;
  for (const candidate of [base, ...EXTENSIONS.map((extension) => base + extension)]) {
    if (/\.tsx?$/.test(candidate) && existsSync(candidate)) return candidate;
  }
  throw new Error(`Cannot resolve ${specifier} from ${path.relative(ROOT, from)}`);
}

/**
 * Static imports and re-exports of a module, as the bundle sees them: esbuild drops `import type`
 * and imports only types use, and `import()` is not an import declaration.
 */
async function staticImports(file: string) {
  const { code } = await transformWithEsbuild(readFileSync(file, 'utf8'), file, { jsx: 'automatic' });
  const specifiers: string[] = [];
  for (const node of parseAst(code).body) {
    if ((node.type === 'ImportDeclaration' || node.type === 'ExportAllDeclaration' || node.type === 'ExportNamedDeclaration')
      && node.source && typeof node.source.value === 'string') {
      specifiers.push(node.source.value);
    }
  }
  return specifiers;
}

/** Every source module the renderer evaluates before its first dynamic import resolves. */
async function eagerModules(entry: string) {
  const seen = new Set<string>();
  const stack = [path.join(ROOT, entry)];
  while (stack.length > 0) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const specifier of await staticImports(file)) {
      const resolved = resolveImport(file, specifier);
      if (resolved) stack.push(resolved);
    }
  }
  return [...seen].map((file) => path.relative(ROOT, file)).sort();
}

describe('renderer route boundaries', () => {
  // Both windows load src/main.tsx; a popup's window renders #/popup/<id> from it.
  let eager: string[] = [];

  beforeAll(async () => {
    eager = await eagerModules('src/main.tsx');
  });

  it('renders popups from the entry chunk', () => {
    expect(eager).toContain('src/pages/popup/Popup.tsx');
  });

  it('keeps the note editor out of what a popup with a Markdown field evaluates', async () => {
    const editor = await eagerModules('plugins/hackdesk.editor/ui.ts');
    expect(editor).toContain('plugins/hackdesk.editor/MarkdownField.tsx');
    expect(editor).not.toContain('plugins/hackdesk.editor/MarkdownEditor.tsx');
  });

  it('keeps the workbench out of what a popup evaluates', () => {
    const workbench = eager.filter((file) => (
      file === 'src/pages/Home.tsx'
      || file.startsWith('src/pages/electron-home/')
      || file.startsWith('src/features/')
      || file === 'src/pages/Presentation.tsx'
    ));
    expect(workbench).toEqual([]);
  });
});

describe('editor boundary', () => {
  // Another editor can take this one's place only while the workbench asks through src/core/editors.ts.
  it('keeps CodeMirror out of the workbench', () => {
    const files = readdirSync(path.join(ROOT, 'src/pages'), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test(-utils)?\.tsx?$/.test(file))
      .filter((file) => /@codemirror|hackdesk\.editor|\bcm-[a-zA-Z]/.test(readFileSync(path.join(ROOT, 'src/pages', file), 'utf8')))
      .map((file) => path.basename(file));
    expect(files).toEqual([]);
  });

  // What HackDesk attaches to the editor (src/features) may use it. The editor can't know of it: a lint rule
  // keeps every plugin to `@hackdesk/plugin`.
  it('lets features reach the editor only through its attach point', () => {
    const features = path.join(ROOT, 'src/features');
    const imports = readdirSync(features, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .flatMap((file) => readFileSync(path.join(features, file), 'utf8').match(/hackdesk\.editor[^'"]*/g) ?? []);
    expect([...new Set(imports)]).toEqual(['hackdesk.editor/attach']);
  });
});
