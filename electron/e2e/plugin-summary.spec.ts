import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { expect, test } from './fixtures/hackdesk';
import { readPluginInDocs, turnOnPlugin, writePluginFiles } from './fixtures/user-plugins';

const URL_IN_DOCS = 'https://api.anthropic.com/v1/messages';
const KEY_IN_DOCS = "await hd.secrets.get('key')";
const KEY = 'not-a-real-key';

/** A stand-in for the Claude API: the test writes each answer. */
async function startApi() {
  const requests: { headers: IncomingMessage['headers']; body: Record<string, unknown>; answer: ServerResponse; ended: Promise<void> }[] = [];
  const server = createServer((request, answer) => {
    let text = '';
    request.on('data', (part: Buffer) => { text += part.toString(); });
    request.on('end', () => requests.push({
      headers: request.headers,
      body: JSON.parse(text) as Record<string, unknown>,
      answer,
      ended: new Promise((resolve) => { answer.on('close', resolve); }),
    }));
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/messages`,
    /** The request that came as the `count`th. */
    waitFor: async (count: number) => {
      await expect.poll(() => requests.length).toBe(count);
      return requests[count - 1];
    },
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

const event = (type: string, more: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`;
const says = (text: string) => event('content_block_delta', { index: 1, delta: { type: 'text_delta', text } });
const stops = (reason: string) => event('message_delta', { delta: { stop_reason: reason }, usage: { output_tokens: 12 } }) + event('message_stop', {});

test('the AI plugin in the docs summarizes a note as the answer comes, and stops', async ({ hackdesk }) => {
  const api = await startApi();
  try {
    const desk = await hackdesk({ vault: { 'Plan.md': '# Plan\n\nBuy bread and milk.\n', 'Other.md': '# Other\n' } });
    const { page } = desk;
    const files = await readPluginInDocs('An AI plugin with your own key');
    expect(files['main.ts']).toContain(`'${URL_IN_DOCS}'`);
    expect(files['main.ts']).toContain(KEY_IN_DOCS);
    // plugin-secrets.spec.ts has the keyring, which this computer may not have.
    await writePluginFiles(desk.home, 'me.summary', {
      ...files,
      'main.ts': files['main.ts'].replace(URL_IN_DOCS, api.url).replace(KEY_IN_DOCS, `'${KEY}'`),
    });
    await turnOnPlugin(desk, 'Summary');
    await page.getByRole('treeitem', { name: /^Plan\b/ }).click();
    await page.getByRole('button', { name: 'Expand note details' }).click();
    const summarize = page.getByRole('button', { name: 'Summarize', exact: true });
    await summarize.click();

    const first = await api.waitFor(1);
    expect(first.headers).toMatchObject({ 'x-api-key': KEY, 'anthropic-version': '2026-10-21' });
    expect(first.body).toMatchObject({ stream: true, messages: [{ role: 'user', content: '# Plan\n\nBuy bread and milk.\n' }] });
    first.answer.writeHead(200, { 'content-type': 'text/event-stream' });
    // Thinking has no text to show, and a character can be cut in two.
    first.answer.write(event('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: 'Hm' } }) + says('Buy '));
    await expect(page.getByText('Buy', { exact: true })).toBeVisible();
    const rest = Buffer.from(says('麵包') + stops('end_turn'));
    const cut = rest.indexOf('麵') + 1;
    first.answer.write(rest.subarray(0, cut));
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    first.answer.end(rest.subarray(cut));
    await expect(page.getByText('Buy 麵包', { exact: true })).toBeVisible();
    await expect(summarize).toBeVisible();

    // Stop ends the request, and keeps what there is.
    await summarize.click();
    const second = await api.waitFor(2);
    second.answer.writeHead(200, { 'content-type': 'text/event-stream' });
    second.answer.write(says('Half'));
    await expect(page.getByText('Half', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await second.ended;
    await expect(summarize).toBeVisible();
    await expect(page.getByText('Half', { exact: true })).toBeVisible();

    // So does another note.
    await summarize.click();
    const third = await api.waitFor(3);
    await page.getByRole('treeitem', { name: /^Other\b/ }).click();
    await third.ended;

    await summarize.click();
    const fourth = await api.waitFor(4);
    fourth.answer.writeHead(401, { 'content-type': 'application/json' });
    fourth.answer.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }));
    await expect(page.getByText('Claude answered 401: invalid x-api-key')).toBeVisible();

    await summarize.click();
    const fifth = await api.waitFor(5);
    fifth.answer.writeHead(200, { 'content-type': 'text/event-stream' });
    fifth.answer.end(says('Well') + stops('refusal'));
    await expect(page.getByText('Claude did not finish: refusal.')).toBeVisible();
  } finally {
    api.stop();
  }
});

test('the AI plugin in the docs asks for the key first', async ({ hackdesk }) => {
  const desk = await hackdesk({ vault: { 'Plan.md': '# Plan\n' } });
  await writePluginFiles(desk.home, 'me.summary', await readPluginInDocs('An AI plugin with your own key'));
  await turnOnPlugin(desk, 'Summary');
  await desk.page.getByRole('treeitem', { name: /^Plan\b/ }).click();
  await desk.page.getByRole('button', { name: 'Expand note details' }).click();
  await desk.page.getByRole('button', { name: 'Summarize', exact: true }).click();
  await expect(desk.page.getByText('Add your Claude API key in Settings → Plugins.')).toBeVisible();
});
