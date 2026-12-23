import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildPlugin, findEntries, readPluginManifest } from './build-plugin';
import type { PluginTools } from './plugin-tools';

const MAX_ERRORS = 20;
const TIMEOUT_MS = 60_000;

/** `ui.tsx(14,9): error TS2339: Property …` as `ui.tsx:14:9 Property … (TS2339)`, which is how the build says it. */
function readErrors(output: string) {
  const errors: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    const [, file, row, column, code, text] = /^(?:(.+)\((\d+),(\d+)\): )?error (TS\d+): (.*)$/.exec(line) ?? [];
    if (code) errors.push(`${file ? `${file}:${row}:${column} ` : ''}${text} (${code})`);
    // The lines after an error say more about it.
    else if (line.trim() && errors.length > 0) errors[errors.length - 1] += `\n${line}`;
  }
  return errors;
}

/**
 * Checks the types of one of a plugin's entries, with what it imports. The plugin's own `tsconfig.json` is for
 * its author's editor and doesn't count, as for the build.
 */
async function checkTypes(root: string, entry: string, compilerOptions: object, { typescript, types }: PluginTools) {
  const work = await mkdtemp(join(tmpdir(), 'hackdesk-check-'));
  try {
    const config = join(work, 'tsconfig.json');
    await writeFile(config, JSON.stringify({
      extends: join(types, 'tsconfig.json'),
      compilerOptions,
      files: [join(root, entry)],
      include: [join(root, '**/*.d.ts')],
      exclude: [join(root, 'node_modules')],
    }));
    const output = await new Promise<string>((resolve, reject) => {
      execFile(typescript, ['-p', config, '--pretty', 'false'], {
        cwd: root, timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
      }, (error, stdout) => {
        // It exits with 1 or 2 when it finds errors, and has said which.
        if (error && readErrors(stdout).length === 0) reject(error);
        else resolve(stdout);
      });
    });
    return readErrors(output);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * Finds what is wrong with a plugin without running it: in its `plugin.json`, in its types, and in how its
 * files fit together. The error has a line for each mistake.
 */
export async function checkPlugin(folder: string, id: string, tools: PluginTools) {
  await readPluginManifest(folder, id);
  const root = await realpath(folder);
  const { ui, main } = findEntries(root);
  // A window has no Node, and the background no page.
  const found = await Promise.all([
    ui ? checkTypes(root, ui, { types: [] }, tools) : [],
    main ? checkTypes(root, main, { lib: ['esnext'] }, tools) : [],
  ]);
  // A file both import can have the same error in both.
  const errors = [...new Set(found.flat())];
  if (errors.length > 0) {
    const shown = errors.slice(0, MAX_ERRORS);
    if (errors.length > shown.length) shown.push(`…and ${errors.length - shown.length} more.`);
    throw new Error(shown.join('\n'));
  }
  await buildPlugin(folder, id, { esbuildPath: tools.esbuild });
}
