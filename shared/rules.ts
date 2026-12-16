import type { Rule } from './types.ts';

export const RULES = {
  'broken-link': {
    title: 'Broken internal links', category: 'health', severity: 'high',
    why: 'Visitors who click these reach an error page, and search engines waste time on them.',
    fix: 'Correct the address, or redirect the old one to the right page.',
  },
  'broken-external': {
    title: 'Broken links to other sites', category: 'health', severity: 'medium',
    why: 'The page you are sending people to no longer exists.',
    fix: 'Link to the new address or remove the link.',
  },
  'broken-image': {
    title: 'Images that fail to load', category: 'health', severity: 'high',
    why: 'Visitors see a gap or a broken-image icon.',
    fix: 'Upload the image again or correct its address.',
  },
  'redirect-link': {
    title: 'Internal links that redirect', category: 'health', severity: 'low',
    why: 'Each redirect makes visitors wait for an extra request.',
    fix: 'Link straight to the final address.',
  },
  'redirect-chain': {
    title: 'Redirects that lead to more redirects', category: 'health', severity: 'medium',
    why: 'Several hops slow the page down, and some crawlers give up part-way.',
    fix: 'Point the first address directly at the last one.',
  },
  'mixed-content': {
    title: 'Insecure files on secure pages', category: 'health', severity: 'medium',
    why: 'Browsers block or warn about http:// files on an https:// page.',
    fix: 'Load the file over https://.',
  },
  'sitemap-error': {
    title: 'Sitemap lists pages that do not work', category: 'health', severity: 'medium',
    why: 'The sitemap tells search engines to visit pages that fail or redirect.',
    fix: 'List only working, final addresses in the sitemap.',
  },
  'sitemap-missing': {
    title: 'Pages missing from the sitemap', category: 'health', severity: 'low',
    why: 'Search engines may take longer to find these pages.',
    fix: 'Add the page to the sitemap, or mark it noindex if it should stay hidden.',
  },
  'orphan-page': {
    title: 'Pages nothing links to', category: 'health', severity: 'medium',
    why: 'The page is in the sitemap, but visitors have no way to reach it.',
    fix: 'Link to it from a relevant page, or retire it.',
  },
  'title-missing': {
    title: 'Missing page titles', category: 'seo', severity: 'high',
    why: 'The title is the headline in search results and the browser tab.',
    fix: 'Give the page a short, specific <title>.',
  },
  'title-duplicate': {
    title: 'Same title on several pages', category: 'seo', severity: 'medium',
    why: 'People and search engines cannot tell the pages apart.',
    fix: 'Write a title that says what is different about each page.',
  },
  'title-long': {
    title: 'Titles likely to be cut off', category: 'seo', severity: 'low',
    why: 'Search results usually cut titles after about 60 characters.',
    fix: 'Put the important words first and shorten the rest.',
  },
  'description-missing': {
    title: 'Missing descriptions', category: 'seo', severity: 'medium',
    why: 'Without one, search engines pick their own text for the result.',
    fix: 'Add a meta description of one or two sentences.',
  },
  'description-duplicate': {
    title: 'Same description on several pages', category: 'seo', severity: 'low',
    why: 'Search results for different pages look identical.',
    fix: 'Describe what is on each particular page.',
  },
  'h1-missing': {
    title: 'Pages without a main heading', category: 'seo', severity: 'medium',
    why: 'The main heading tells readers and search engines what the page is about.',
    fix: 'Add one <h1> near the top of the page.',
  },
  noindex: {
    title: 'Pages hidden from search engines', category: 'seo', severity: 'low',
    why: 'These pages ask not to appear in search results. That may be deliberate.',
    fix: 'Remove noindex if the page should be findable; otherwise ignore this.',
  },
  'canonical-elsewhere': {
    title: 'Pages that credit a different address', category: 'seo', severity: 'low',
    why: 'The canonical tag asks search engines to list another address instead of this one.',
    fix: 'Check that the canonical address is the one you want listed.',
  },
  'social-missing': {
    title: 'Missing social sharing tags', category: 'seo', severity: 'low',
    why: 'Links shared in chat or social apps show no proper title or picture.',
    fix: 'Add og:title and og:image tags.',
  },
  'lang-missing': {
    title: 'Page language not set', category: 'accessibility', severity: 'medium',
    why: 'Screen readers use it to choose the right pronunciation.',
    fix: 'Add a lang attribute, such as <html lang="en">.',
  },
  'alt-missing': {
    title: 'Images without alt text', category: 'accessibility', severity: 'medium',
    why: 'People using a screen reader are not told what the image shows.',
    fix: 'Describe the image in alt text, or use alt="" if it is only decoration.',
  },
  'link-empty': {
    title: 'Links with no readable text', category: 'accessibility', severity: 'medium',
    why: 'A screen reader says only "link", with no clue where it goes.',
    fix: 'Add text, an aria-label, or alt text on the image inside the link.',
  },
  'input-unlabelled': {
    title: 'Form fields without a label', category: 'accessibility', severity: 'high',
    why: 'People using a screen reader cannot tell what to type.',
    fix: 'Connect a <label> to the field, or add an aria-label.',
  },
  'viewport-missing': {
    title: 'Pages not set up for phones', category: 'accessibility', severity: 'high',
    why: 'Phones shrink the whole page, so the text is too small to read.',
    fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.',
  },
  'heading-skip': {
    title: 'Headings that skip a level', category: 'accessibility', severity: 'low',
    why: 'Screen-reader users jump between headings, and a gap suggests missing content.',
    fix: 'Go down one level at a time, such as h2 to h3.',
  },
} as const satisfies Record<string, Rule>;

export type RuleId = keyof typeof RULES;
