import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { Report } from '../shared/types.ts';
import { createApp } from '../server/app.ts';
import { Auditor } from '../server/auditor.ts';
import { crawl, type CrawlOptions } from '../server/crawl.ts';
import { findIssues } from '../server/findings.ts';
import { RateLimit } from '../server/limits.ts';
import { mergeAudits } from '../server/recheck.ts';
import { Store } from '../server/store.ts';
import { html, localFetcher, redirect, serve } from './fixture.ts';

const closers: (() => unknown)[] = [];
afterEach(async () => { for (const close of closers.splice(0)) await close(); });

async function site(pages: Parameters<typeof serve>[0]) {
  const s = await serve(pages);
  closers.push(s.close);
  return s;
}
async function audit(origin: string, options: CrawlOptions = {}) {
  const result = await crawl(`${origin}/`, localFetcher, { delayMs: 0, ...options });
  const findings = findIssues(result);
  const of = (rule: string) => findings.filter((f) => f.rule === rule).map((f) => f.subject.replace(origin, ''));
  return { result, findings, of };
}

describe('auditing a site', () => {
  it('reports nothing on a healthy site', async () => {
    const s = await site({
      '/': html('<h1>Home</h1><a href="/about">About</a><img src="/ok.png" alt="Us">', { title: 'Home', description: 'Home page' }),
      '/about': html('<h1>About</h1><a href="/">Home</a>', { title: 'About', description: 'About us' }),
      '/ok.png': (_q, r) => void r.writeHead(200, { 'content-type': 'image/png' }).end('x'),
      '/sitemap.xml': '<urlset><url><loc>{root}/</loc></url><url><loc>{root}/about</loc></url></urlset>',
    });
    expect((await audit(s.origin)).findings).toEqual([]);
  });

  it('finds each planted fault once', async () => {
    const s = await site({
      '/': html(`<h1>Home</h1><a href="/gone">Old offer</a><a href="/gone">again</a><a href="/moved">m</a><a href="/hop1">h</a><a href="/loop">l</a>
        <a href="/twin">t</a><a href="/boom">b</a><img src="/lost.png"><a href="/secret/x">s</a>`, { title: 'Same', description: 'Same text' }),
      '/twin': html('<h1>Twin</h1><img src="/lost.png">', { title: 'Same', description: 'Same text' }),
      '/moved': redirect('/new'), '/new': html('<h1>New</h1>', { title: 'New', description: '' }),
      '/hop1': redirect('/hop2'), '/hop2': redirect('/new'), '/loop': redirect('/loop'),
      '/boom': (_q, r) => void r.writeHead(500).end(),
      '/orphan': html('<p>Hi</p>', { title: '', lang: '' }),
      '/secret/x': html('hidden'),
      '/robots.txt': 'User-agent: *\nDisallow: /secret',
      '/sitemap.xml': '<urlset><url><loc>{root}/</loc></url><url><loc>{root}/orphan</loc></url><url><loc>{root}/dead</loc></url></urlset>',
    });
    const { of, findings, result } = await audit(s.origin);
    expect(of('broken-link').sort()).toEqual(['/boom', '/gone', '/loop']);
    expect(findings.find((f) => f.subject.endsWith('/gone'))).toMatchObject({ detail: 'Page not found (404) · link text “Old offer”', pages: [`${s.origin}/`] });
    expect(of('redirect-link')).toEqual(['/moved']);
    expect(of('redirect-chain')).toEqual(['/hop1']);
    expect(of('broken-image')).toEqual(['/lost.png']);
    expect(findings.find((f) => f.rule === 'alt-missing')!.pages).toHaveLength(2);
    expect(of('title-duplicate')).toEqual(['Same']);
    expect(of('description-duplicate')).toEqual(['Same text']);
    expect(of('description-missing')).toEqual(['/new']);
    expect(of('orphan-page')).toEqual(['/orphan']);
    expect(of('title-missing')).toEqual(['/orphan']);
    expect(of('lang-missing')).toEqual(['/orphan']);
    expect(of('h1-missing')).toEqual(['/orphan']);
    expect(of('sitemap-error')).toEqual(['/dead']);
    expect(of('sitemap-missing').sort()).toEqual(['/new', '/twin']);
    expect(s.hits.filter((h) => h.includes('/secret'))).toEqual([]);
    expect(result.notes.join()).toContain('1 address that robots.txt');
  });

  it('does not call a link broken when the other site just refuses robots', async () => {
    const other = await site({ '/refuses': (_q, r) => void r.writeHead(403).end(), '/noHead': (q, r) => void r.writeHead(q.method === 'HEAD' ? 405 : 200).end() });
    const s = await site({ '/': html(`<h1>x</h1><a href="${other.origin}/refuses">a</a><a href="${other.origin}/noHead">b</a><a href="${other.origin}/404">c</a>`) });
    const { of, result } = await audit(s.origin);
    expect(of('broken-external')).toEqual([`${other.origin}/404`]);
    expect([...result.unknown]).toEqual([`${other.origin}/refuses`]);
  });

  it('stays within its limits', async () => {
    const other = await site({});
    const links = Array.from({ length: 60 }, (_, i) => `<a href="/p${i}">p</a><a href="${other.origin}/${i}">o</a>`).join('');
    const s = await site(Object.fromEntries([['/', html(`<h1>x</h1>${links}`)], ...Array.from({ length: 60 }, (_, i) => [`/p${i}`, html(`<h1>${i}</h1>`)])]));
    const { result } = await audit(s.origin, { maxPages: 10, maxPerHost: 5 });
    expect(result.pages.size).toBe(10);
    expect(result.hitPageLimit).toBe(true);
    expect(result.skipped).toBe(55);
    expect(new Set(other.hits.map((h) => h.split(' ')[1])).size).toBe(5);
  });

  it('reads the same pages each time, however fast they answer', async () => {
    const slow = (text: string) => (_q: unknown, r: import('node:http').ServerResponse) =>
      void setTimeout(() => r.writeHead(200, { 'content-type': 'text/html' }).end(text), Math.random() * 40);
    const pages = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`/p${i}`, slow(html(`<a href="/p${i}/a">a</a><a href="/p${i}/b">b</a>`))]));
    const deep = Object.fromEntries(Object.keys(pages).flatMap((p) => [`${p}/a`, `${p}/b`].map((d) => [d, slow(html('x'))])));
    const s = await site({ '/': html(Object.keys(pages).map((p) => `<a href="${p}">p</a>`).join('')), ...pages, ...deep });
    const seen = async () => [...(await audit(s.origin, { maxPages: 14 })).result.pages.keys()].join();
    const first = await seen();
    expect(first.split(',')).toHaveLength(14);
    for (let i = 0; i < 4; i++) expect(await seen()).toBe(first);
  });

  it('explains sites it cannot audit', async () => {
    const s = await site({ '/': html('x'), '/robots.txt': 'User-agent: *\nDisallow: /' });
    await expect(audit(s.origin)).rejects.toThrow('robots.txt');
    await expect(audit((await site({})).origin)).rejects.toThrow('error 404');
  });
});

