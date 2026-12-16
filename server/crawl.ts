import { load } from 'cheerio';
import type { Progress } from '../shared/types.ts';
import type { Fetcher, FetchResult } from './net.ts';
import { readPage, type Page } from './page.ts';
import { Robots } from './robots.ts';
import { looksLikeFile, normalizeUrl, sameSite } from './urls.ts';

export interface CrawlOptions {
  maxPages?: number;
  maxLinks?: number;
  /** Most link checks sent to any one other site, so a page full of links can't be used to flood it. */
  maxPerHost?: number;
  maxMinutes?: number;
  delayMs?: number;
  onProgress?: (progress: Progress) => void;
}

export interface Crawl {
  root: string;
  pages: Map<string, Page>;
  /** Result of each address requested, keyed by the address as it was linked. */
  results: Map<string, FetchResult>;
  linksTo: Map<string, { page: string; text: string }[]>;
  imagesOn: Map<string, string[]>;
  sitemap: Set<string>;
  hitPageLimit: boolean;
  linksChecked: number;
  /** Addresses we could not judge: refused, timed out, or past a limit. */
  unknown: Set<string>;
  /** How many of those were never asked, because of a limit. */
  skipped: number;
  notes: string[];
}

export class AuditError extends Error {}

const HTML = /text\/html|application\/xhtml/;
const REFUSED = new Set([401, 403, 405, 429, 999]);

export type Verdict = 'ok' | 'broken' | 'unknown';

export function judge(result: FetchResult, internal: boolean): Verdict {
  if (result.error === 'loop') return 'broken';
  if (result.error === 'dns') return 'broken';
  if (result.error) return 'unknown';
  if (result.status < 400) return 'ok';
  if (result.status === 404 || result.status === 410) return 'broken';
  // Other sites often answer crawlers with odd errors while working fine for people.
  return internal && !REFUSED.has(result.status) ? 'broken' : 'unknown';
}

const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

async function pool<T>(size: number, next: () => T | undefined, work: (item: T) => Promise<void>) {
  let active = 0;
  await new Promise<void>((resolve, reject) => {
    const fill = () => {
      while (active < size) {
        const item = next();
        if (item === undefined) break;
        active++;
        work(item).then(() => { active--; fill(); }, reject);
      }
      if (active === 0) resolve();
    };
    fill();
  });
}

