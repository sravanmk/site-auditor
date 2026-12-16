import { describe, expect, it } from 'vitest';
import { csvCell } from '../server/app.ts';
import { RateLimit, visitorKey } from '../server/limits.ts';
import { readPage } from '../server/page.ts';
import { Robots } from '../server/robots.ts';
import { normalizeUrl, parseSiteUrl, sameSite } from '../server/urls.ts';
import { html } from './fixture.ts';

describe('addresses', () => {
  it('reads what people type', () => {
    expect(parseSiteUrl(' example.com ')).toBe('https://example.com/');
    expect(parseSiteUrl('http://example.com/shop')).toBe('http://example.com/shop');
    for (const bad of ['', 'hello', 'ftp://example.com', 'javascript:alert(1)', 'mailto:a@b.com']) expect(parseSiteUrl(bad)).toBeNull();
  });
  it('gives each page one spelling', () => {
    expect(normalizeUrl('/a?utm_source=x&id=2#top', 'https://EXAMPLE.com/b')).toBe('https://example.com/a?id=2');
    expect(normalizeUrl('tel:123', 'https://example.com')).toBeNull();
    expect(sameSite('https://www.a.com/', 'http://a.com/x')).toBe(true);
    expect(sameSite('https://shop.a.com/', 'https://a.com/')).toBe(false);
  });
});

describe('robots.txt', () => {
  it('lets the longest rule win and prefers a group that names us', () => {
    const robots = new Robots('User-agent: *\nDisallow: /private\nAllow: /private/open\nDisallow: /*.php$\nSitemap: https://a.com/s.xml');
    expect(robots.allows('https://a.com/private/x')).toBe(false);
    expect(robots.allows('https://a.com/private/open')).toBe(true);
    expect(robots.allows('https://a.com/a.php')).toBe(false);
    expect(robots.allows('https://a.com/a.php?x=1')).toBe(true);
    expect(robots.sitemaps).toEqual(['https://a.com/s.xml']);
    expect(new Robots('User-agent: *\nDisallow: /\n\nUser-agent: SiteAuditor\nDisallow: /x').allows('https://a.com/y')).toBe(true);
    expect(new Robots('User-agent: *\nDisallow:').allows('https://a.com/y')).toBe(true);
  });
  it('is not slowed down by a hostile pattern', () => {
    const robots = new Robots(`User-agent: *\nDisallow: /${'a*'.repeat(500)}b$`);
    const started = Date.now();
    robots.allows(`https://a.com/${'a'.repeat(5000)}`);
    expect(Date.now() - started).toBeLessThan(200);
  });
});

describe('reading a page', () => {
  const read = (body: string, options = {}) => readPage(html(body, options), 'https://a.com/');
  it('accepts every way of naming a link, image or field', () => {
    const page = read(`<h1>Hi</h1><a href="/a"><img src="i.png" alt="Home"></a><a href="/b" aria-label="B"></a><a href="/c"><svg><title>C</title></svg></a>
      <img src="d.png" alt=""><img src="e.png" role="presentation"><label>Name <input name="n"></label><label for="m">Mail</label><input id="m">
      <span id="p">Phone</span><input aria-labelledby="p"><input type="hidden"><input type="submit">`);
    expect([page.emptyLinks, page.imagesWithoutAlt, page.unlabelled]).toEqual([[], [], []]);
  });
  it('spots the ones with no name', () => {
    const page = read('<a href="/x"><i></i></a><img src="y.png"><input name="q"><h2>A</h2><h4>B</h4>');
    expect(page.emptyLinks).toEqual(['https://a.com/x']);
    expect(page.imagesWithoutAlt).toEqual(['https://a.com/y.png']);
    expect(page.unlabelled).toEqual(['q']);
    expect(page.headingSkips).toEqual(['h2 to h4: “B”']);
    expect(page.h1s).toBe(0);
  });
  it('resolves links against <base> and flags insecure files', () => {
    const page = read('<a href="z">z</a><script src="http://cdn.com/a.js"></script>', { head: '<base href="/deep/">' });
    expect(page.links[0]!.url).toBe('https://a.com/deep/z');
    expect(page.insecure).toEqual(['http://cdn.com/a.js']);
  });
});

describe('limits and export', () => {
  it('counts events in a moving window', () => {
    let now = 0;
    const limit = new RateLimit(2, 600_000, () => now);
    limit.use('a'); limit.use('a');
    expect(limit.wait('a')).toBe(10);
    expect(limit.wait('b')).toBe(0);
    now = 600_001;
    expect(limit.wait('a')).toBe(0);
  });
  it('treats one IPv6 network as one visitor', () => {
    expect(visitorKey('2001:db8:1:2:3:4:5:6')).toBe(visitorKey('2001:db8:1:2::9'));
    expect(visitorKey('2001:db8:1:2::9')).not.toBe(visitorKey('2001:db8:1:3::9'));
    expect(visitorKey('::ffff:1.2.3.4')).toBe('::ffff:1.2.3.4');
  });
  it('stops spreadsheet formulas', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('plain')).toBe('"plain"');
  });
});
