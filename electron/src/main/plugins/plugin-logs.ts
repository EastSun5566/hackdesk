import { readFileSync } from 'node:fs';
import { SourceMap } from 'node:module';

import { PLUGIN_POSITION, type PluginLogEntry } from '../../../../src/lib/user-plugins';

const MAX_LINES = 200;
const SOURCE_MAP = /\n\/\/# sourceMappingURL=data:application\/json;base64,([\w+/=]+)\s*$/;

/**
 * The last lines each plugin wrote to its console, and its errors. Only in memory: a plugin may write what is
 * in the user's notes, and that belongs in no file of HackDesk's.
 */
export function createPluginLogs({ getCodePath, now = () => new Date() }: {
  /** A file with the code of a plugin's build. */
  getCodePath: (id: string, build: string, file: string) => string;
  now?: () => Date;
}) {
  const lines = new Map<string, string[]>();
  /** The last source map each plugin needed. */
  const sourceMaps = new Map<string, { path: string; map: SourceMap }>();

  function readSourceMap(id: string, path: string) {
    const known = sourceMaps.get(id);
    if (known?.path === path) return known.map;
    const [, encoded] = SOURCE_MAP.exec(readFileSync(path, 'utf8')) ?? [];
    const map = new SourceMap(JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) as ConstructorParameters<typeof SourceMap>[0]);
    sourceMaps.set(id, { path, map });
    return map;
  }

  /** Turns positions in a build into positions in the plugin's files, such as `ui.tsx:14:9`. */
  function nameSources(text: string) {
    return text.replace(new RegExp(PLUGIN_POSITION, 'g'), (_position, id: string, build: string, file: string, line: string, column: string) => {
      try {
        // A source map counts from 0, a stack from 1.
        const entry = readSourceMap(id, getCodePath(id, build, file)).findEntry(Number(line) - 1, Number(column) - 1);
        if ('originalSource' in entry) return `${entry.originalSource}:${entry.originalLine + 1}:${entry.originalColumn + 1}`;
      } catch {
        // Its build is gone.
      }
      return `${file}:${line}:${column}`;
    });
  }

  return {
    add({ id, level, text }: Pick<PluginLogEntry, 'id' | 'level' | 'text'>) {
      const time = now().toTimeString().slice(0, 8);
      const kept = lines.get(id) ?? [];
      kept.push(`${time} ${level.padEnd(5)} ${nameSources(text)}`);
      lines.set(id, kept.slice(-MAX_LINES));
    },
    read: (id: string) => lines.get(id) ?? [],
    remove(id: string) {
      lines.delete(id);
      sourceMaps.delete(id);
    },
  };
}
