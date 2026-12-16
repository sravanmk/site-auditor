import { createHash } from 'node:crypto';
import type { Finding, Issue } from '../shared/types.ts';
import { judge, type Crawl } from './crawl.ts';

export const issueId = (f: Pick<Finding, 'rule' | 'subject'>) =>
  createHash('sha256').update(`${f.rule}\n${f.subject}`).digest('hex').slice(0, 16);

/** What this audit can vouch for: an issue is only "gone" if we really looked again. */
export function wasRechecked(issue: Finding, crawl: Crawl): boolean {
  if (crawl.unknown.has(issue.subject)) return false;
  return issue.pages.every((page) => {
    if (crawl.unknown.has(page)) return false;
    if (!crawl.hitPageLimit || crawl.pages.has(page)) return true;
    // Past the page limit we only asked whether the address works, without reading the page.
    const result = crawl.results.get(page);
    return result !== undefined && judge(result, true) === 'broken';
  });
}

/** Combines a new audit with the last one, keeping the team's statuses and notes. */
export function mergeAudits(previous: Issue[], findings: Finding[], crawl: Crawl, now: string): Issue[] {
  const old = new Map(previous.map((issue) => [issue.id, issue]));
  const merged: Issue[] = findings.map((finding) => {
    const id = issueId(finding);
    const before = old.get(id);
    old.delete(id);
    if (!before) return { ...finding, id, status: 'open', note: '', change: 'new', firstSeen: now };
    // Marked fixed, yet still there: put it back on the list.
    const status = before.status === 'fixed' ? 'open' : before.status;
    const change = before.change === 'gone' ? 'new' : 'same';
    return { ...finding, id, status, note: before.note, change, firstSeen: before.firstSeen };
  });
  for (const issue of old.values()) {
    const change = issue.change === 'gone' || wasRechecked(issue, crawl) ? 'gone' : 'unchecked';
    merged.push({ ...issue, change, status: change === 'gone' && issue.status !== 'ignored' ? 'fixed' : issue.status });
  }
  return merged;
}
