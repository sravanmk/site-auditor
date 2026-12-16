import dns from 'node:dns';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFetcher, isPublicAddress } from '../server/net.ts';
import { localFetcher, redirect, serve } from './fixture.ts';

afterEach(() => vi.restoreAllMocks());

describe('isPublicAddress', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'nonsense'])('blocks %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
  it.each(['8.8.8.8', '172.32.0.1', '1.1.1.1', '2606:4700::1111'])('allows %s', (ip) => expect(isPublicAddress(ip)).toBe(true));
});

describe('fetching a stranger’s address', () => {
  const fetcher = createFetcher({ timeoutMs: 1500 });

  it.each(['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://169.254.169.254/latest/',
    'http://localhost/', 'http://8.8.8.8:22/', 'file:///etc/passwd'])('refuses %s', async (url) => {
    expect((await fetcher(url)).error).toBe('blocked');
  });

  it('refuses a public name that points at a private address', async () => {
    vi.spyOn(dns, 'lookup').mockImplementation(((_h: string, _o: unknown, cb: (e: null, a: unknown) => void) =>
      cb(null, [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }])) as never);
    expect((await fetcher('http://innocent.example/')).error).toBe('blocked');
  });

  it('looks the name up once per connection, so the answer cannot change after the check', async () => {
    const site = await serve({ '/': 'hello' });
    const lookup = vi.spyOn(dns, 'lookup').mockImplementation(((_h: string, _o: unknown, cb: (e: null, a: unknown) => void) =>
      cb(null, [{ address: lookup.mock.calls.length === 1 ? '127.0.0.1' : '10.0.0.5', family: 4 }])) as never);
    const result = await localFetcher(site.origin.replace('127.0.0.1', 'rebind.example'), { read: /html/ });
    expect(result.body).toBe('hello');
    expect(lookup).toHaveBeenCalledTimes(1);
    await site.close();
  });

  it('refuses a redirect to a private address', async () => {
    const site = await serve({ '/': redirect('http://10.0.0.5/admin') });
    expect((await localFetcher(`${site.origin}/`)).error).toBe('blocked');
    await site.close();
  });

  it('stops at redirect loops, slow servers and oversized pages', async () => {
    const site = await serve({
      '/loop': redirect('/loop2'), '/loop2': redirect('/loop'), '/slow': () => {},
      '/bomb': (_req, res) => void res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }).end(gzipSync(Buffer.alloc(40_000_000, 97))),
    });
    expect((await localFetcher(`${site.origin}/loop`)).error).toBe('loop');
    expect((await localFetcher(`${site.origin}/slow`)).error).toBe('timeout');
    expect((await localFetcher(`${site.origin}/bomb`, { read: /html/ })).body.length).toBeLessThan(4_000_000);
    await site.close();
  });
});
