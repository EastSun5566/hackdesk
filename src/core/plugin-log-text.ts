import { PLUGIN_POSITION } from '@/lib/user-plugins';

function describeError(error: Error) {
  const text = error.message || String(error);
  // Where the plugin's own code was, which HackDesk turns into a place in the plugin's files.
  const [position] = PLUGIN_POSITION.exec(error.stack ?? '') ?? [];
  return position ? `${position} ${text}` : text;
}

/** Something a plugin logged or threw, as text for its log. */
export function describeForLog(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return describeError(value);
  if (typeof Node !== 'undefined' && value instanceof Node) return `<${value.nodeName.toLowerCase()}>`;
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

type LogLevel = 'log' | 'warn' | 'error';

/** A console that also gives `write` each line, for the log of whoever wrote the plugin. */
export function createLoggedConsole(write: (level: LogLevel, text: string) => void, target: Console = console): Console {
  const logged = (method: 'debug' | 'error' | 'info' | 'log' | 'warn', level: LogLevel) => (...values: unknown[]) => {
    target[method](...values);
    write(level, values.map(describeForLog).join(' '));
  };
  return {
    ...target,
    debug: logged('debug', 'log'),
    error: logged('error', 'error'),
    info: logged('info', 'log'),
    log: logged('log', 'log'),
    warn: logged('warn', 'warn'),
  };
}
