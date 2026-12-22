import { createHash } from 'node:crypto';

/** What one request leaves in the log. Nothing in it comes from the body, except its size. */
export interface RequestLogEntry {
  method: string;
  path: string;
  status: number;
  durationMs: number;
  bodyBytes: number;
  fileCount: number;
  /** SHA-256 of the client key, hex: enough to tell clients apart, not to find one. */
  client: string;
}

/** Whether a log line is for a response the service gave because it was busy or over a limit. */
export function isShedding(status: number): boolean {
  return status === 429 || status === 503;
}

export function hashClientKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

const MAX_PATH = 200;

/** The path as logged: a client picks it, so it's cut short. Never the query string. */
export function logPath(path: string): string {
  return path.length > MAX_PATH ? `${path.slice(0, MAX_PATH)}…` : path;
}

/** One JSON line per request on stdout, where Railway collects it. */
export function logToConsole(entry: RequestLogEntry): void {
  console.log(JSON.stringify({ msg: 'request', ...entry }));
}

export const BUSY_THRESHOLD = 20;
export const BUSY_WINDOW_MS = 5 * 60_000;
export const BUSY_ALERT_GAP_MS = 60 * 60_000;
export const BUSY_MESSAGE = 'The API answered more than 20 requests with 503 in 5 minutes.';

/**
 * Watches the 503s. More than BUSY_THRESHOLD in BUSY_WINDOW_MS sends one message, and no more
 * than one an hour. It keeps only the times of the last threshold+1 of them.
 */
export class BusyMonitor {
  private recent: number[] = [];
  private lastAlert: number | undefined;

  private readonly notify: (message: string) => void;
  private readonly now: () => number;

  constructor(notify: (message: string) => void, now: () => number = Date.now) {
    this.notify = notify;
    this.now = now;
  }

  record(status: number): void {
    if (status !== 503) return;
    const now = this.now();
    this.recent.push(now);
    if (this.recent.length > BUSY_THRESHOLD + 1) this.recent.shift();
    if (this.recent.length <= BUSY_THRESHOLD) return;
    if (now - this.recent[0]! > BUSY_WINDOW_MS) return;
    if (this.lastAlert !== undefined && now - this.lastAlert < BUSY_ALERT_GAP_MS) return;
    this.lastAlert = now;
    this.notify(BUSY_MESSAGE);
  }
}
