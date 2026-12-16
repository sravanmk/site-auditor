import { RULES, type RuleId } from '../shared/rules.ts';
import type { Finding } from '../shared/types.ts';
import { judge, type Crawl } from './crawl.ts';
import type { FetchResult } from './net.ts';
import type { Page } from './page.ts';
import { sameSite } from './urls.ts';

const MAX_PLACES = 200;
const unique = (list: string[]) => [...new Set(list)].slice(0, MAX_PLACES);
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function problem(result: FetchResult): string {
  if (result.error === 'loop') return 'Redirects in a loop';
  if (result.error === 'dns') return 'That website no longer exists';
  if (result.status === 404) return 'Page not found (404)';
  if (result.status === 410) return 'Page removed (410)';
  return `Server error (${result.status})`;
}

/** Turns what the crawl saw into a list of things to fix. Makes no network requests. */
export function findIssues(crawl: Crawl): Finding[] {
  const findings: Finding[] = [];
  const add = (rule: RuleId, subject: string, detail: string, pages: string[]) =>
    findings.push({ rule, subject, detail, pages: unique(pages) });
  const pages = [...crawl.pages.values()];

  for (const [url, places] of crawl.linksTo) {
    const result = crawl.results.get(url);
    if (!result) continue;
    const internal = sameSite(url, crawl.root);
    const on = places.map((p) => p.page);
    const text = places.find((p) => p.text)?.text;
    if (judge(result, internal) === 'broken') {
      add(internal ? 'broken-link' : 'broken-external', url, problem(result) + (text ? ` · link text “${text}”` : ''), on);
    } else if (internal && !result.error && result.hops.length) {
      if (result.hops.length > 1) add('redirect-chain', url, `${result.hops.length} redirects before ${result.url}`, on);
      else add('redirect-link', url, `Goes to ${result.url}`, on);
    }
  }

  for (const [url, on] of crawl.imagesOn) {
    const result = crawl.results.get(url);
    if (result && judge(result, sameSite(url, crawl.root)) === 'broken') add('broken-image', url, problem(result), on);
  }

  for (const url of crawl.sitemap) {
    const result = crawl.results.get(url);
    if (!result) continue;
    if (judge(result, true) === 'broken') add('sitemap-error', url, problem(result), [url]);
    else if (!result.error && result.hops.length) add('sitemap-error', url, `Redirects to ${result.url}`, [url]);
  }

  // A page also counts as linked when the link reaches it through a redirect.
  const linked = new Set<string>();
  for (const [url, places] of crawl.linksTo) {
    const final = crawl.results.get(url)?.url ?? url;
    if (places.some((p) => p.page !== final)) linked.add(url).add(final);
  }

  for (const page of pages) {
    const here = (rule: RuleId, detail: string) => add(rule, page.url, detail, [page.url]);
    const findable = !page.noindex && (!page.canonical || page.canonical === page.url);

    if (crawl.sitemap.size && findable && !crawl.sitemap.has(page.url)) here('sitemap-missing', 'Not listed in the sitemap');
    if (!crawl.hitPageLimit && crawl.sitemap.has(page.url) && !linked.has(page.url) && page.url !== crawl.root) {
      here('orphan-page', 'Found only in the sitemap');
    }

    if (page.noindex) here('noindex', 'Marked noindex');
    else {
      if (!page.title) here('title-missing', 'No <title> text');
      else if (page.title.length > 65) here('title-long', `${page.title.length} characters: “${page.title.slice(0, 120)}”`);
      if (!page.description) here('description-missing', 'No meta description');
      if (page.canonical && page.canonical !== page.url) here('canonical-elsewhere', `Credits ${page.canonical}`);
      if (!page.social) here('social-missing', 'Needs og:title and og:image');
    }
    if (!page.h1s && !page.needsScript) here('h1-missing', 'No <h1> with text');

    if (!page.lang) here('lang-missing', 'No lang on <html>');
    if (!page.viewport) here('viewport-missing', 'No viewport tag');
    if (page.headingSkips.length) here('heading-skip', page.headingSkips.slice(0, 3).join('; '));
    if (page.unlabelled.length) here('input-unlabelled', `${count(page.unlabelled.length, 'field')}: ${page.unlabelled.slice(0, 6).join(', ')}`);
  }

  // The same logo, icon or script usually sits on every page. It needs one fix, so it is one issue rather than one per page.
  bySubject(pages, (p) => p.insecure).forEach((on, file) => add('mixed-content', file, 'Loaded over http://', on));
  bySubject(pages, (p) => p.imagesWithoutAlt).forEach((on, image) => add('alt-missing', image, 'No alt attribute', on));
  bySubject(pages, (p) => p.emptyLinks).forEach((on, target) => add('link-empty', target, 'Link has no text', on));

  const searchable = pages.filter((p) => !p.noindex && (!p.canonical || p.canonical === p.url));
  bySubject(searchable, (p) => (p.title ? [p.title] : [])).forEach((on, title) => {
    if (on.length > 1) add('title-duplicate', title, `Used on ${count(on.length, 'page')}`, on);
  });
  bySubject(searchable, (p) => (p.description ? [p.description] : [])).forEach((on, text) => {
    if (on.length > 1) add('description-duplicate', text, `Used on ${count(on.length, 'page')}`, on);
  });

  const order = Object.keys(RULES);
  return findings.sort((a, b) => order.indexOf(a.rule) - order.indexOf(b.rule) || b.pages.length - a.pages.length);
}

function bySubject(pages: Page[], subjects: (page: Page) => string[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const page of pages) for (const s of subjects(page)) map.set(s, [...(map.get(s) ?? []), page.url]);
  return map;
}
