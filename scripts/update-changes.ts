import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Decides whether a CI run needs the Linux auto-update test (scripts/e2e-linux-updates.sh builds
// two releases, about 4 minutes). It runs when a change touches what that test exercises: the
// updater, the test and its script, the workflow that runs it, or how electron-builder and
// electron-updater build and install a release.
const updatePaths = [
  /^electron\/src\/main\/app-updater\.ts$/,
  /^electron\/e2e\/linux-updates\.spec\.ts$/,
  /^electron\/playwright\.packaged\.config\.ts$/,
  /^scripts\/(e2e-linux-updates\.sh|update-changes\.ts)$/,
  /^\.github\/workflows\/build\.yml$/,
];

type PackageJson = {
  build?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

export function updateChangeReason(files: string[], before: PackageJson, after: PackageJson): string | null {
  const file = files.find(path => updatePaths.some(pattern => pattern.test(path)));
  if (file) return `${file} changed`;
  if (JSON.stringify(before.build) !== JSON.stringify(after.build)) return 'the electron-builder config changed';
  if (before.devDependencies?.['electron-builder'] !== after.devDependencies?.['electron-builder']) {
    return 'the electron-builder version changed';
  }
  if (before.dependencies?.['electron-updater'] !== after.dependencies?.['electron-updater']) {
    return 'the electron-updater version changed';
  }
  return null;
}

function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8' });
}

// Usage: node scripts/update-changes.ts <base-sha> <head-sha>. Without a usable base (a manual
// run, or the first push of a branch) it always asks for the test.
function main([base, head]: string[]) {
  let reason: string | null;
  if (!base || /^0+$/.test(base) || !head) {
    reason = 'there is no base commit to compare with';
  } else {
    git('fetch', '--no-tags', '--depth=1', 'origin', base);
    const files = git('diff', '--name-only', base, head).split('\n').filter(Boolean);
    const readPackage = (sha: string) => JSON.parse(git('show', `${sha}:package.json`)) as PackageJson;
    reason = updateChangeReason(files, readPackage(base), readPackage(head));
  }
  console.log(reason ? `Update test needed: ${reason}.` : 'No update-related changes; skipping the update test.');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `updates=${reason ? 'true' : 'false'}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
