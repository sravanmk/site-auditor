import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createFetcher } from '../server/net.ts';

type Reply = string | ((req: IncomingMessage, res: ServerResponse) => void);

/** A small website on this machine. Pages are served as HTML; anything unknown is a 404. */
export async function serve(pages: Record<string, Reply>) {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    const path = req.url!;
    hits.push(`${req.method} ${path}`);
    const page = pages[path];
    if (page === undefined) return void res.writeHead(404).end('not found');
    if (typeof page === 'function') return page(req, res);
    const type = path.endsWith('.txt') ? 'text/plain' : path.endsWith('.xml') ? 'application/xml' : 'text/html; charset=utf-8';
    res.writeHead(200, { 'content-type': type }).end(page.replaceAll('{root}', origin));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, hits, pages, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }) };
}

export const redirect = (to: string, status = 301): Reply => (_req, res) => void res.writeHead(status, { location: to }).end();

export const localFetcher = createFetcher({ allowAddress: (ip) => ip === '127.0.0.1', anyPort: true, timeoutMs: 1500 });

export const html = (body: string, { head = '', lang = ' lang="en"', title = 'A page', description = 'About this page' } = {}) =>
  `<!doctype html><html${lang}><head>${title && `<title>${title}</title>`}${description && `<meta name="description" content="${description}">`}
  <meta name="viewport" content="width=device-width"><meta property="og:title" content="x"><meta property="og:image" content="/x.png">${head}</head><body>${body}</body></html>`;
