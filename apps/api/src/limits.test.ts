import { LIMITS } from '@screen-compiler/shared';
import { describe, expect, test } from 'vitest';
import { ApiFailure } from './errors.ts';
import {
  RateLimiter,
  checkFileLimits,
  checkListLimits,
  clientKey,
  isJsonContentType,
  readBodyText,
} from './limits.ts';

const h = (init: Record<string, string>) => new Headers(init);

describe('clientKey', () => {
  test('is the right-most X-Forwarded-For entry', () => {
    expect(clientKey(h({ 'x-forwarded-for': '9.9.9.9, 8.8.8.8 ,1.2.3.4' }), 'sock')).toBe(
      '1.2.3.4',
    );
    expect(clientKey(h({ 'x-forwarded-for': '1.2.3.4' }), 'sock')).toBe('1.2.3.4');
  });

  test('falls back to X-Real-IP, then the socket address, then unknown', () => {
    expect(clientKey(h({ 'x-real-ip': '5.5.5.5' }), 'sock')).toBe('5.5.5.5');
    expect(clientKey(h({ 'x-forwarded-for': ' ', 'x-real-ip': '5.5.5.5' }), 'sock')).toBe(
      '5.5.5.5',
    );
    expect(clientKey(h({}), 'sock')).toBe('sock');
    expect(clientKey(h({}))).toBe('unknown');
  });

  test('prefers X-Forwarded-For over X-Real-IP', () => {
    expect(clientKey(h({ 'x-forwarded-for': '1.1.1.1', 'x-real-ip': '2.2.2.2' }))).toBe('1.1.1.1');
  });

  // An IPv6 client usually has a whole /64, so keying each address would let it pick a new one
  // for every burst of requests.
  test('keys an IPv6 client by its /64, however the address is written', () => {
    for (const address of [
      '2001:db8:1:2::1',
      '2001:0db8:0001:0002:aaaa::1',
      '2001:DB8:1:2:FFFF:FFFF:FFFF:FFFF',
      '2001:db8:1:2:0:0:0:0',
    ]) {
      expect(clientKey(h({ 'x-forwarded-for': address })), address).toBe('2001:db8:1:2::/64');
    }
    expect(clientKey(h({ 'x-forwarded-for': '2001:db8:1:3::1' }))).toBe('2001:db8:1:3::/64');
  });

  test('expands :: wherever it is', () => {
    expect(clientKey(h({ 'x-forwarded-for': '::1' }))).toBe('0:0:0:0::/64');
    expect(clientKey(h({ 'x-forwarded-for': '2001:db8::' }))).toBe('2001:db8:0:0::/64');
    expect(clientKey(h({ 'x-forwarded-for': '::2001:db8:1:2:3' }))).toBe('0:0:0:2001::/64');
    expect(clientKey(h({ 'x-forwarded-for': '64:ff9b::192.0.2.1' }))).toBe('64:ff9b:0:0::/64');
  });

  test('keys an IPv4-mapped address as IPv4, and ignores a zone or brackets', () => {
    expect(clientKey(h({}), '::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(clientKey(h({ 'x-forwarded-for': '::FFFF:203.0.113.7' }))).toBe('203.0.113.7');
    expect(clientKey(h({ 'x-real-ip': 'fe80::1%eth0' }))).toBe('fe80:0:0:0::/64');
    expect(clientKey(h({ 'x-forwarded-for': '[2001:db8:1:2::9]' }))).toBe('2001:db8:1:2::/64');
  });

  test('leaves IPv4, and anything that is not an address, as it is', () => {
    expect(clientKey(h({ 'x-forwarded-for': '203.0.113.7' }))).toBe('203.0.113.7');
    expect(clientKey(h({ 'x-forwarded-for': 'evil' }))).toBe('evil');
    expect(clientKey(h({ 'x-forwarded-for': '2001:db8::zz' }))).toBe('2001:db8::zz');
    expect(clientKey(h({}))).toBe('unknown');
  });
});

describe('RateLimiter', () => {
  test('lets the limit through, then says how long to wait', () => {
    let now = 120_000 + 1_500;
    const limiter = new RateLimiter(3, () => now);
    expect([1, 2, 3].map(() => limiter.hit('a'))).toEqual([null, null, null]);
    expect(limiter.hit('a')).toEqual({ retryAfter: 59 });
    now = 179_999;
    expect(limiter.hit('a')).toEqual({ retryAfter: 1 });
    now = 180_000;
    expect(limiter.hit('a')).toBeNull();
  });

  test('counts each key on its own', () => {
    const limiter = new RateLimiter(1, () => 0);
    expect(limiter.hit('a')).toBeNull();
    expect(limiter.hit('b')).toBeNull();
    expect(limiter.hit('a')).not.toBeNull();
  });
});

describe('isJsonContentType', () => {
  test.each([
    ['application/json', true],
    ['Application/JSON; charset=UTF-8', true],
    ['application/json; charset="utf-8"', true],
    ['application/json; charset=latin1', false],
    ['text/json', false],
    ['', false],
    [undefined, false],
  ])('%j is %s', (value, expected) => {
    expect(isJsonContentType(value)).toBe(expected);
  });
});

describe('readBodyText', () => {
  const request = (body: string, headers: Record<string, string> = {}) =>
    new Request('http://x/', { method: 'POST', body, headers });

  test('reads a body at the limit and refuses one byte over', async () => {
    expect(await readBodyText(request('abcd'), 4)).toBe('abcd');
    await expect(readBodyText(request('abcde'), 4)).rejects.toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      details: { limit: 4 },
    });
  });

  test('reads multi-byte text whole', async () => {
    expect(await readBodyText(request('€€'), 6)).toBe('€€');
  });

  test('trusts a Content-Length that is over, without reading', async () => {
    const req = request('ab', { 'content-length': '999' });
    await expect(readBodyText(req, 4)).rejects.toBeInstanceOf(ApiFailure);
  });

  test('stops reading a stream that has no length once it is over', async () => {
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        controller.enqueue(new Uint8Array(10));
      },
    });
    const req = new Request('http://x/', {
      method: 'POST',
      body: stream,
      duplex: 'half',
    } as RequestInit);
    await expect(readBodyText(req, 25)).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
    expect(pulls).toBeLessThan(10);
  });

  test('an empty body is an empty string', async () => {
    expect(await readBodyText(new Request('http://x/', { method: 'POST' }), 10)).toBe('');
  });
});

