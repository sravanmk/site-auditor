import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { RULES, type RuleId } from '../shared/rules.ts';
import { STATUSES, type Report, type Status } from '../shared/types.ts';
import type { Auditor } from './auditor.ts';
import { RateLimit, visitorKey } from './limits.ts';
import type { Store } from './store.ts';
import { parseSiteUrl } from './urls.ts';

export interface AppOptions {
  store: Store;
  auditor: Auditor;
  /** How many proxies sit in front of the app. Needed to see each visitor's real address. */
  trustProxy?: number;
  perVisitor?: RateLimit;
  perSite?: RateLimit;
  webRoot?: string;
}

export function createApp({ store, auditor, trustProxy = 0, webRoot = resolve('dist'),
  perVisitor = new RateLimit(5, 3_600_000), perSite = new RateLimit(2, 600_000) }: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);
  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      // Report addresses are secret links, so they are never passed on to the sites we link to.
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
    });
    next();
  });
  app.use(express.json({ limit: '200kb' }));

  const key = (req: Request) => req.get('x-edit-key');
  const load = (req: Request, res: Response): Report | null => {
    const id = String(req.params.id);
    const report = store.get(id, store.canEdit(id, key(req)));
    if (!report) res.status(404).json({ error: 'This report doesn’t exist or has been deleted.' });
    return report;
  };
  const loadForEdit = (req: Request, res: Response): Report | null => {
    const report = load(req, res);
    if (report && !report.canEdit) {
      res.status(403).json({ error: 'You need the edit link to change this report.' });
      return null;
    }
    return report;
  };

  /** Sends the reason and returns false when another audit can't start now. */
  const allowAudit = (req: Request, res: Response, url: string): boolean => {
    const visitor = visitorKey(req.ip);
    const site = new URL(url).hostname.replace(/^www\./, '');
    const mine = perVisitor.wait(visitor);
    const theirs = perSite.wait(site);
    let error = '';
    if (mine) error = `You’ve reached the limit of audits for now. Try again in ${mine} min.`;
    else if (theirs) error = `${site} was audited very recently. Try again in ${theirs} min, so we don’t overload it.`;
    else if (auditor.full) error = 'Too many audits are waiting. Try again in a few minutes.';
    if (error) {
      res.status(429).json({ error });
      return false;
    }
    perVisitor.use(visitor);
    perSite.use(site);
    return true;
  };

  app.get('/healthz', (_req, res) => void res.json({ ok: true }));

  app.post('/api/reports', (req, res) => {
    const url = typeof req.body?.url === 'string' ? parseSiteUrl(req.body.url) : null;
    if (!url) return void res.status(400).json({ error: 'Enter a website address, such as example.com.' });
    if (!allowAudit(req, res, url)) return;
    const created = store.create(url);
    auditor.start(created.id, url);
    res.status(201).json(created);
  });

  app.get('/api/reports/:id', (req, res) => {
    const report = load(req, res);
    if (report) res.set('Cache-Control', 'no-store').json(report);
  });

  app.patch('/api/reports/:id/issues', (req, res) => {
    const report = loadForEdit(req, res);
    if (!report) return;
    const { ids, status, note } = (req.body ?? {}) as { ids?: unknown; status?: unknown; note?: unknown };
    const valid = Array.isArray(ids) && ids.length > 0 && ids.length <= 5000 && ids.every((i) => typeof i === 'string')
      && (status === undefined || STATUSES.includes(status as Status))
      && (note === undefined || (typeof note === 'string' && note.length <= 2000))
      && (status !== undefined || note !== undefined);
    if (!valid) return void res.status(400).json({ error: 'That change isn’t valid. Notes can be up to 2,000 characters.' });
    store.update(report.id, ids as string[], { status: status as Status | undefined, note: note as string | undefined });
    res.json({ ok: true });
  });

  app.post('/api/reports/:id/recheck', (req, res) => {
    const report = loadForEdit(req, res);
    if (!report) return;
    if (auditor.isBusy(report.id)) return void res.status(409).json({ error: 'This site is already being checked.' });
    if (!allowAudit(req, res, report.url)) return;
    auditor.start(report.id, report.url);
    res.status(202).json({ ok: true });
  });

  app.delete('/api/reports/:id', (req, res) => {
    const report = loadForEdit(req, res);
    if (!report) return;
    if (auditor.isBusy(report.id)) return void res.status(409).json({ error: 'Wait for the audit to finish before deleting it.' });
    store.delete(report.id);
    res.json({ ok: true });
  });

  app.get('/api/reports/:id/export.csv', (req, res) => {
    const report = load(req, res);
    if (!report) return;
    const rows = report.issues.map((i) => {
      const rule = RULES[i.rule as RuleId];
      return [rule.title, rule.severity, i.subject, i.detail, i.status, i.change, i.note, i.firstSeen.slice(0, 10), i.pages.join(' ')];
    });
    const csv = [['Check', 'Severity', 'Item', 'Detail', 'Status', 'Since last audit', 'Note', 'First seen', 'Pages'], ...rows]
      .map((row) => row.map(csvCell).join(',')).join('\r\n');
    res.set('Content-Disposition', `attachment; filename="audit-${new URL(report.url).hostname}.csv"`).type('text/csv').send(`﻿${csv}\r\n`);
  });

  app.use('/api', (_req, res) => void res.status(404).json({ error: 'Not found.' }));

  app.use(express.static(webRoot));
  app.get('/{*path}', (_req, res) => {
    const page = resolve(webRoot, 'index.html');
    if (existsSync(page)) res.sendFile(page);
    else res.status(503).send('Run "npm run build" first.');
  });

  app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Something went wrong. Try again.' : 'That request couldn’t be read.' });
  });
  return app;
}

/** Titles come from strangers' websites. A leading = + - @ would run as a formula in Excel, so it is made plain text. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
