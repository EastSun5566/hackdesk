import { _electron as electron, expect, test } from '@playwright/test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { defaultSettings } from '../../src/lib/settings';
import { definedEnvironment } from './fixtures/environment';
import { killApp } from './fixtures/process';

const repoRoot = resolve(import.meta.dirname, '../..');

test('diagrams take the theme and keep their styles out of each other and of math', async () => {
  const home = await mkdtemp(join(tmpdir(), 'hackdesk-diagram-styles-'));
  const vault = join(home, 'vault');
  await mkdir(join(home, '.hackdesk'), { recursive: true });
  await mkdir(vault);
  await writeFile(join(vault, 'Diagrams.md'), [
    '# Diagrams', '', '```mermaid', 'graph TD', 'A[Start] --> B[Done]', '```', '',
    '```mermaid', 'erDiagram', 'USER ||--o{ NOTE : writes', '```', '', '$$', '\\sqrt{x}', '$$', '',
  ].join('\n'));
  await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify({
    ...defaultSettings, localVault: { vaults: [{ id: 'vault-e2e', path: vault }], activeVaultId: 'vault-e2e' }, onboarding: { hackmdTokenSetupDeferred: true },
  }));
  const env = { ...definedEnvironment(process.env) };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  const app = await electron.launch({ args: [repoRoot, `--user-data-dir=${join(home, 'user-data')}`, `--hackdesk-home=${home}`], cwd: repoRoot, env });
  try {
    const page = await app.firstWindow();
    const diagrams = page.locator('[data-fence="mermaid"] svg');
    await expect(diagrams).toHaveCount(2);
    await expect(page.locator('[data-fence="math"] .katex')).toHaveCount(1);

    const result = await page.evaluate(() => {
      const [graph, er] = [...document.querySelectorAll<SVGSVGElement>('[data-fence="mermaid"] svg')];
      const outside = document.body.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
      outside.classList.add('pele');
      const line = (element: Element) => getComputedStyle(element).getPropertyValue('--_l').trim();
      // KaTeX draws the root as an SVG as tall as the box around it.
      const root = document.querySelector('[data-fence="math"] .sqrt svg')!;
      const height = (element: Element) => Math.round(element.getBoundingClientRect().height);
      const noteBackground = getComputedStyle(document.documentElement).getPropertyValue('--background-default').trim();
      // As on a Mac with translucent notes, where the note's own background is transparent.
      for (const name of ['windowVibrancy', 'sidebarTranslucency', 'editorTranslucency']) document.documentElement.dataset[name] = '';
      const translucent = getComputedStyle(graph.parentElement!);
      return {
        rootHeights: [height(root), height(root.parentElement!)],
        noteBackground,
        translucentNoteBackground: translucent.getPropertyValue('--background-default').trim(),
        translucentDiagramBackground: translucent.getPropertyValue('--pele-bg').trim(),
        diagramLines: [line(graph), line(er)],
        outsideLine: line(outside),
        // The theme reaches each diagram through the --pele-* variables on its block.
        themedLine: line(graph) === getComputedStyle(graph.parentElement!).getPropertyValue('--pele-line').trim(),
        styleElements: document.querySelectorAll('[data-fence="mermaid"] style').length,
      };
    });

    // Each diagram gets its theme variables, from the HackDesk theme rather than Pele's defaults.
    expect(result.diagramLines.every(Boolean)).toBe(true);
    expect(result.themedLine).toBe(true);
    expect(result.translucentNoteBackground).toBe('transparent');
    expect(result.translucentDiagramBackground).toBe(result.noteBackground);
    expect(result.rootHeights[0]).toBeGreaterThan(10);
    expect(result.rootHeights[0]).toBe(result.rootHeights[1]);
    // Nothing reaches an SVG outside the diagrams, even one with Pele's class.
    expect(result.outsideLine).toBe('');
    // Pele styles each diagram inline; no stylesheet can reach the workbench.
    expect(result.styleElements).toBe(0);
  } finally {
    await killApp(app);
  }
});
