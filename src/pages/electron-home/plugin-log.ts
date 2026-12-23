import { getDesktopAPI } from '@/lib/desktop-api';
import { MAX_PLUGIN_LOG_TEXT, PLUGIN_CONSOLES_KEY, PLUGIN_POSITION, type PluginLogEntry } from '@/lib/user-plugins';

function describeError(error: Error) {
  const text = error.message || String(error);
  // Where the plugin's own code was, which HackDesk turns into a place in the plugin's files.
  const [position] = PLUGIN_POSITION.exec(error.stack ?? '') ?? [];
  return position ? `${position} ${text}` : text;
}

function describe(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return describeError(value);
  if (value instanceof Node) return `<${value.nodeName.toLowerCase()}>`;
  try {
    const text = JSON.stringify(value, (_key, inner: unknown) => {
      if (typeof inner === 'bigint') return String(inner);
      return inner instanceof Error ? describeError(inner) : inner;
    }) as string | undefined;
    return text ?? String(value);
  } catch {
    return String(value);
  }
}

function send(entry: PluginLogEntry) {
  getDesktopAPI()?.plugins?.log?.({ ...entry, text: entry.text.slice(0, MAX_PLUGIN_LOG_TEXT) }).catch(() => undefined);
}

/** The errors that are in a log. The same one can reach HackDesk again, for example from each view of a plugin. */
const reported = new WeakSet<object>();

/** Puts an error of one of the user's plugins in its log. `failedBuild` is its build, when it could not start. */
export function reportPluginError(id: string, error: unknown, failedBuild?: string) {
  if (id.startsWith('hackdesk.')) return;
  if (typeof error === 'object' && error !== null) {
    if (reported.has(error)) return;
    reported.add(error);
  }
  send({ id, level: 'error', text: describe(error), ...(failedBuild ? { failedBuild } : {}) });
}

/** The console a plugin's code writes to: the window's, which also keeps a log for whoever wrote the plugin. */
function createPluginConsole(id: string): Console {
  const write = (method: 'debug' | 'error' | 'info' | 'log' | 'warn', level: PluginLogEntry['level']) => (...values: unknown[]) => {
    console[method](...values);
    send({ id, level, text: values.map(describe).join(' ') });
  };
  return {
    ...console,
    debug: write('debug', 'log'),
    error: write('error', 'error'),
    info: write('info', 'log'),
    log: write('log', 'log'),
    warn: write('warn', 'warn'),
  };
}

/**
 * Gives plugins their console, and puts the errors nobody caught in the log of the plugin they came from, until
 * the function it returns is called.
 */
export function startPluginLogs() {
  const report = (error: unknown) => {
    const [, id] = PLUGIN_POSITION.exec(error instanceof Error ? error.stack ?? '' : '') ?? [];
    if (id) reportPluginError(id, error);
  };
  const onRejection = ({ reason }: PromiseRejectionEvent) => report(reason);
  Object.assign(globalThis, { [PLUGIN_CONSOLES_KEY]: createPluginConsole });
  // Not a listener: CodeMirror also calls this, with what an extension threw. False leaves it to the console.
  window.onerror = (_message, _source, _line, _column, error) => {
    report(error);
    return false;
  };
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.onerror = null;
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
