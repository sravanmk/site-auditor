export type Severity = 'high' | 'medium' | 'low';
export type Category = 'health' | 'seo' | 'accessibility';
export type Status = 'open' | 'in-progress' | 'fixed' | 'ignored';
export const STATUSES: Status[] = ['open', 'in-progress', 'fixed', 'ignored'];

/** What a check reports. `subject` is the thing that is wrong; `pages` is where it shows up. */
export interface Finding {
  rule: string;
  subject: string;
  detail: string;
  pages: string[];
}

export interface Issue extends Finding {
  /** Stable across audits: derived from rule + subject, so a re-check can match old with new. */
  id: string;
  status: Status;
  note: string;
  /** new: first seen in the latest audit. gone: no longer found. unchecked: its page wasn't reached this time. */
  change: 'new' | 'same' | 'gone' | 'unchecked';
  firstSeen: string;
}

export interface Rule {
  title: string;
  category: Category;
  severity: Severity;
  why: string;
  fix: string;
}

export interface AuditStats {
  pagesChecked: number;
  linksChecked: number;
  /** Links whose site refused automated checks, so we can't say if they work. */
  linksUnknown: number;
  /** True when the page cap stopped the crawl before every page was seen. */
  hitPageLimit: boolean;
  sitemapUrls: number;
  notes: string[];
}

export interface Progress {
  stage: 'queued' | 'crawling' | 'links' | 'done' | 'failed';
  pages: number;
  links: number;
  message?: string;
}

export interface Report {
  id: string;
  url: string;
  createdAt: string;
  auditedAt: string | null;
  audits: number;
  progress: Progress;
  stats: AuditStats | null;
  issues: Issue[];
  canEdit: boolean;
}