export async function crawl(start: string, fetcher: Fetcher, options: CrawlOptions = {}): Promise<Crawl> {
  const { maxPages = 100, maxLinks = 400, maxPerHost = 25, maxMinutes = 6, delayMs = 100, onProgress } = options;
  const deadline = Date.now() + maxMinutes * 60_000;
  const pause = () => new Promise((r) => setTimeout(r, delayMs));

  const first = await fetcher(start, { read: HTML });
  if (first.error === 'blocked') throw new AuditError('That address is not on the public internet, so it can’t be audited.');
  if (first.error === 'dns') throw new AuditError('No website was found at that address. Check the spelling.');
  if (first.error === 'timeout') throw new AuditError('The website took too long to answer. Try again later.');
  if (first.error) throw new AuditError('Couldn’t connect to that website.');
  if (REFUSED.has(first.status)) throw new AuditError(`The website refused our automated visit (error ${first.status}).`);
  if (first.status >= 400) throw new AuditError(`That page returned error ${first.status}.`);
  if (!HTML.test(first.contentType)) throw new AuditError('That address is a file, not a web page.');

  const root = normalizeUrl(first.url)!;
  const robotsFile = await fetcher(new URL('/robots.txt', root).href, { read: /text\/plain/ });
  const robots = new Robots(robotsFile.status === 200 ? robotsFile.body : '');
  if (!robots.allows(root)) throw new AuditError('This website’s robots.txt asks automated tools not to visit, so we stopped.');

  const state: Crawl = {
    root, pages: new Map(), results: new Map(), linksTo: new Map(), imagesOn: new Map(),
    sitemap: await readSitemaps(root, robots, fetcher), hitPageLimit: false, linksChecked: 0, unknown: new Set(), skipped: 0, notes: [],
  };

  const queue: string[] = [];
  const queued = new Set<string>([root, start]);
  const files = new Set<string>();
  let disallowed = 0;
  const add = (url: string) => {
    if (queued.has(url) || queued.size > 20_000) return;
    queued.add(url);
    if (new URL(url).pathname.startsWith('/cdn-cgi/')) return;
    if (!robots.allows(url)) disallowed++;
    else if (looksLikeFile(url)) files.add(url);
    else queue.push(url);
  };

  const record = (asked: string, result: FetchResult) => {
    state.results.set(asked, result);
    const url = normalizeUrl(result.url)!;
    if (result.error || result.status >= 400 || !sameSite(url, root) || !result.body || state.pages.has(url)) return;
    queued.add(url);
    const page = readPage(result.body, url, result.robotsHeader);
    state.pages.set(url, page);
    for (const link of page.links) {
      push(state.linksTo, link.url, { page: url, text: link.text });
      if (sameSite(link.url, root)) add(link.url);
      else files.add(link.url);
    }
    for (const image of page.images) {
      push(state.imagesOn, image, url);
      if (!sameSite(image, root) || robots.allows(image)) files.add(image);
    }
  };

  record(start, first);
  state.results.set(root, { ...first, hops: [] });

  // Linked pages come first. Sitemap pages are only added once those run out, so a page limit keeps the important ones.
  // Pages are fetched together but recorded in the order they were found. Otherwise a fast or slow reply would change
  // which pages fit under the limit, and a re-check would report old issues as new.
  let requested = 1;
  let answered = 1;
  const sitemapQueue = [...state.sitemap];
  while (requested < maxPages && Date.now() < deadline) {
    if (!queue.length) for (const url of sitemapQueue.splice(0)) if (sameSite(url, root)) add(url);
    const batch = queue.splice(0, maxPages - requested);
    if (!batch.length) break;
    requested += batch.length;
    const replies = new Map<string, FetchResult>();
    const waiting = [...batch];
    await pool(4, () => (Date.now() < deadline ? waiting.shift() : undefined), async (url) => {
      await pause();
      const get = () => fetcher(url, { read: HTML, follow: (next) => sameSite(next, root) && robots.allows(next) });
      let result = await get();
      // One retry, so a brief hiccup isn't reported as a fault.
      if (result.status >= 500 || result.error === 'network' || result.error === 'timeout') {
        await new Promise((r) => setTimeout(r, delayMs * 10));
        result = await get();
      }
      replies.set(url, result);
      onProgress?.({ stage: 'crawling', pages: ++answered, links: 0 });
    });
    for (const url of batch) {
      const result = replies.get(url);
      if (result) record(url, result);
    }
    queue.unshift(...waiting);
    requested -= waiting.length;
  }
  if (sitemapQueue.length) for (const url of sitemapQueue) if (sameSite(url, root)) add(url);
  state.hitPageLimit = queue.length > 0;
  for (const url of queue) files.add(url);

  const perHost = new Map<string, number>();
  const toCheck: string[] = [];
  for (const url of files) {
    if (state.results.has(url)) continue;
    const host = new URL(url).host;
    const used = perHost.get(host) ?? 0;
    const internal = sameSite(url, root);
    if (toCheck.length >= maxLinks || (!internal && used >= maxPerHost)) {
      state.unknown.add(url);
      continue;
    }
    perHost.set(host, used + 1);
    toCheck.push(url);
  }

  await pool(6, () => toCheck.shift(), async (url) => {
    if (Date.now() > deadline) {
      state.unknown.add(url);
      return;
    }
    await pause();
    let result = await fetcher(url, { method: 'HEAD' });
    if (result.status >= 400 || result.error === 'network') result = await fetcher(url);
    state.results.set(url, result);
    state.linksChecked++;
    onProgress?.({ stage: 'links', pages: state.pages.size, links: state.linksChecked });
  });

  state.skipped = state.unknown.size;
  for (const [url, result] of state.results) if (judge(result, sameSite(url, root)) === 'unknown') state.unknown.add(url);

  if (state.hitPageLimit) state.notes.push(`Stopped after ${requested} pages. Larger sites are only partly checked.`);
  if (disallowed) state.notes.push(`Skipped ${disallowed} ${disallowed === 1 ? 'address' : 'addresses'} that robots.txt asks automated tools not to visit.`);
  if (state.skipped) state.notes.push(`${state.skipped} links were not checked, to keep the audit small.`);
  if ([...state.pages.values()].some((p) => p.needsScript)) {
    state.notes.push('Some pages are drawn by JavaScript. We only read the HTML the server sends, so those results may be incomplete.');
  }
  return state;
}

async function readSitemaps(root: string, robots: Robots, fetcher: Fetcher): Promise<Set<string>> {
  const pages = new Set<string>();
  const queue = robots.sitemaps.length ? [...robots.sitemaps] : ['/sitemap.xml'];
  const seen = new Set<string>();
  while (queue.length && seen.size < 10 && pages.size < 5000) {
    const url = normalizeUrl(queue.shift()!, root);
    if (!url || seen.has(url) || !sameSite(url, root)) continue;
    seen.add(url);
    const file = await fetcher(url, { read: /xml|text\/plain/ });
    if (file.status !== 200 || !file.body) continue;
    const $ = load(file.body, { xml: true });
    $('sitemap > loc').each((_, el) => void queue.push($(el).text().trim()));
    $('url > loc').each((_, el) => {
      const page = normalizeUrl($(el).text().trim(), root);
      if (page && pages.size < 5000) pages.add(page);
    });
  }
  return pages;
}