describe('checking again', () => {
  it('keeps statuses, spots fixes and reopens false ones', async () => {
    const s = await site({ '/': html('<h1>x</h1><a href="/a">a</a><a href="/b">b</a>') });
    const one = await audit(s.origin);
    const first = mergeAudits([], one.findings, one.result, 'day1');
    expect(first.every((i) => i.change === 'new' && i.status === 'open')).toBe(true);
    const edited = first.map((i) => ({ ...i, status: 'fixed' as const, note: 'done' }));
    s.pages['/'] = html('<h1>x</h1><a href="/b">b</a><a href="/c">c</a>');
    const two = await audit(s.origin);
    const second = mergeAudits(edited, two.findings, two.result, 'day2');
    const by = (path: string) => second.find((i) => i.subject === s.origin + path)!;
    expect(by('/a')).toMatchObject({ change: 'gone', status: 'fixed' });
    expect(by('/b')).toMatchObject({ change: 'same', status: 'open', note: 'done', firstSeen: 'day1' });
    expect(by('/c')).toMatchObject({ change: 'new', firstSeen: 'day2' });
  });

  it('never claims a fix for a page it did not reach this time', async () => {
    const s = await site({ '/': html('<h1>x</h1><a href="/a">a</a><a href="/z">z</a>', { title: 'Home' }), '/a': html('<h1>a</h1>', { title: 'A' }), '/z': html('<h1>z</h1>', { title: '' }) });
    const one = await audit(s.origin);
    const first = mergeAudits([], one.findings, one.result, 'day1');
    const status = async (options: CrawlOptions) => {
      const again = await audit(s.origin, options);
      return mergeAudits(first, again.findings, again.result, 'day2').find((i) => i.rule === 'title-missing');
    };
    expect(await status({ maxPages: 2 })).toMatchObject({ change: 'unchecked', status: 'open' });
    s.pages['/z'] = (_q, r) => void r.writeHead(403).end();
    expect(await status({})).toMatchObject({ change: 'unchecked', status: 'open' });
  });
});

