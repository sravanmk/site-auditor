import { useState } from 'react';
import { RULES, type RuleId } from '../shared/rules.ts';
import { STATUSES, type Issue, type Status } from '../shared/types.ts';

type Change = (ids: string[], update: { status?: Status; note?: string }) => void;
const LABEL: Record<Status, string> = { open: 'To do', 'in-progress': 'In progress', fixed: 'Fixed', ignored: 'Ignored' };
const SEVERITY = { high: 'Fix first', medium: 'Worth fixing', low: 'Minor' };
const STEP = 25;

export function IssueGroup({ rule, issues, canEdit, onChange }: { rule: RuleId; issues: Issue[]; canEdit: boolean; onChange: Change }) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(STEP);
  const info = RULES[rule];
  return (
    <section className="group">
      <h2>
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="chevron" aria-hidden="true" />
          <span className="name">{info.title}</span>
          <span className={`severity ${info.severity}`}>{SEVERITY[info.severity]}</span>
          <span className="count">{issues.length}</span>
        </button>
      </h2>
      {open && (
        <div className="body">
          <div className="advice">
            <p>{info.why}</p>
            <p><strong>To fix it:</strong> {info.fix}</p>
            {canEdit && issues.length > 1 && (
              <label>Set all {issues.length} to
                <select value="" onChange={(e) => onChange(issues.map((i) => i.id), { status: e.target.value as Status })}>
                  <option value="" disabled>Choose…</option>
                  {STATUSES.map((s) => <option key={s} value={s}>{LABEL[s]}</option>)}
                </select>
              </label>
            )}
          </div>
          <ul>{issues.slice(0, limit).map((issue) => <IssueRow key={issue.id} issue={issue} canEdit={canEdit} onChange={onChange} />)}</ul>
          {issues.length > limit && <button className="more" onClick={() => setLimit(limit + 100)}>Show more ({issues.length - limit} left)</button>}
        </div>
      )}
    </section>
  );
}

function IssueRow({ issue, canEdit, onChange }: { issue: Issue; canEdit: boolean; onChange: Change }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const itself = issue.pages.length === 1 && issue.pages[0] === issue.subject;
  const saveNote = () => {
    if (note !== null && note !== issue.note) onChange([issue.id], { note });
    setNote(null);
  };
  return (
    <li className="issue">
      <div className="what">
        <Address value={issue.subject} />
        <p>{issue.detail}
          {issue.change === 'gone' && <em className="good"> · Confirmed: no longer found</em>}
          {issue.change === 'unchecked' && <em> · Not rechecked last time</em>}
        </p>
        {(!itself || canEdit || issue.note) && (
          <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
            {[!itself && `Found on ${issue.pages.length} ${issue.pages.length === 1 ? 'page' : 'pages'}`, issue.note ? 'Note' : canEdit && 'Add a note'].filter(Boolean).join(' · ')}
          </button>
        )}
      </div>
      {canEdit
        ? <select aria-label={`Status of ${issue.subject}`} value={issue.status} onChange={(e) => onChange([issue.id], { status: e.target.value as Status })}>
            {STATUSES.map((s) => <option key={s} value={s}>{LABEL[s]}</option>)}
          </select>
        : <span className="status">{LABEL[issue.status]}</span>}
      {open && (
        <div className="more-info">
          {!itself && <ul>{issue.pages.map((p) => <li key={p}><Address value={p} /></li>)}</ul>}
          {canEdit
            ? <label>Note<textarea rows={2} maxLength={2000} value={note ?? issue.note} onChange={(e) => setNote(e.target.value)} onBlur={saveNote} /></label>
            : issue.note && <p className="note">{issue.note}</p>}
        </div>
      )}
    </li>
  );
}

/** Only http(s) addresses become links: subjects come from other people's websites. */
function Address({ value }: { value: string }) {
  if (!/^https?:\/\//.test(value)) return <span className="address">{value}</span>;
  let text = value;
  try { text = decodeURI(value); } catch { /* show it as it is */ }
  return <a className="address" href={value} target="_blank" rel="noopener noreferrer nofollow">{text}</a>;
}
