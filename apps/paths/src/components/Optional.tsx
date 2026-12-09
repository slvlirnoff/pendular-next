import { Component, type ReactNode } from 'react';

/**
 * Around the extras of a connection (formation, price): if one of them fails, it is left out
 * and the rest of the page stays.
 */
export class Optional extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.warn('left out:', e);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
