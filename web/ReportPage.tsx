import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RULES, type RuleId } from '../shared/rules.ts';
import type { Category, Issue, Report, Severity, Status } from '../shared/types.ts';
import { api, saved } from './api.ts';
import { IssueGroup } from './IssueGroup.tsx';

const CATEGORY: Record<Category, string> = { health: 'Broken things', seo: 'Search results', accessibility: 'Accessibility' };
const RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
type View = 'todo' | 'new' | 'fixed' | 'ignored';
const isTodo = (i: Issue) => i.status === 'open' || i.status === 'in-progress';
const VIEWS: [View, string, (i: Issue) => boolean][] = [
  ['todo', 'To do', isTodo],
  ['new', 'New since last audit', (i) => i.change === 'new' && isTodo(i)],
  ['fixed', 'Fixed', (i) => i.status === 'fixed'],
  ['ignored', 'Ignored', (i) => i.status === 'ignored'],
];

function readKey(id: string): string | null {
  const fromLink = /[#&]key=([\w-]+)/.exec(location.hash)?.[1];
  if (!fromLink) return saved.key(id);
  // Taken out of the address bar, so copying the address shares a view-only link.
  history.replaceState(null, '', location.pathname);
  return fromLink;
}

export function ReportPage({ id }: { id: string }) {
  const keyRef = useRef<string | null | undefined>(undefined);
  if (keyRef.current === undefined) keyRef.current = readKey(id);
  const key = keyRef.current;

  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [view, setView] = useState<View>('todo');
  const [category, setCategory] = useState<Category | 'all'>('all');
  const [query, setQuery] = useState('');

  const refresh = useCallback(async () => {
    try {
      const next = await api.get(id, key);
      setReport(next);
      setError('');
      if (next.canEdit && key) saved.put({ id, url: next.url, key, at: next.createdAt });
    } catch (err) {
      if ((err as { status?: number }).status === 404) { saved.remove(id); setReport(null); }
      setError((err as Error).message);
    }
  }, [id, key]);

  const running = report ? !['done', 'failed'].includes(report.progress.stage) : false;
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    // Quick while an audit runs; slower afterwards, just to pick up teammates' changes.
    const timer = setInterval(() => {
      const typing = document.activeElement instanceof HTMLTextAreaElement;
      if (!document.hidden && !typing) void refresh();
    }, running ? 1500 : 20_000);
    return () => clearInterval(timer);
  }, [refresh, running]);

  useEffect(() => {
    if (report) document.title = `${new URL(report.url).hostname} · Site Auditor`;
  }, [report?.url]);

  const change = useCallback(async (ids: string[], update: { status?: Status; note?: string }) => {
    setReport((r) => r && { ...r, issues: r.issues.map((i) => (ids.includes(i.id) ? { ...i, ...update } : i)) });
    try {
      await api.update(id, key, { ids, ...update });
      setNotice('Saved');
    } catch (err) {
      setNotice(`Not saved. ${(err as Error).message}`);
      void refresh();
    }
  }, [id, key, refresh]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const shown = useMemo(() => {
    const matches = VIEWS.find(([v]) => v === view)![2];
    const text = query.trim().toLowerCase();
    return (report?.issues ?? []).filter((i) => matches(i)
      && (category === 'all' || RULES[i.rule as RuleId].category === category)
      && (!text || `${i.subject} ${i.detail} ${i.note} ${i.pages.join(' ')}`.toLowerCase().includes(text)));
  }, [report, view, category, query]);

  const groups = useMemo(() => {
    const byRule = new Map<RuleId, Issue[]>();
    for (const issue of shown) byRule.set(issue.rule as RuleId, [...(byRule.get(issue.rule as RuleId) ?? []), issue]);
    return [...byRule].sort(([a], [b]) => RANK[RULES[a].severity] - RANK[RULES[b].severity]);
  }, [shown]);

  if (!report) return error ? <p className="error" role="alert">{error}</p> : <p className="muted">Loading report…</p>;

  const host = new URL(report.url).hostname;
  const copy = async (link: string, what: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setNotice(`${what} copied`);
    } catch {
      window.prompt('Copy this link:', link);
    }
  };
  const viewLink = `${location.origin}/r/${id}`;
  const act = async (work: () => Promise<unknown>) => {
    try { await work(); await refresh(); } catch (err) { setNotice((err as Error).message); }
  };
  const remove = async () => {
    if (!window.confirm(`Delete this report for ${host}? Its statuses and notes can’t be recovered.`)) return;
    try {
      await api.remove(id, key);
      saved.remove(id);
      location.assign('/');
    } catch (err) { setNotice((err as Error).message); }
  };

  const todo = report.issues.filter(isTodo);
  const fixed = report.issues.filter((i) => i.status === 'fixed').length;
  const severity = (s: Severity) => todo.filter((i) => RULES[i.rule as RuleId].severity === s).length;
  const { progress, stats } = report;

  return (
    <>
      <div className="head">
        <div>
          <h1>{host}</h1>
          {report.auditedAt && stats && (
            <p className="muted">Last checked {new Date(report.auditedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {stats.pagesChecked} pages read · {stats.linksChecked} other links checked</p>
          )}
        </div>
        <div className="actions">
          {report.canEdit && !running && <button className="primary" onClick={() => act(() => api.recheck(id, key))}>{report.audits ? 'Check again' : 'Try again'}</button>}
          <button onClick={() => copy(viewLink, 'View link')}>Copy view link</button>
          {report.canEdit && <button onClick={() => copy(`${viewLink}#key=${key}`, 'Edit link')}>Copy edit link</button>}
          {report.audits > 0 && <a className="button" href={api.csv(id)}>Download CSV</a>}
        </div>
      </div>

      {running && (
        <div className="progress" role="status">
          <span className="spinner" aria-hidden="true" />
          {progress.stage === 'queued' ? 'Waiting to start…'
            : progress.stage === 'crawling' ? `Reading pages: ${progress.pages} so far`
            : `Checking links: ${progress.links} so far, after reading ${progress.pages} pages`}
        </div>
      )}
      {progress.stage === 'failed' && <p className="error" role="alert">{progress.message}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      {report.audits > 0 && stats && (
        <>
          <dl className="totals">
            <div><dt>Fix first</dt><dd className="high">{severity('high')}</dd></div>
            <div><dt>Worth fixing</dt><dd>{severity('medium')}</dd></div>
            <div><dt>Minor</dt><dd>{severity('low')}</dd></div>
            <div><dt>Fixed</dt><dd className="good">{fixed}</dd></div>
          </dl>
          {(stats.notes.length > 0 || stats.linksUnknown > 0) && (
            <ul className="notes">
              {stats.notes.map((n) => <li key={n}>{n}</li>)}
              {stats.linksUnknown > 0 && <li>{stats.linksUnknown} links couldn’t be judged, for example because the other site blocks automated checks. They aren’t counted as broken.</li>}
            </ul>
          )}

          <div className="filters">
            <div className="tabs" role="group" aria-label="Show issues">
              {VIEWS.filter(([v]) => v !== 'new' || report.audits > 1).map(([v, label, test]) => (
                <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>{label} <span>{report.issues.filter(test).length}</span></button>
              ))}
            </div>
            <label>Type
              <select value={category} onChange={(e) => setCategory(e.target.value as Category | 'all')}>
                <option value="all">All</option>
                {Object.entries(CATEGORY).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="search">Search
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Address, text or note" />
            </label>
          </div>

          {groups.map(([rule, issues]) => (
            <IssueGroup key={`${rule}-${view}`} rule={rule} issues={issues} canEdit={report.canEdit} onChange={change} />
          ))}
          {!groups.length && (
            <p className="empty">{query || category !== 'all' ? 'No issues match these filters.' : view === 'todo' ? 'Nothing left to fix.' : 'Nothing here yet.'}</p>
          )}
        </>
      )}

      {report.canEdit && !running && <p className="danger"><button onClick={remove}>Delete report</button></p>}
      <div className="toast" role="status">{notice && <span>{notice}</span>}</div>
    </>
  );
}
