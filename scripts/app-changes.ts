import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Decides whether a CI run needs the E2E suites and the packages. A change to documents alone can't
// break them, except for the plugin guides: E2E specs run their examples, and the app ships one.
const documentPaths = [/^docs\//, /^rfcs\//, /^[^/]+\.md$/];
const usedDocuments = ['docs/plugin-api.md', 'docs/plugins.md'];

export function appChangeReason(files: string[]): string | null {
  const file = files.find(path => usedDocuments.includes(path) || !documentPaths.some(pattern => pattern.test(path)));
  return file ? `${file} changed` : null;
}

function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8' });
}

// Usage: node scripts/app-changes.ts <base-sha> <head-sha>. Without a base (a push to main, or a manual
// run) it always asks for the tests.
function main([base, head]: string[]) {
  let reason: string | null;
  if (!base || !head) {
    reason = 'there is no base commit to compare with';
  } else {
    git('fetch', '--no-tags', '--depth=1', 'origin', base);
    // Without renames, a file moved into docs/ still counts as one that left the app.
    reason = appChangeReason(git('diff', '--name-only', '--no-renames', base, head).split('\n').filter(Boolean));
  }
  console.log(reason ? `App tests needed: ${reason}.` : 'Only documents changed; skipping the E2E suites and the packages.');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `app=${reason ? 'true' : 'false'}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
