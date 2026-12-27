import { CliError } from './cli';

/** What the HackDesk window answered, or why it could not. */
export type AgentWindowResult<T> =
  | { status: 'answered'; value: T }
  | { status: 'no-window' }
  | { status: 'timed-out' };

const NO_WINDOW = 'No HackDesk window is open. Ask the user to open one.';

export function getAnswer<T>(result: AgentWindowResult<T>) {
  if (result.status === 'no-window') throw new CliError(NO_WINDOW);
  if (result.status === 'timed-out') throw new CliError('The HackDesk window did not answer in time.');
  return result.value;
}
