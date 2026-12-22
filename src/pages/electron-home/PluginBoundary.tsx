import { Component, type ReactNode } from 'react';

/** Keeps a plugin that fails to start or draw from taking the rest of the window with it. */
export class PluginBoundary extends Component<{ title: string; className?: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    console.error(`${this.props.title} stopped working.`, error);
  }

  render() {
    return this.state.failed
      ? <p role="alert" className={this.props.className}>{this.props.title} stopped working.</p>
      : this.props.children;
  }
}
