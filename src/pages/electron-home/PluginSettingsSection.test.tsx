import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parsePluginManifest } from '@/core/plugin-manifest';

import { pluginData, receivePluginData } from './plugin-data';
import { PluginSettingsSection } from './PluginSettingsSection';

const ID = 'acme.timer';
const manifest = parsePluginManifest({
  id: ID, version: '0.1.0', api: '1', title: 'Pomodoro',
  contributes: { settings: {
    minutes: { type: 'number', title: 'Minutes', default: 25, min: 5, max: 90 },
    sound: { type: 'boolean', title: 'Play a sound', default: true },
    label: { type: 'string', title: 'Label', description: 'Shown beside the time.', default: '' },
    end: { type: 'select', title: 'At the end', default: 'stop', options: [{ value: 'stop', title: 'Stop' }, { value: 'again', title: 'Start again' }] },
  } },
}, { builtIn: false });

const kept = (name: string) => pluginData.get(ID, 'settings', name);
beforeEach(() => { render(<PluginSettingsSection plugin={manifest} />); });
afterEach(() => receivePluginData({ id: ID }));

describe('a plugin\'s settings', () => {
  it('show their defaults, and keep what the user chooses', async () => {
    expect(screen.getByRole('heading', { name: 'Pomodoro' })).toBeInTheDocument();
    expect(screen.getByLabelText('Minutes')).toHaveValue(25);
    expect(screen.getByText('Shown beside the time.')).toBeInTheDocument();
    const sound = screen.getByRole('switch', { name: 'Play a sound' });
    expect(sound).toBeChecked();
    fireEvent.click(sound);
    expect(sound).not.toBeChecked();
    expect(kept('sound')).toBe(false);
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Focus' } });
    expect(kept('label')).toBe('Focus');
    for (const role of ['combobox', 'option']) {
      const element = await screen.findByRole(role, { name: role === 'option' ? 'Start again' : 'At the end' });
      fireEvent.pointerDown(element);
      fireEvent.click(element);
    }
    expect(kept('end')).toBe('again');
    expect(screen.getByRole('combobox', { name: 'At the end' })).toHaveTextContent('Start again');
  });

  it('keep no number that is out of range', () => {
    const minutes = screen.getByLabelText('Minutes');
    fireEvent.change(minutes, { target: { value: '50' } });
    expect(kept('minutes')).toBe(50);
    for (const wrong of ['3', '91', '']) {
      fireEvent.change(minutes, { target: { value: wrong } });
      expect(minutes).toBeInvalid();
      expect(minutes).toHaveAccessibleDescription('Enter 5 to 90.');
      expect(kept('minutes')).toBe(50);
    }
    fireEvent.blur(minutes);
    expect(minutes).toHaveValue(50);
    expect(minutes).toBeValid();
  });

  it('go back to their defaults together', () => {
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Focus' } });
    fireEvent.blur(screen.getByLabelText('Label'));
    fireEvent.blur(screen.getByLabelText('Minutes'));
    fireEvent.click(screen.getByRole('button', { name: /Pomodoro/ }));
    expect(screen.getByLabelText('Minutes')).toHaveValue(25);
    expect(screen.getByLabelText('Label')).toHaveValue('');
    expect(kept('minutes')).toBeUndefined();
  });
});
