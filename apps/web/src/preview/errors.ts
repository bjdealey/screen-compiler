const UNSHOWABLE = "A module threw a value that can't be shown";

/** The text of whatever a module threw. Total: untrusted code picks the thrown value. */
export function messageOf(error: unknown): string {
  try {
    if (error instanceof Error && typeof error.message === 'string') return error.message;
    return String(error);
  } catch {
    return UNSHOWABLE;
  }
}