describe('checkFileLimits', () => {
  const limits = { maxBodyBytes: 1000, maxTextFiles: 2, maxFileBytes: 3, requestsPerMinute: 60 };
  const file = (content: string, path = 'a.ts') => ({ kind: 'source', path, content });

  test('passes bodies without files, and files at the limits', () => {
    expect(() => checkFileLimits(null, limits)).not.toThrow();
    expect(() => checkFileLimits([], limits)).not.toThrow();
    expect(() => checkFileLimits({ files: 'no' }, limits)).not.toThrow();
    expect(() => checkFileLimits({ files: [file('abc'), file('€')] }, limits)).not.toThrow();
  });

  test('refuses too many files, naming the limit', () => {
    expect(() => checkFileLimits({ files: [file(''), file(''), file('')] }, limits)).toThrowError(
      expect.objectContaining({ status: 413, details: { limit: 2 } }),
    );
  });

  test('refuses a file one byte over, naming its path', () => {
    expect(() => checkFileLimits({ files: [file('abcd', 'big.ts')] }, limits)).toThrowError(
      expect.objectContaining({ status: 413, details: { limit: 3, path: 'big.ts' } }),
    );
    expect(() => checkFileLimits({ files: [file('€€')] }, limits)).toThrowError(
      expect.objectContaining({ status: 413 }),
    );
  });

  test('leaves out a path that is not a valid app path', () => {
    for (const path of ['../x.ts', '/abs.ts', 'a//b.ts', 'p'.repeat(261)]) {
      expect(() => checkFileLimits({ files: [file('abcd', path)] }, limits)).toThrowError(
        expect.objectContaining({ status: 413, details: { limit: 3 } }),
      );
    }
  });

  test('leaves out a path that is not text', () => {
    expect(() => checkFileLimits({ files: [{ path: 5, content: 'abcd' }] }, limits)).toThrowError(
      expect.objectContaining({ details: { limit: 3 } }),
    );
  });
});

describe('checkListLimits', () => {
  const lists = [
    ['assetPaths', LIMITS.maxAssetPaths],
    ['aliases', LIMITS.maxAliases],
  ] as const;

  test('passes bodies without the lists, and lists at their limits', () => {
    expect(() => checkListLimits(null)).not.toThrow();
    expect(() => checkListLimits({ assetPaths: 'no', aliases: {} })).not.toThrow();
    for (const [name, limit] of lists) {
      expect(() => checkListLimits({ [name]: new Array(limit).fill(0) })).not.toThrow();
    }
  });

  test.each(lists)('refuses %s one entry over, naming the limit', (name, limit) => {
    expect(() => checkListLimits({ [name]: new Array(limit + 1).fill(0) })).toThrowError(
      expect.objectContaining({ status: 413, details: { limit } }),
    );
  });
});
