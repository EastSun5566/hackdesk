/** What the hackdesk command sends: its arguments, and standard input once HackDesk has asked for it. */
export type CliInput = {
  args: string[];
  stdin?: string;
  /** It prints an answer while that still comes. Copies of the command from before `watch` don't. */
  canFollow?: boolean;
};

/** What the hackdesk command prints and the status it exits with. */
export type CliAnswer = {
  exit: number;
  output: string;
  /** Run the same thing again with standard input. A command that doesn't need it must not wait for it to end. */
  needsStdin?: true;
  /** Prints what comes, instead of `output`, until `signal` ends. */
  follow?: (write: (text: string) => Promise<void>, signal: AbortSignal) => Promise<void>;
};

/** Something an agent can put right by itself, so the message says how. */
export class CliError extends Error {
  /** 1: it could not be done. 2: it was not asked for in the right way. */
  constructor(message: string, readonly exit: 1 | 2 = 1) {
    super(message);
  }
}

/** Each option, and whether it comes with a value. */
type OptionTypes = Record<string, 'value' | 'flag'>;

/**
 * Tells options from the rest. `--name value` and `--name=value` are the same, and everything after `--` is no option.
 * Without `types` every option has a value, and any name is fine: the command checks them.
 */
export function readOptions(command: string, args: string[], types?: OptionTypes) {
  const words: string[] = [];
  const options: Record<string, string> = {};
  const flags = new Set<string>();
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--') {
      words.push(...args.slice(index + 1));
      break;
    }
    if (!arg.startsWith('--')) {
      words.push(arg);
      continue;
    }
    const equals = arg.indexOf('=');
    const name = arg.slice(2, equals < 0 ? undefined : equals);
    const type = types ? (Object.hasOwn(types, name) ? types[name] : undefined) : 'value';
    if (!type || !name) throw new CliError(`${command} has no option --${name}. Run: hackdesk help ${command}`, 2);
    if (Object.hasOwn(options, name) || flags.has(name)) throw new CliError(`Give --${name} once.`, 2);
    if (type === 'flag') {
      if (equals >= 0) throw new CliError(`--${name} takes no value.`, 2);
      flags.add(name);
      continue;
    }
    if (equals < 0 && index + 1 >= args.length) throw new CliError(`--${name} needs a value.`, 2);
    options[name] = equals < 0 ? args[index += 1] : arg.slice(equals + 1);
  }
  return { words, options, flags };
}

/** For a list with one thing on each line, and its parts between tabs. */
export const toLine = (parts: string[]) => `${parts.map((part) => part.replace(/\s+/g, ' ').trim()).join('\t')}\n`;
