import { Fragment, type ReactNode } from 'react';

/**
 * Small, safe Markdown renderer for model output. Produces React elements only
 * (no innerHTML), and only allows http(s)/mailto links.
 */

function safeHref(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*\s][^*]*\*)|(_[^_\s][^_]*_)|(\[[^\]]+\]\([^)\s]+\))|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyBase}-${i++}`;
    if (m[1]) out.push(<code key={key}>{tok.slice(1, -1)}</code>);
    else if (m[2] || m[3]) out.push(<strong key={key}>{inline(tok.slice(2, -2), key)}</strong>);
    else if (m[4] || m[5]) out.push(<em key={key}>{inline(tok.slice(1, -1), key)}</em>);
    else if (m[6]) {
      const lm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(tok)!;
      const href = safeHref(lm[2]!);
      out.push(
        href ? (
          <a key={key} href={href} target="_blank" rel="noreferrer noopener">
            {lm[1]}
          </a>
        ) : (
          lm[1]
        ),
      );
    } else if (m[7]) {
      const href = safeHref(tok);
      out.push(
        href ? (
          <a key={key} href={href} target="_blank" rel="noreferrer noopener">
            {tok}
          </a>
        ) : (
          tok
        ),
      );
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

interface ListEntry {
  indent: number;
  ordered: boolean;
  start: number;
  text: string;
}

const indentWidth = (ws: string) => ws.replace(/\t/g, '    ').length;

/** Builds nested <ol>/<ul> from list lines: deeper-indented items become a sub-list of the item above. */
function renderList(entries: ListEntry[], from: number, key: string): { node: ReactNode; next: number } {
  const base = entries[from]!;
  const items: ReactNode[] = [];
  let i = from;
  while (i < entries.length && entries[i]!.indent >= base.indent) {
    const e = entries[i]!;
    const itemKey = `${key}-${items.length}`;
    i++;
    let sub: ReactNode = null;
    if (i < entries.length && entries[i]!.indent > e.indent) {
      const r = renderList(entries, i, `${itemKey}s`);
      sub = r.node;
      i = r.next;
    }
    items.push(
      <li key={itemKey}>
        {inline(e.text, itemKey)}
        {sub}
      </li>,
    );
  }
  const node = base.ordered ? (
    <ol key={key} {...(base.start !== 1 ? { start: base.start } : {})}>
      {items}
    </ol>
  ) : (
    <ul key={key}>{items}</ul>
  );
  return { node, next: i };
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const key = `b${k++}`;
    if (/^```/.test(line)) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i]!)) code.push(lines[i++]!);
      i++;
      blocks.push(
        <pre key={key}>
          <code>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = Math.min(3, h[1]!.length);
      const content = inline(h[2]!, key);
      blocks.push(level === 1 ? <h1 key={key}>{content}</h1> : level === 2 ? <h2 key={key}>{content}</h2> : <h3 key={key}>{content}</h3>);
      i++;
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const entries: ListEntry[] = [];
      while (i < lines.length) {
        const m = LIST_ITEM.exec(lines[i]!);
        if (m) {
          entries.push({ indent: indentWidth(m[1]!), ordered: /\d/.test(m[2]!), start: /\d/.test(m[2]!) ? parseInt(m[2]!, 10) : 1, text: m[3]! });
          i++;
        } else if (entries.length && /^\s+\S/.test(lines[i]!) && !/^\s*```/.test(lines[i]!)) {
          // Indented continuation line of the previous item.
          entries[entries.length - 1]!.text += ` ${lines[i]!.trim()}`;
          i++;
        } else if (!lines[i]!.trim() && i + 1 < lines.length && LIST_ITEM.test(lines[i + 1]!)) {
          i++; // blank line between items of a loose list
        } else break;
      }
      for (let n = 0; n < entries.length; ) {
        const r = renderList(entries, n, `${key}-${n}`);
        blocks.push(r.node);
        n = r.next;
      }
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!)) quote.push(lines[i++]!.replace(/^>\s?/, ''));
      blocks.push(<blockquote key={key}>{inline(quote.join(' '), key)}</blockquote>);
      continue;
    }
    if (/^\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1]!)) {
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i]!)) rows.push(cells(lines[i++]!));
      blocks.push(
        <table key={key}>
          <thead>
            <tr>{head.map((c, n) => <th key={n}>{inline(c, `${key}h${n}`)}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r, rn) => (
              <tr key={rn}>{r.map((c, n) => <td key={n}>{inline(c, `${key}r${rn}c${n}`)}</td>)}</tr>
            ))}
          </tbody>
        </table>,
      );
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(```|#{1,6}\s|\s*([-*+]|\d+[.)])\s+|>)/.test(lines[i]!)) para.push(lines[i++]!);
    blocks.push(
      <p key={key}>
        {para.map((p, n) => (
          <Fragment key={n}>
            {n > 0 && <br />}
            {inline(p, `${key}-${n}`)}
          </Fragment>
        ))}
      </p>,
    );
  }
  return <div className="iaw-prose">{blocks}</div>;
}
