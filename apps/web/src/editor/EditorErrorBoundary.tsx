import { Component, type ReactNode } from 'react';
import { productName } from '@screen-compiler/shared';
import { reportError } from '../sentry.ts';

/**
 * Around the whole editor: a render error outside the preview frame is reported, and the owner
 * is told how to carry on instead of being left with an empty page. Unmounting the editor saves
 * any change still waiting.
 */
export class EditorErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    reportError('The editor could not be rendered.', error);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="unreadable">
        <h1>{productName}</h1>
        <p role="alert">Something went wrong in the editor. Reload the page to keep working.</p>
        <p>Reloading opens the copy of your project that is saved in this browser.</p>
        <button type="button" onClick={() => window.location.reload()}>
          Reload
        </button>
      </main>
    );
  }
}
