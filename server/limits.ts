import { isIPv6 } from 'node:net';

/** Allows `max` events per key in any `windowMs`. Kept in memory: a restart forgets it. */
export class RateLimit {
  private events = new Map<string, number[]>();

  constructor(private max: number, private windowMs: number, private now = Date.now) {}

  /** Minutes to wait, or 0 if one more is allowed. Does not use up the allowance. */
  wait(key: string): number {
    const recent = this.recent(key);
    return recent.length < this.max ? 0 : Math.max(1, Math.ceil((recent[0]! + this.windowMs - this.now()) / 60_000));
  }

  use(key: string) {
    if (this.events.size > 10_000) for (const k of this.events.keys()) if (!this.recent(k).length) this.events.delete(k);
    this.events.set(key, [...this.recent(key), this.now()]);
  }

  private recent(key: string) {
    return (this.events.get(key) ?? []).filter((t) => t > this.now() - this.windowMs);
  }
}

/** One home connection can hold billions of IPv6 addresses, so those are counted by their /64 block. */
export function visitorKey(ip: string | undefined): string {
  if (!ip) return 'unknown';
  if (!isIPv6(ip) || ip.startsWith('::ffff:')) return ip;
  const [head = '', tail = ''] = ip.split('::');
  const start = head.split(':').filter(Boolean);
  const end = tail.split(':').filter(Boolean);
  return [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end].slice(0, 4).join(':');
}
