import * as cheerio from 'cheerio';
import { normalizeUrl } from './urls.ts';

export interface Page {
  url: string;
  title: string;
  description: string;
  h1s: number;
  headingSkips: string[];
  lang: string;
  viewport: boolean;
  canonical: string | null;
  social: boolean;
  noindex: boolean;
  links: { url: string; text: string }[];
  images: string[];
  imagesWithoutAlt: string[];
  emptyLinks: string[];
  unlabelled: string[];
  insecure: string[];
  /** Almost no text but plenty of script: the content is probably drawn by JavaScript. */
  needsScript: boolean;
}

const tidy = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

export function readPage(html: string, url: string, robotsHeader = ''): Page {
  const $ = cheerio.load(html);
  const base = normalizeUrl($('base[href]').attr('href') ?? '', url) ?? url;
  const resolve = (href: string | undefined) => (href?.trim() ? normalizeUrl(href, base) : null);
  const meta = (name: string) => tidy($(`meta[name="${name}" i]`).attr('content'));
  const hidden = (el: Parameters<typeof $>[0]) => $(el).closest('[aria-hidden="true"], [hidden], template, noscript').length > 0;
  const labelledBy = (el: Parameters<typeof $>[0]) => tidy(
    ($(el).attr('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
      .map((id) => $('[id]').filter((_, node) => $(node).attr('id') === id).text()).join(' '),
  );
  const ariaName = (el: Parameters<typeof $>[0]) => tidy($(el).attr('aria-label')) || labelledBy(el) || tidy($(el).attr('title'));

  const links: Page['links'] = [];
  const emptyLinks: string[] = [];
  $('a[href]').each((_, el) => {
    const target = resolve($(el).attr('href'));
    const text = tidy($(el).text());
    const name = text || ariaName(el)
      || tidy($(el).find('img[alt], [aria-label], svg title').map((_, n) => $(n).attr('alt') ?? $(n).attr('aria-label') ?? $(n).text()).get().join(' '));
    if (target && links.length < 2000) links.push({ url: target, text: name.slice(0, 80) });
    if (!name && !hidden(el)) emptyLinks.push(target ?? tidy($(el).attr('href')));
  });

  const images: string[] = [];
  const imagesWithoutAlt: string[] = [];
  $('img').each((_, el) => {
    const src = resolve($(el).attr('src'));
    if (src) images.push(src);
    const decorative = ['presentation', 'none'].includes($(el).attr('role') ?? '');
    if ($(el).attr('alt') === undefined && !ariaName(el) && !decorative && !hidden(el)) {
      imagesWithoutAlt.push(src ?? '(image with no web address)');
    }
  });

  const headingSkips: string[] = [];
  let previous = 0;
  $('h1, h2, h3, h4, h5, h6').each((_, el) => {
    const level = Number(el.tagName[1]);
    if (previous && level > previous + 1) headingSkips.push(`h${previous} to h${level}: “${tidy($(el).text()).slice(0, 60)}”`);
    previous = level;
  });

  const labelTargets = new Set($('label[for]').map((_, el) => $(el).attr('for')).get());
  const unlabelled: string[] = [];
  $('input, select, textarea').each((_, el) => {
    const type = ($(el).attr('type') ?? '').toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'image'].includes(type) || hidden(el)) return;
    const id = $(el).attr('id');
    if (ariaName(el) || (id && labelTargets.has(id)) || $(el).closest('label').length) return;
    unlabelled.push($(el).attr('name') || $(el).attr('placeholder') || id || type || el.tagName);
  });

  const insecure = url.startsWith('https:')
    ? $('img[src], script[src], iframe[src], source[src], video[src], audio[src], link[rel~="stylesheet"][href]')
        .map((_, el) => resolve($(el).attr('src') ?? $(el).attr('href'))).get().filter((u) => u.startsWith('http:'))
    : [];

  const scripts = $('script[src]').length;
  const body = $('body').clone();
  body.find('script, style, noscript, template').remove();

  return {
    url,
    title: tidy($('head title').first().text()),
    description: meta('description'),
    h1s: $('h1').filter((_, el) => Boolean(tidy($(el).text()) || $(el).find('img[alt]').attr('alt'))).length,
    headingSkips,
    lang: tidy($('html').attr('lang')),
    viewport: meta('viewport') !== '',
    canonical: resolve($('link[rel~="canonical" i]').attr('href')),
    social: Boolean($('meta[property="og:title"]').attr('content') && $('meta[property="og:image"]').attr('content')),
    noindex: /\b(noindex|none)\b/i.test(`${meta('robots')} ${robotsHeader}`),
    links,
    images: [...new Set(images)],
    imagesWithoutAlt: [...new Set(imagesWithoutAlt)],
    emptyLinks: [...new Set(emptyLinks)],
    unlabelled: [...new Set(unlabelled)],
    insecure: [...new Set(insecure)],
    needsScript: scripts > 0 && tidy(body.text()).length < 60,
  };
}
