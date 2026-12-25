import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** An availability the fake reports, or how it misbehaves while answering. */
export type FakeAppleMode = 'available' | 'not-enabled' | 'too-long' | 'hang' | 'crash';

/** A stand-in for `hackdesk-foundation-models`: answers "Hello" in two parts and records what it was sent. */
const FAKE_APPLE_HELPER = String.raw`
const { writeFileSync } = require('node:fs');
const out = (value) => process.stdout.write(JSON.stringify(value) + '\n');
if (process.argv[2] === 'status') {
  out({ type: 'status', availability: MODE === 'not-enabled' ? MODE : 'available' });
  process.exit(0);
}
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  writeFileSync(REQUEST_FILE, input);
  if (MODE === 'not-enabled') { out({ type: 'error', code: MODE }); process.exit(1); }
  out({ type: 'delta', text: 'Hel' });
  if (MODE === 'hang') { setInterval(() => {}, 1000); return; }
  if (MODE === 'too-long') { out({ type: 'error', code: MODE }); process.exit(1); }
  if (MODE === 'crash') { process.stderr.write('model process failed\n', () => process.exit(3)); return; }
  out({ type: 'delta', text: 'lo' });
  out({ type: 'done' });
});
`;

export async function createFakeAppleHelper(mode: FakeAppleMode = 'available') {
  const directory = await mkdtemp(join(tmpdir(), 'hackdesk-fake-apple-'));
  const executable = join(directory, 'hackdesk-foundation-models');
  const script = join(directory, 'helper.cjs');
  const requestFile = join(directory, 'request.json');
  const source = `const MODE = ${JSON.stringify(mode)};\nconst REQUEST_FILE = ${JSON.stringify(requestFile)};\n${FAKE_APPLE_HELPER}`;
  await writeFile(script, source);
  await writeFile(executable, `#!${process.execPath}\n${source}`);
  await chmod(executable, 0o755);
  // Windows cannot run a script by its shebang, so tests there start it with Node.
  const launch = { executable: process.execPath, prefixArgs: [script], cwd: directory, env: process.env };
  return { directory, executable, requestFile, launch };
}
