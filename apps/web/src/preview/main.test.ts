import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { startPreview, type PreviewWindow } from './main.ts';

function fakeWindow() {
  const posted: { message: unknown; targetOrigin: string }[] = [];
  const listeners = new Set<(event: MessageEvent) => void>();
  const parent = {
    postMessage: (message: unknown, targetOrigin: string) => posted.push({ message, targetOrigin }),
  };
  const win: PreviewWindow = {
    parent,
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  };
  const send = (data: unknown, ...rest: [source?: unknown]): void => {
    const source = rest.length > 0 ? rest[0] : parent;
    for (const listener of [...listeners]) listener({ data, source } as MessageEvent);
  };
  return { win, parent, posted, listeners, send };
}

const scrollBy = { type: 'scrollBy', protocol: 1, dx: 1, dy: 2 };

describe('startPreview', () => {
  it('posts ready once, to the parent, with target origin "*"', () => {
    const { win, posted } = fakeWindow();
    startPreview(win);
    expect(posted).toEqual([{ message: { type: 'ready', protocol: 1 }, targetOrigin: '*' }]);
  });

  it('passes on a parsed message from the parent', () => {
    const { win, send } = fakeWindow();
    const onMessage = vi.fn();
    startPreview(win, onMessage);
    send(scrollBy);
    expect(onMessage).toHaveBeenCalledExactlyOnceWith(scrollBy);
  });

  it('ignores messages whose source is not the parent', () => {
    const { win, send, posted } = fakeWindow();
    const onMessage = vi.fn();
    startPreview(win, onMessage);
    send(scrollBy, {});
    send(scrollBy, null);
    send(scrollBy, undefined);
    expect(onMessage).not.toHaveBeenCalled();
    expect(posted).toHaveLength(1);
  });

  it('ignores messages that do not parse', () => {
    const { win, send } = fakeWindow();
    const onMessage = vi.fn();
    startPreview(win, onMessage);
    send('scrollBy');
    send(null);
    send({ type: 'scrollBy', protocol: 1, dx: 'x', dy: 2 });
    send({ type: 'nope', protocol: 1 });
    send({ type: 'ready', protocol: 1 });
    expect(onMessage).not.toHaveBeenCalled();
  });

  it('ignores messages that carry another protocol', () => {
    const { win, send } = fakeWindow();
    const onMessage = vi.fn();
    startPreview(win, onMessage);
    send({ ...scrollBy, protocol: 2 });
    send({ ...scrollBy, protocol: undefined });
    expect(onMessage).not.toHaveBeenCalled();
  });

  it('stops listening when told to', () => {
    const { win, send, listeners } = fakeWindow();
    const onMessage = vi.fn();
    const stop = startPreview(win, onMessage);
    stop();
    expect(listeners.size).toBe(0);
    send(scrollBy);
    expect(onMessage).not.toHaveBeenCalled();
  });
});

describe('the preview bundle', () => {
  it('does not import Sentry', () => {
    const dir = import.meta.dirname;
    const sources = readdirSync(dir).filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes('.test.'));
    expect(sources).toContain('main.ts');
    for (const file of sources) {
      const imports =
        readFileSync(join(dir, file), 'utf8').match(/^\s*(?:import|export)\b.*from\s+['"].*$/gm) ??
        [];
      expect(imports.join('\n'), file).not.toMatch(/sentry/i);
    }
  });
});
