# Site Auditor: rules for Claude

## What this is
A public web app that audits any website (site health, SEO, accessibility) and tracks the fixes. My own project; I am the owner and developer. State: version 1 built, not deployed. This repo is public: never put secrets, personal data or client material in it.

## Stack and how to run
- Stack: TypeScript, Node >= 24 (uses the built-in `node:sqlite`), Express, React + Vite, Cheerio, Vitest.
- Run: `npm run dev` (builds the pages, then serves everything on http://localhost:4200).
- Test: `npm test`; type-check: `npm run check`.
- Build / deploy: `npm run build`, then `npm start`; not deployed.

## Where things live
- `server/net.ts` safe fetching, `crawl.ts` crawler, `page.ts` HTML reader, `findings.ts` checks, `recheck.ts` old-versus-new comparison, `app.ts` API and limits, `store.ts` database.
- `shared/rules.ts` the wording, severity and area of every check. `web/` the pages. `tests/` runs against small local websites.
- Data: `data/audits.db` (git-ignored). Secrets: none on the server; each report's edit key is stored only as a hash.
- Vault notes: none yet.

## Rules for this project
- Every outgoing request goes through the fetcher from `server/net.ts`. A plain `fetch` would let strangers reach private machines.
- Never report a link as broken, or an issue as fixed, unless this audit really checked it.
- Renaming a rule ID or changing what its `subject` holds breaks matching with existing reports, so statuses and notes would be lost.
- Run only one server instance: the queue and rate limits are kept in memory.

## Open questions
- Where will it be hosted?
- Should "unwanted words" (old brand names, old phone numbers) be the next check?
