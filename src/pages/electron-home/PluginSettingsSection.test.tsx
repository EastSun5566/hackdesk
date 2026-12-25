import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
describe('a plugin\'s settings', () => {
  beforeEach(() => { render(<PluginSettingsSection plugin={manifest} />); });
  afterEach(() => receivePluginData({ id: ID }));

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

describe('a plugin\'s secret', () => {
  const GIST = 'acme.gist';
  const token = { type: 'secret', title: 'API token', description: 'From your account page.' };
  const showWith = (settings: object, kept: string[] = []) => {
    const listSecrets = vi.fn(async () => kept);
    const setSecret = vi.fn(async (_update: object) => undefined);
    window.hackdeskAPI = { getRuntimeEnvironment: () => 'electron', plugins: { listSecrets, setSecret } } as unknown as typeof window.hackdeskAPI;
    render(<PluginSettingsSection plugin={parsePluginManifest({
      id: GIST, version: '0.1.0', api: '1', title: 'Gist', permissions: ['secrets'], contributes: { settings },
    }, { builtIn: false })} />);
    return { listSecrets, setSecret, field: screen.getByLabelText<HTMLInputElement>('API token') };
  };
  const button = (name: string) => screen.queryByRole('button', { name });
  afterEach(() => { delete window.hackdeskAPI; });

  it('is saved and removed, and never shown again', async () => {
    const { listSecrets, setSecret, field } = showWith({ token });
    expect(field).toHaveAttribute('type', 'password');
    expect(field).toHaveAccessibleName('API token');
    expect(screen.getByText('From your account page.')).toBeInTheDocument();
    await waitFor(() => expect(listSecrets).toHaveBeenCalledWith(GIST));
    expect(button('Save API token')).toBeDisabled();
    expect(button('Remove API token')).toBeNull();
    // It has no default to go back to.
    expect(button('Reset Gist to defaults')).toBeNull();

    fireEvent.change(field, { target: { value: 'ghp_1' } });
    fireEvent.click(button('Show API token')!);
    expect(field).toHaveAttribute('type', 'text');
    fireEvent.click(button('Save API token')!);
    await waitFor(() => expect(field).toHaveValue(''));
    expect(setSecret).toHaveBeenLastCalledWith({ id: GIST, name: 'token', value: 'ghp_1' });
    expect(field).toHaveAttribute('type', 'password');
    expect(field).toHaveAttribute('placeholder', 'Saved');
    expect(pluginData.get(GIST, 'settings', 'token')).toBeUndefined();

    fireEvent.click(button('Remove API token')!);
    await waitFor(() => expect(button('Remove API token')).toBeNull());
    expect(setSecret).toHaveBeenLastCalledWith({ id: GIST, name: 'token', value: null });
    expect(field).not.toHaveAttribute('placeholder');
  });

  it('is saved with Enter, but not the Enter that ends a composition', async () => {
    const { setSecret, field } = showWith({ token });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.change(field, { target: { value: 'ghp_1' } });
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    expect(setSecret).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(field).toHaveValue(''));
    expect(setSecret).toHaveBeenCalledOnce();
  });

  it('stays in the field when it could not be saved, which says why', async () => {
    const { setSecret, field } = showWith({ token }, ['token']);
    await waitFor(() => expect(field).toHaveAttribute('placeholder', 'Saved'));
    setSecret.mockRejectedValueOnce(new Error("Error invoking remote method 'plugins:set-secret': Error: Secure storage is unavailable."));
    fireEvent.change(field, { target: { value: 'ghp_2' } });
    fireEvent.click(button('Save API token')!);
    await waitFor(() => expect(field).toBeInvalid());
    expect(field).toHaveAccessibleDescription('Secure storage is unavailable.');
    expect(field).toHaveValue('ghp_2');
    fireEvent.change(field, { target: { value: 'ghp_3' } });
    expect(field).toBeValid();
  });

  it('stays when the settings beside it go back to their defaults', () => {
    const { setSecret } = showWith({ token, minutes: { type: 'number', title: 'Every', default: 5 } });
    fireEvent.change(screen.getByLabelText('Every'), { target: { value: '9' } });
    expect(pluginData.get(GIST, 'settings', 'minutes')).toBe(9);
    fireEvent.click(button('Reset Gist to defaults')!);
    expect(pluginData.get(GIST, 'settings', 'minutes')).toBeUndefined();
    expect(setSecret).not.toHaveBeenCalled();
  });
});
