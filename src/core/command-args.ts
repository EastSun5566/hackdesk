import type { PluginCommand } from './plugin-manifest';

type Args = NonNullable<PluginCommand['args']>;

/** The value an argument gets, or undefined when it can't be this one. A command line gives every value as text. */
function readValue(type: Args['properties'][string]['type'], value: unknown) {
  switch (type) {
    case 'string':
      return typeof value === 'string' ? value : undefined;
    case 'boolean':
      if (value === 'true' || value === 'false') return value === 'true';
      return typeof value === 'boolean' ? value : undefined;
    case 'number':
    case 'integer': {
      const number = typeof value === 'string' && value.trim() ? Number(value) : value;
      return (type === 'integer' ? Number.isInteger(number) : Number.isFinite(number)) ? number : undefined;
    }
  }
}

const EXPECTED = { string: 'text', boolean: 'true or false', number: 'a number', integer: 'a whole number' };

/** Checks what an agent gives a command against what the command says it takes. */
export function readCommandArgs({ id, args }: Pick<PluginCommand, 'id' | 'args'>, given: Record<string, unknown>) {
  const properties: Args['properties'] = args?.properties ?? {};
  const names = Object.keys(properties);
  const unknown = Object.keys(given).find((name) => !names.includes(name));
  if (unknown !== undefined) {
    throw new Error(names.length > 0 ? `${id} has no argument ${unknown}. It takes ${names.join(', ')}.` : `${id} takes no arguments.`);
  }
  const missing = args?.required.find((name) => given[name] === undefined);
  if (missing !== undefined) throw new Error(`${id} needs the argument ${missing}.`);
  return args && Object.fromEntries(Object.entries(given).map(([name, value]) => {
    const property = properties[name];
    const read = readValue(property.type, value);
    const options = property.type === 'string' ? property.enum : undefined;
    if (read === undefined || (options && !options.includes(read as string))) {
      throw new Error(`${name} must be ${options ? `one of ${options.join(', ')}` : EXPECTED[property.type]}.`);
    }
    return [name, read];
  }));
}
