import type { ReactNode } from 'react';
import { Blocks, Command, FolderOpen, Keyboard, Mic, Monitor, Settings as SettingsIcon, Shield, Sparkles, Zap } from 'lucide-react';

export const SETTINGS_TITLE_ID = 'settings-title';
export type SettingsTab = 'general' | 'editor' | 'shortcuts' | 'appearance' | 'vault' | 'hackmd' | 'ai' | 'dictation' | 'plugins' | 'advanced';

export type SettingsTabEntry = {
  id: SettingsTab;
  label: string;
  /** The page heading, when it says more than the sidebar label. */
  heading?: string;
  icon: ReactNode;
  /** Plugins draw all of it, so it goes with the last of them that is on. */
  fromPlugins?: true;
};

export const SETTINGS_TABS: SettingsTabEntry[] = [
  { id: 'general', label: 'General', icon: <SettingsIcon className="h-4 w-4" /> },
  { id: 'editor', label: 'Editor', icon: <Keyboard className="h-4 w-4" /> },
  { id: 'shortcuts', label: 'Shortcuts', icon: <Command className="h-4 w-4" /> },
  { id: 'appearance', label: 'Appearance', icon: <Monitor className="h-4 w-4" /> },
  { id: 'vault', label: 'Vault', heading: 'Local Vault', icon: <FolderOpen className="h-4 w-4" /> },
  { id: 'hackmd', label: 'HackMD', icon: <Shield className="h-4 w-4" /> },
  { id: 'ai', label: 'AI (Experimental)', icon: <Sparkles className="h-4 w-4" /> },
  { id: 'dictation', label: 'Dictation (Experimental)', icon: <Mic className="h-4 w-4" />, fromPlugins: true },
  { id: 'plugins', label: 'Plugins', icon: <Blocks className="h-4 w-4" /> },
  { id: 'advanced', label: 'Advanced', icon: <Zap className="h-4 w-4" /> },
];

/** The pages there are, given what plugins draw in Settings. */
export const listSettingsTabs = (pluginSettings: { page: string }[]) => (
  SETTINGS_TABS.filter(({ id, fromPlugins }) => !fromPlugins || pluginSettings.some(({ page }) => page === id))
);
