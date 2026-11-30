import type { ReactNode } from 'react'

/** 굵게(**)·코드(`)만 처리. HTML은 쓰지 않고 React 노드로 만든다. */
function inline(t: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /\*\*(.+?)\*\*|`([^`]+)`/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(t))) {
    if (m.index > last) out.push(t.slice(last, m.index))
    out.push(m[1] !== undefined ? <strong key={`${key}-${i++}`}>{m[1]}</strong> : <code key={`${key}-${i++}`}>{m[2]}</code>)
    last = re.lastIndex
  }
  if (last < t.length) out.push(t.slice(last))
  return out
}

/** 브리핑·대화용 작은 마크다운: 제목·목록·표·문단. */
export function MiniMarkdown({ text, className }: { text: string; className?: string }) {
  const blocks: ReactNode[] = []
  let list: { kind: 'ul' | 'ol'; items: string[] } | null = null
  let table: string[][] | null = null
  const flush = () => {
    const k = `b${blocks.length}`
    if (list) {
      const L = list
      const items = L.items.map((x, i) => <li key={i}>{inline(x, `${k}-${i}`)}</li>)
      blocks.push(L.kind === 'ul' ? <ul key={k}>{items}</ul> : <ol key={k}>{items}</ol>)
      list = null
    }
    if (table) {
      const [head, ...rows] = table
      blocks.push(
        <div key={k} className="mcd-md-table">
          <table>
            <thead>
              <tr>{head.map((c, i) => <th key={i}>{inline(c, `${k}-h${i}`)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>{r.map((c, i) => <td key={i}>{inline(c, `${k}-${ri}-${i}`)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      table = null
    }
  }
  for (const l of (text || '').split('\n')) {
    let m: RegExpExecArray | null
    if (/^\s*\|.*\|\s*$/.test(l)) {
      const cells = l.trim().slice(1, -1).split('|').map((c) => c.trim())
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue
      if (list) flush()
      if (!table) table = []
      table.push(cells)
      continue
    }
    if ((m = /^(#{1,4})\s+(.*)/.exec(l))) {
      flush()
      blocks.push(<h3 key={`b${blocks.length}`}>{inline(m[2], `h${blocks.length}`)}</h3>)
      continue
    }
    if ((m = /^\s*[-*]\s+(.*)/.exec(l)) || (m = /^\s*\d+[.)]\s+(.*)/.exec(l))) {
      const kind = /^\s*\d/.test(l) ? 'ol' : 'ul'
      if (table || (list && list.kind !== kind)) flush()
      if (!list) list = { kind, items: [] }
      list.items.push(m[1])
      continue
    }
    flush()
    if (/^\s*(---+)?\s*$/.test(l)) continue
    blocks.push(<p key={`b${blocks.length}`}>{inline(l, `p${blocks.length}`)}</p>)
  }
  flush()
  return <div className={`mcd-md ${className ?? ''}`}>{blocks}</div>
}
