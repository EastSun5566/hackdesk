import { Component, type ReactNode } from 'react';

import { reportPluginError } from './plugin-log';

/** Keeps a plugin that fails to start or draw from taking the rest of the window with it. */
export class PluginBoundary extends Component<{ pluginId: string; title: string; className?: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    console.error(`${this.props.title} stopped working.`, error);
    reportPluginError(this.props.pluginId, error);
  }

  render() {
    return this.state.failed
      ? <p role="alert" className={this.props.className}>{this.props.title} stopped working.</p>
      : this.props.children;
  }
}
