import { execFile } from 'node:child_process';
import { access, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { expect, primary, runCommand, test } from './fixtures/hackdesk';

const BIN = resolve(import.meta.dirname, '../../build/bin');

/** Runs the hackdesk command HackDesk ships, as a coding agent does. */
function hackdeskCommand(home: string, ...args: string[]) {
  const [command, ...first] = process.platform === 'win32'
    ? ['powershell.exe', '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(BIN, 'hackdesk.ps1')]
    : ['sh', join(BIN, 'hackdesk')];
  return new Promise<{ code: number; out: string; error: string }>((done) => {
    execFile(command, [...first, ...args], { env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: 'utf8' }, (error, stdout, stderr) => {
      done({ code: error ? 1 : 0, out: stdout.trim(), error: stderr.trim() });
    }).stdin!.end();
  });
}

test('a coding agent writes a plugin, which runs once the user allows it', async ({ hackdesk }) => {
  test.slow(process.platform === 'win32', 'PowerShell takes seconds to start.');
  const app = await hackdesk({ vault: { 'Note.md': '# Note' }, settings: { agentBridge: { enabled: true } } });
  const { page, home } = app;
  const run = (...args: string[]) => hackdeskCommand(home, 'plugin', ...args);
  await expect.poll(() => access(join(home, '.hackdesk/agent-bridge.json')).then(() => true, () => false)).toBe(true);
  const ui = join(home, '.hackdesk/plugins/me.daily/ui.tsx');
  const edit = async (from: string, to: string) => writeFile(ui, (await readFile(ui, 'utf8')).replace(from, to));

  expect((await run('docs')).out).toContain('# Write a HackDesk plugin');
  expect((await run('new', 'me.daily')).out).toContain('hackdesk plugin apply me.daily');

  // A mistake stops at the check: nothing asks the user.
  await edit('hd.ui.notify(', 'hd.ui.notfy(');
  const mistake = await run('apply', 'me.daily');
  expect(mistake).toMatchObject({ code: 1, out: '' });
  expect(mistake.error).toMatch(/ui\.tsx:5:11 Property 'notfy' does not exist/);
  await edit('hd.ui.notfy(', 'hd.ui.notify(');
  expect(await run('check', 'me.daily')).toEqual({ code: 0, out: 'Daily has no errors.', error: '' });
  const question = page.getByRole('alertdialog', { name: 'Turn on “Daily”?' });
  await expect(question).toHaveCount(0);

  const refused = run('apply', 'me.daily');
  await expect(question).toContainText('A coding agent asked for this');
  await question.getByRole('button', { name: 'Cancel' }).click();
  expect(await refused).toMatchObject({ code: 1, error: 'hackdesk: The user did not allow Daily. Ask them before you try again.' });

  const allowed = run('apply', 'me.daily');
  await question.getByRole('button', { name: 'Turn On' }).click();
  expect(await allowed).toEqual({ code: 0, out: 'Daily 0.1.0 is on and works.', error: '' });
  await runCommand(page, 'Say Hello from Daily');
  await expect(page.getByText('Hello from Daily.')).toBeVisible();

  // From then on the agent changes it by itself, and hears when it doesn't start.
  await edit('Hello from Daily.', 'Good morning.');
  expect((await run('apply', 'me.daily')).out).toBe('Daily 0.1.0 is on and works.');
  await runCommand(page, 'Say Hello from Daily');
  await expect(page.getByText('Good morning.')).toBeVisible();

  // An error after the start is in the log, at its place in the plugin's files.
  await edit('    hd.ui.notify(', "    console.log('greeting', { count: 1 });\n    setTimeout(() => { throw new Error('Too late'); });\n    JSON.parse('null').title;\n    hd.ui.notify(");
  expect((await run('apply', 'me.daily')).out).toBe('Daily 0.1.0 is on and works.');
  await runCommand(page, 'Say Hello from Daily');
  await expect(page.getByText('Cannot read properties of null')).toBeVisible();
  expect((await run('logs', 'me.daily')).out.split('\n').slice(-4)).toEqual([
    expect.stringMatching(/^\d\d:\d\d:\d\d log {3}HackDesk built 0\.1\.0\.$/),
    expect.stringMatching(/ log {3}greeting \{"count":1\}$/),
    expect.stringMatching(/ error ui\.tsx:7:\d+ Cannot read properties of null \(reading 'title'\)$/),
    expect.stringMatching(/ error ui\.tsx:6:\d+ Too late$/),
  ]);

  await edit('  hd.commands', '  throw new Error("No luck");\n  hd.commands');
  expect((await run('apply', 'me.daily')).error).toContain('is on, but it doesn’t work. Could not start: No luck');


  // The agent goes back to the version that started, and the user to the one before it.
  expect((await run('rollback', 'me.daily')).out).toMatch(/^Went back\. Daily 0\.1\.0 is on and works\./);
  await page.keyboard.press(`${primary}+,`);
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('tab', { name: 'Plugins', exact: true }).click();
  await settings.getByRole('button', { name: 'Go back to the last version of Daily' }).click();
  await expect(settings.getByText('Files changed')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(page.getByText('Good morning.')).toHaveCount(0, { timeout: 15_000 });
  await runCommand(page, 'Say Hello from Daily');
  await expect(page.getByText('Good morning.')).toBeVisible();

  expect((await run('off', 'me.daily')).out).toBe('Daily is off.');
  expect(JSON.parse((await run('list')).out)).toMatchObject({ plugins: [{ id: 'me.daily', on: false, allowed: [] }] });
  await page.keyboard.press(`${primary}+,`);
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('tab', { name: 'Plugins', exact: true }).click();
  await expect(page.getByRole('switch', { name: 'Daily' })).not.toBeChecked();
});
