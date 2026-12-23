import { render, screen } from '@testing-library/react';
import { lazy } from 'react';
import { expect, it, vi } from 'vitest';

import type { SlotComponent } from '@/core/plugin-api';

import { PluginSection } from './PluginSection';

const props = { pluginId: 'acme.a', countKey: 'acme.a.section 1', domId: 'a', uri: 'hackmd://note/n', onCount: vi.fn() };

it('shows a section that fails to start or draw as stopped, and keeps the others', async () => {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const NoStart = lazy<SlotComponent>(async () => { throw new Error('no ui.ts'); });
  const NoDraw: SlotComponent = () => { throw new Error('boom'); };
  const Fine: SlotComponent = ({ uri }) => <p>About {uri}</p>;
  render(
    <>
      <PluginSection {...props} title="Outline" Component={NoStart} />
      <PluginSection {...props} title="Links" Component={NoDraw} />
      <PluginSection {...props} title="About" Component={Fine} />
    </>,
  );

  expect(await screen.findByText('Outline stopped working.')).toBeVisible();
  expect(screen.getByText('Links stopped working.')).toBeVisible();
  expect(screen.getByText('About hackmd://note/n')).toBeVisible();
  consoleError.mockRestore();
});
