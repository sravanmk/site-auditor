/**
 * Safe fetching of addresses typed by strangers.
 *
 * The address check runs inside the connection's own DNS lookup, so the IP we approve is the IP we
 * connect to. Checking first and fetching second would let a hostile DNS server answer differently
 * the second time ("DNS rebinding").
 */
import dns from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4');

// Only 2000::/3 is public IPv6. These ranges inside it are special, or can wrap a private IPv4 address.
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new BlockList();
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  blockedV6.addSubnet(net, bits, 'ipv6');
}

export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family === 6) return globalV6.check(ip, 'ipv6') && !blockedV6.check(ip, 'ipv6');
  return false;
}

export class BlockedAddressError extends Error {
  constructor() {
    super('That address is not on the public internet.');
  }
}

const guardedLookup = (allow: (ip: string) => boolean): LookupFunction => (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 0);
    if (!addresses.length || !addresses.every((a) => allow(a.address))) {
      return callback(new BlockedAddressError(), '', 0);
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

export interface FetchResult {
  /** The address that finally answered. */
  url: string;
  status: number;
  contentType: string;
  body: string;
  /** Every address visited on the way, not counting the last. */
  hops: string[];
  error?: 'dns' | 'blocked' | 'timeout' | 'loop' | 'network';
  robotsHeader: string;
}

export interface FetchOptions {
  method?: 'GET' | 'HEAD';
  /** Read the body when the response is one of these types. Nothing is read by default. */
  read?: RegExp;
  /** Called before each redirect is followed; return false to stop there. */
  follow?: (url: string) => boolean;
}

export type Fetcher = (url: string, options?: FetchOptions) => Promise<FetchResult>;

export const USER_AGENT = 'SiteAuditor/0.1 (+https://github.com/sravanmk/site-auditor)';
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_HOPS = 6;

/** The options exist so the tests can crawl a server on this machine. The app uses the defaults. */
export function createFetcher({ allowAddress = isPublicAddress, anyPort = false, timeoutMs = 15_000 } = {}): Fetcher {
  const dispatcher = new Agent({ connect: { lookup: guardedLookup(allowAddress) }, connections: 6 });

  const assertAllowed = (url: URL) => {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedAddressError();
    if (url.port && !anyPort) throw new BlockedAddressError();
    // Literal IPs never reach the DNS lookup, so they are checked here.
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && !allowAddress(host)) throw new BlockedAddressError();
  };

  return async (start, { method = 'GET', read, follow } = {}) => {
    const result: FetchResult = { url: start, status: 0, contentType: '', body: '', hops: [], robotsHeader: '' };
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      for (;;) {
        const current = new URL(result.url);
        assertAllowed(current);
        const res = await undiciFetch(current, {
          method, dispatcher, signal, redirect: 'manual',
          headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
        });
        result.status = res.status;
        const location = res.headers.get('location');
        if (res.status >= 300 && res.status < 400 && location) {
          await res.body?.cancel();
          const next = new URL(location, current);
          next.hash = '';
          if (next.href === result.url || result.hops.includes(next.href) || result.hops.length >= MAX_HOPS) {
            return { ...result, error: 'loop' };
          }
          result.hops.push(result.url);
          result.url = next.href;
          if (follow && !follow(next.href)) return result;
          continue;
        }
        result.contentType = (res.headers.get('content-type') ?? '').toLowerCase();
        result.robotsHeader = (res.headers.get('x-robots-tag') ?? '').toLowerCase();
        if (method === 'GET' && read?.test(result.contentType) && res.body) {
          result.body = await readCapped(res.body as unknown as AsyncIterable<Uint8Array>, result.contentType);
        } else {
          await res.body?.cancel();
        }
        return result;
      }
    } catch (err) {
      return { ...result, status: 0, error: classify(err) };
    }
  };
}

async function readCapped(body: AsyncIterable<Uint8Array>, contentType: string): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Counted after decompression, so a tiny "zip bomb" response cannot fill the memory.
  for await (const chunk of body) {
    chunks.push(chunk);
    size += chunk.byteLength;
    if (size >= MAX_BYTES) break;
  }
  const bytes = Buffer.concat(chunks);
  const charset = /charset=["']?([\w-]+)/.exec(contentType)?.[1]
    ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(bytes.subarray(0, 2048).toString('latin1'))?.[1]
    ?? 'utf-8';
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return bytes.toString('utf8');
  }
}

function classify(err: unknown): NonNullable<FetchResult['error']> {
  for (let e = err as { name?: string; code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e instanceof BlockedAddressError) return 'blocked';
    if (e.name === 'TimeoutError' || e.code === 'UND_ERR_CONNECT_TIMEOUT') return 'timeout';
    if (e.code === 'ENOTFOUND') return 'dns';
  }
  return 'network';
}
