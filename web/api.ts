import type { Report, Status } from '../shared/types.ts';

async function call<T>(path: string, { key, body, ...init }: { key?: string | null; method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(key ? { 'x-edit-key': key } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Can’t reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Something went wrong. Try again.'), { status: res.status });
  return data as T;
}

const at = (id: string) => `/api/reports/${encodeURIComponent(id)}`;

export const api = {
  create: (url: string) => call<{ id: string; editKey: string }>('/api/reports', { method: 'POST', body: { url } }),
  get: (id: string, key: string | null) => call<Report>(at(id), { key }),
  update: (id: string, key: string | null, change: { ids: string[]; status?: Status; note?: string }) =>
    call(`${at(id)}/issues`, { method: 'PATCH', key, body: change }),
  recheck: (id: string, key: string | null) => call(`${at(id)}/recheck`, { method: 'POST', key }),
  remove: (id: string, key: string | null) => call(at(id), { method: 'DELETE', key }),
  csv: (id: string) => `${at(id)}/export.csv`,
};

export interface Saved { id: string; url: string; key: string; at: string }

/** Edit keys live only in this browser. Storage can be blocked, so every access may fail quietly. */
export const saved = {
  all(): Saved[] {
    try {
      const list = JSON.parse(localStorage.getItem('reports') ?? '[]');
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  },
  key: (id: string) => saved.all().find((r) => r.id === id)?.key ?? null,
  put(report: Saved) {
    saved.write([report, ...saved.all().filter((r) => r.id !== report.id)].slice(0, 30));
  },
  remove(id: string) {
    saved.write(saved.all().filter((r) => r.id !== id));
  },
  write(list: Saved[]) {
    try {
      localStorage.setItem('reports', JSON.stringify(list));
    } catch { /* the edit link still works */ }
  },
};
