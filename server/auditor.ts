import { AuditError, crawl, type CrawlOptions } from './crawl.ts';
import { findIssues } from './findings.ts';
import type { Fetcher } from './net.ts';
import { mergeAudits } from './recheck.ts';
import type { Store } from './store.ts';

/** Runs a few audits at a time and makes the rest wait their turn. */
export class Auditor {
  private waiting: { id: string; url: string }[] = [];
  private running = new Set<string>();

  constructor(private store: Store, private fetcher: Fetcher, private options: CrawlOptions = {}, private atOnce = 2, private maxWaiting = 20) {}

  get full() { return this.waiting.length >= this.maxWaiting; }
  isBusy(id: string) { return this.running.has(id) || this.waiting.some((job) => job.id === id); }

  start(id: string, url: string) {
    this.store.setProgress(id, { stage: 'queued', pages: 0, links: 0 });
    this.waiting.push({ id, url });
    this.next();
  }

  private next() {
    while (this.running.size < this.atOnce && this.waiting.length) {
      const job = this.waiting.shift()!;
      this.running.add(job.id);
      void this.run(job.id, job.url).finally(() => { this.running.delete(job.id); this.next(); });
    }
  }

  private async run(id: string, url: string) {
    let saved = 0;
    this.store.setProgress(id, { stage: 'crawling', pages: 0, links: 0 });
    try {
      const result = await crawl(url, this.fetcher, {
        ...this.options,
        onProgress: (progress) => {
          if (Date.now() - saved < 500) return;
          saved = Date.now();
          this.store.setProgress(id, progress);
        },
      });
      const now = new Date().toISOString();
      const findings = findIssues(result);
      this.store.finish(id, {
        pagesChecked: result.pages.size, linksChecked: result.linksChecked, linksUnknown: result.unknown.size - result.skipped,
        hitPageLimit: result.hitPageLimit, sitemapUrls: result.sitemap.size, notes: result.notes,
      }, now, (previous) => mergeAudits(previous, findings, result, now));
    } catch (err) {
      if (!(err instanceof AuditError)) console.error('audit failed', id, err);
      const message = err instanceof AuditError ? err.message : 'Something went wrong on our side. Try again.';
      this.store.setProgress(id, { stage: 'failed', pages: 0, links: 0, message });
    }
  }
}
