import { useState, type FormEvent } from 'react';
import { api, saved } from './api.ts';

const CHECKS = [
  ['Broken things', 'Dead links, missing images, redirect chains, sitemap errors and pages nothing links to.'],
  ['Search results', 'Missing or repeated titles and descriptions, main headings and social sharing tags.'],
  ['Accessibility', 'Images without alt text, unlabelled form fields, empty links and page language.'],
];

export function Home() {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const recent = saved.all();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { id, editKey } = await api.create(url);
      saved.put({ id, url, key: editKey, at: new Date().toISOString() });
      // The key travels in the address too, so editing works even when this browser blocks storage.
      location.assign(`/r/${id}#key=${editKey}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="home">
      <h1>Find what’s broken on a website, then track the fixes</h1>
      <form onSubmit={submit} className="start">
        <label htmlFor="url">Website address</label>
        <div>
          <input id="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="example.com" inputMode="url"
            autoCapitalize="none" autoCorrect="off" spellCheck={false} required aria-describedby="start-help" />
          <button className="primary" disabled={busy}>{busy ? 'Starting…' : 'Start audit'}</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <p id="start-help" className="muted">Reads up to 100 pages and takes a few minutes. Anyone with a report’s link can view it.</p>
      </form>

      {recent.length > 0 && (
        <section>
          <h2>Your reports</h2>
          <ul className="recent">
            {recent.map((r) => (
              <li key={r.id}><a href={`/r/${r.id}`}>{r.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</a>
                <span className="muted">{new Date(r.at).toLocaleDateString()}</span></li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2>What it checks</h2>
        <dl className="checks">{CHECKS.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
      </section>
    </div>
  );
}