describe('the API', () => {
  async function start(perVisitor = new RateLimit(50, 60_000), perSite = new RateLimit(50, 60_000)) {
    const store = new Store(':memory:');
    const server = createApp({ store, auditor: new Auditor(store, localFetcher, { delayMs: 0 }), perVisitor, perSite }).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    closers.push(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/reports`;
    const call = async (method: string, path = '', body?: unknown, key?: string) => {
      const res = await fetch(base + path, { method, body: body ? JSON.stringify(body) : undefined, headers: { 'content-type': 'application/json', ...(key ? { 'x-edit-key': key } : {}) } });
      return { status: res.status, body: await res.json() as any };
    };
    const finished = async (id: string): Promise<Report> => {
      for (;;) {
        const { body } = await call('GET', `/${id}`);
        if (['done', 'failed'].includes(body.progress.stage)) return body;
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    return { call, finished, base };
  }

  it('audits, shares read-only and saves changes with the edit key', async () => {
    const s = await site({ '/': html('<h1>x</h1><a href="/a">=cmd</a>') });
    const { call, finished, base } = await start();
    const { status, body: { id, editKey } } = await call('POST', '', { url: s.origin });
    expect(status).toBe(201);
    const report = await finished(id);
    expect(report).toMatchObject({ audits: 1, canEdit: false });
    expect(JSON.stringify(report)).not.toContain(editKey);
    const change = { ids: [report.issues[0]!.id], status: 'ignored', note: 'on purpose' };
    for (const key of [undefined, 'wrong']) {
      expect((await call('PATCH', `/${id}/issues`, change, key)).status).toBe(403);
      expect((await call('POST', `/${id}/recheck`, {}, key)).status).toBe(403);
      expect((await call('DELETE', `/${id}`, undefined, key)).status).toBe(403);
    }
    expect((await call('PATCH', `/${id}/issues`, { ids: change.ids, status: 'nonsense' }, editKey)).status).toBe(400);
    expect((await call('PATCH', `/${id}/issues`, change, editKey)).status).toBe(200);
    expect((await call('POST', `/${id}/recheck`, {}, editKey)).status).toBe(202);
    expect(await finished(id)).toMatchObject({ audits: 2, issues: [{ status: 'ignored', note: 'on purpose', change: 'same' }] });
    expect(await (await fetch(`${base}/${id}/export.csv`)).text()).toContain('on purpose');
    expect((await call('DELETE', `/${id}`, undefined, editKey)).status).toBe(200);
    expect((await call('GET', `/${id}`)).status).toBe(404);
  });

  it('limits audits per visitor and per site, and rejects bad addresses', async () => {
    const s = await site({ '/': html('<h1>x</h1>') });
    const a = await start(new RateLimit(1, 60_000));
    expect((await a.call('POST', '', { url: 'not a site' })).status).toBe(400);
    expect((await a.call('POST', '', { url: s.origin })).status).toBe(201);
    expect((await a.call('POST', '', { url: 'other.example' })).body.error).toContain('limit of audits');
    const b = await start(undefined, new RateLimit(1, 60_000));
    await b.call('POST', '', { url: s.origin });
    expect((await b.call('POST', '', { url: s.origin })).body.error).toContain('very recently');
  });
});
