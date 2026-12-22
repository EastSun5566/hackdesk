import { describe, expect, it } from 'vitest';

import { BUILT_IN_MANIFESTS } from './built-in-manifests';

describe('built-in manifests', () => {
  it('names every plugin in plugins/, so none is missing from the menus and Settings', () => {
    const folders = Object.keys(import.meta.glob('/plugins/*/plugin.json')).map((path) => path.split('/').at(-2));
    expect(BUILT_IN_MANIFESTS.map((manifest) => manifest.id).sort()).toEqual(folders.sort());
  });
});
