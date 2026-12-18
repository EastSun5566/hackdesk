import { expect, it } from 'vitest';
import { updateChangeReason } from './update-changes';

const packageJson = {
  build: { linux: { target: ['AppImage', 'deb'] } },
  dependencies: { 'electron-updater': '^6.8.9' },
  devDependencies: { 'electron-builder': '^26.15.3' },
};

it.each([
  'electron/src/main/app-updater.ts',
  'electron/e2e/linux-updates.spec.ts',
  'electron/playwright.packaged.config.ts',
  'scripts/e2e-linux-updates.sh',
  'scripts/update-changes.ts',
  '.github/workflows/build.yml',
])('asks for the update test when %s changes', file => {
  expect(updateChangeReason(['src/App.tsx', file], packageJson, packageJson)).toBe(`${file} changed`);
});

it('skips the update test for changes unrelated to updates', () => {
  const files = ['src/App.tsx', 'electron/src/main/index.ts', 'electron/src/main/app-updater.test.ts', '.github/workflows/release.yml'];
  expect(updateChangeReason(files, packageJson, { ...packageJson, version: '2.0.0' } as typeof packageJson)).toBeNull();
});

it('asks for the update test when the electron-builder config or version, or the electron-updater version, changes', () => {
  expect(updateChangeReason(['package.json'], packageJson, { ...packageJson, build: { linux: { target: ['AppImage'] } } }))
    .toBe('the electron-builder config changed');
  expect(updateChangeReason(['package.json'], packageJson, { ...packageJson, devDependencies: { 'electron-builder': '^27.0.0' } }))
    .toBe('the electron-builder version changed');
  expect(updateChangeReason(['package.json'], packageJson, { ...packageJson, dependencies: { 'electron-updater': '^7.0.0' } }))
    .toBe('the electron-updater version changed');
});
