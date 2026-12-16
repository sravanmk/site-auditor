interface Line { allow: boolean; pattern: string }

/** robots.txt rules for this crawler. The longest matching rule wins, and Allow wins a tie. */
export class Robots {
  readonly sitemaps: string[] = [];
  private rules: Line[] = [];

  constructor(text: string, agent = 'siteauditor') {
    const groups: { agents: string[]; rules: Line[] }[] = [];
    let inAgents = false;
    for (const raw of text.split(/\r?\n/)) {
      const match = /^\s*([a-z-]+)\s*:\s*(.*)$/i.exec(raw.replace(/#.*/, ''));
      if (!match) continue;
      const key = match[1]!.toLowerCase();
      const value = match[2]!.trim();
      if (key === 'sitemap') this.sitemaps.push(value);
      else if (key === 'user-agent') {
        if (!inAgents) groups.push({ agents: [], rules: [] });
        groups.at(-1)!.agents.push(value.toLowerCase());
        inAgents = true;
      } else if (key === 'allow' || key === 'disallow') {
        inAgents = false;
        if (value) groups.at(-1)?.rules.push({ allow: key === 'allow', pattern: value });
      }
    }
    const own = groups.filter((g) => g.agents.some((a) => a !== '*' && a !== '' && agent.startsWith(a)));
    this.rules = (own.length ? own : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
  }

  allows(url: string): boolean {
    const { pathname, search } = new URL(url);
    const path = pathname + search;
    let best: Line | null = null;
    for (const rule of this.rules) {
      if (!matches(rule.pattern, path)) continue;
      if (!best || rule.pattern.length > best.pattern.length || (rule.pattern.length === best.pattern.length && rule.allow)) {
        best = rule;
      }
    }
    return best?.allow ?? true;
  }
}

/** Wildcard match without a regular expression: a hostile pattern such as a*a*a*… could otherwise hang the server. */
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*');
  const first = parts.shift()!;
  if (!path.startsWith(first)) return false;
  let at = first.length;
  if (!parts.length) return !anchored || at === path.length;
  const last = anchored ? parts.pop()! : null;
  for (const part of parts) {
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return last === null || (path.endsWith(last) && path.length - last.length >= at);
}
