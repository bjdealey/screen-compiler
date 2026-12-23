import { reportError } from '../sentry.ts';

/** Puts text on the clipboard. False when it couldn't; `failure` names that in the error report. */
export async function copyText(text: string, failure: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    // A browser that doesn't allow the clipboard isn't a fault in the editor.
    if (!(error instanceof DOMException && error.name === 'NotAllowedError')) {
      reportError(failure, error);
    }
    return false;
  }
}
