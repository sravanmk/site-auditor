import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { AuditStats, Issue, Progress, Report, Status } from '../shared/types.ts';

const hash = (text: string) => createHash('sha256').update(text).digest();

type Row = Record<string, string | number | null | Uint8Array>;

export class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY, edit_hash BLOB NOT NULL, url TEXT NOT NULL, created_at TEXT NOT NULL,
        audited_at TEXT, audits INTEGER NOT NULL DEFAULT 0, stats TEXT, progress TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS issues (
        report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
        id TEXT NOT NULL, position INTEGER NOT NULL, rule TEXT NOT NULL, subject TEXT NOT NULL, detail TEXT NOT NULL,
        pages TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL, change TEXT NOT NULL, first_seen TEXT NOT NULL,
        PRIMARY KEY (report_id, id)
      );`);
    // An audit that was running when the server stopped will never finish.
    const stopped: Progress = { stage: 'failed', pages: 0, links: 0, message: 'The server restarted during this audit. Run it again.' };
    this.db.prepare(`UPDATE reports SET progress = ? WHERE json_extract(progress, '$.stage') NOT IN ('done', 'failed')`)
      .run(JSON.stringify(stopped));
  }

  create(url: string): { id: string; editKey: string } {
    const id = randomBytes(12).toString('base64url');
    const editKey = randomBytes(24).toString('base64url');
    const progress: Progress = { stage: 'queued', pages: 0, links: 0 };
    this.db.prepare('INSERT INTO reports (id, edit_hash, url, created_at, progress) VALUES (?, ?, ?, ?, ?)')
      .run(id, hash(editKey), url, new Date().toISOString(), JSON.stringify(progress));
    return { id, editKey };
  }

  canEdit(id: string, key: string | undefined): boolean {
    const row = this.db.prepare('SELECT edit_hash FROM reports WHERE id = ?').get(id) as Row | undefined;
    return Boolean(row && key && timingSafeEqual(row.edit_hash as Uint8Array, hash(key)));
  }

  get(id: string, canEdit = false): Report | null {
    const row = this.db.prepare('SELECT * FROM reports WHERE id = ?').get(id) as Row | undefined;
    if (!row) return null;
    return {
      id, url: row.url as string, createdAt: row.created_at as string, auditedAt: row.audited_at as string | null,
      audits: row.audits as number, progress: JSON.parse(row.progress as string),
      stats: row.stats ? JSON.parse(row.stats as string) : null, issues: this.issues(id), canEdit,
    };
  }

  issues(id: string): Issue[] {
    const rows = this.db.prepare('SELECT * FROM issues WHERE report_id = ? ORDER BY position').all(id) as Row[];
    return rows.map((r) => ({
      id: r.id, rule: r.rule, subject: r.subject, detail: r.detail, pages: JSON.parse(r.pages as string),
      status: r.status, note: r.note, change: r.change, firstSeen: r.first_seen,
    }) as Issue);
  }

  setProgress(id: string, progress: Progress) {
    this.db.prepare('UPDATE reports SET progress = ? WHERE id = ?').run(JSON.stringify(progress), id);
  }

  /** `merge` runs inside the transaction, so statuses changed while the audit was running are kept. */
  finish(id: string, stats: AuditStats, now: string, merge: (previous: Issue[]) => Issue[]) {
    this.transaction(() => {
      const issues = merge(this.issues(id));
      this.db.prepare('DELETE FROM issues WHERE report_id = ?').run(id);
      const insert = this.db.prepare('INSERT INTO issues VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      issues.forEach((i, n) => insert.run(id, i.id, n, i.rule, i.subject, i.detail, JSON.stringify(i.pages), i.status, i.note, i.change, i.firstSeen));
      const progress: Progress = { stage: 'done', pages: stats.pagesChecked, links: stats.linksChecked };
      this.db.prepare('UPDATE reports SET stats = ?, audited_at = ?, audits = audits + 1, progress = ? WHERE id = ?')
        .run(JSON.stringify(stats), now, JSON.stringify(progress), id);
    });
  }

  update(id: string, issueIds: string[], change: { status?: Status; note?: string }) {
    const statement = this.db.prepare(
      'UPDATE issues SET status = coalesce(?, status), note = coalesce(?, note) WHERE report_id = ? AND id = ?');
    this.transaction(() => issueIds.forEach((issue) => statement.run(change.status ?? null, change.note ?? null, id, issue)));
  }

  delete(id: string) {
    this.db.prepare('DELETE FROM reports WHERE id = ?').run(id);
  }

  deleteOlderThan(days: number) {
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    this.db.prepare('DELETE FROM reports WHERE coalesce(audited_at, created_at) < ?').run(cutoff);
  }

  private transaction(work: () => void) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      work();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }
}
