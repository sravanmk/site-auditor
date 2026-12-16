# Site Auditor

Enter a website address and get a list of what's broken, what hurts it in search results, and what makes it hard to use with a screen reader. Then track the fixes: give each issue a status and a note, share the report, and check again to see what has really been fixed.

## What it checks

| Area | Checks |
|---|---|
| **Broken things** | Broken internal and external links, missing images, redirects and redirect chains, insecure files on secure pages, sitemap errors, pages missing from the sitemap, pages nothing links to |
| **Search results** | Missing, repeated or overlong titles, missing or repeated descriptions, missing main heading, noindex, canonical tags pointing elsewhere, missing social sharing tags |
| **Accessibility** | Missing page language, images without alt text, links with no text, form fields without labels, skipped heading levels, pages not set up for phones |

## Run it

Needs Node.js 24 or newer. There is no database to set up.

```bash
npm install
npm run dev
```

Then open http://localhost:4200. Run the tests with `npm test`.

## How it works

1. **Crawl.** It reads `robots.txt` and the sitemap, then follows links on the same site, up to 100 pages. Links to files and other sites are only asked whether they work.
2. **Find.** [`server/findings.ts`](server/findings.ts) turns what the crawl saw into issues. It makes no network requests, so every check is easy to test.
3. **Compare.** Each issue has an ID made from its check and its subject. On a re-check, matching IDs keep their status and note, and missing ones are marked fixed.

Two rules keep the results honest:

- **"Broken" means broken.** Many sites refuse automated visits while working fine for people. Those links are reported as "couldn't be judged", never as broken.
- **"Fixed" means checked.** If a page couldn't be reached this time, its issues stay on the list as "not rechecked".

## Safe to point at strangers' websites

The server fetches whatever address a visitor types, which invites abuse. So:

- **No private addresses.** Only public internet addresses on the standard web ports are allowed, including after every redirect. The check runs inside the connection's own DNS lookup, so a site can't pass the check and then switch to a private address (DNS rebinding).
- **No flooding.** Each visitor can start 5 audits an hour, each site can be audited twice in 10 minutes, and one audit sends at most 25 checks to any other site.
- **No memory bombs.** Pages are cut off at 3 MB after decompression, and an audit stops after about 6 minutes.

## Sharing

There are no accounts. Every report has an unguessable **view link** and a separate **edit link**. Only a hash of the edit key is stored on the server, so a lost edit link can't be recovered. Reports are deleted 90 days after their last audit.

## Limits

- It reads the HTML the server sends and doesn't run JavaScript. Pages drawn entirely in the browser are flagged, because their results may be incomplete.
- The accessibility checks catch common code mistakes. They can't judge colour contrast, keyboard use or whether alt text makes sense.

## Hosting

Run `npm ci && npm run build`, then `npm start`. Use one server instance with a persistent disk, set `DATA_DIR` to a folder on that disk, and set `TRUST_PROXY=1` if the host puts a proxy in front (most do). Without `TRUST_PROXY`, all visitors share one rate limit. See [`.env.example`](.env.example) for every setting.

## Built with

TypeScript, Node.js, Express, SQLite, React, Vite, Cheerio and Vitest.

## License

[MIT](LICENSE)
