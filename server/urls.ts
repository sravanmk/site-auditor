const TRACKING = /^(utm_\w+|gclid|fbclid|msclkid|mc_[ce]id)$/i;

/** One spelling per page, so the same page is never crawled twice. Returns null for mailto:, tel: and so on. */
export function normalizeUrl(href: string, base?: string): string | null {
  let url: URL;
  try {
    url = new URL(href.trim(), base);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  url.hash = '';
  url.username = '';
  url.password = '';
  for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
  return url.href;
}

/** What someone types in the box: "example.com" becomes "https://example.com/". */
export function parseSiteUrl(input: string): string | null {
  const text = input.trim();
  // An @ before the path means an email address, or a login hidden in the address.
  if (!text || text.length > 2000 || /^([a-z]+:\/\/)?[^/?#]*@/i.test(text)) return null;
  const url = normalizeUrl(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  if (!url) return null;
  const host = new URL(url).hostname;
  return host.includes('.') || host === 'localhost' ? url : null;
}

const bareHost = (url: string) => new URL(url).host.replace(/^www\./, '');

/** www.example.com and example.com count as one site; shop.example.com is a different one. */
export const sameSite = (a: string, b: string) => bareHost(a) === bareHost(b);

const ASSET = /\.(pdf|zip|docx?|xlsx?|pptx?|csv|jpe?g|png|gif|webp|avif|svg|ico|mp[34]|mov|webm|css|js|json|xml|txt|woff2?|dmg|exe)$/i;
export const looksLikeFile = (url: string) => ASSET.test(new URL(url).pathname);
