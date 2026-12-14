// Renders the tree of lib/markdown.ts as elements (never as HTML).
import type { ComponentChildren } from 'preact'
import { parseMarkdown, type Block, type Inline } from '../lib/markdown'

function inlines(list: Inline[]): ComponentChildren {
  return list.map((n, i) => {
    switch (n.t) {
      case 'text': return n.v
      case 'br': return <br key={i} />
      case 'code': return <code key={i}>{n.v}</code>
      case 'strong': return <strong key={i}>{inlines(n.c)}</strong>
      case 'em': return <em key={i}>{inlines(n.c)}</em>
      case 'del': return <del key={i}>{inlines(n.c)}</del>
      case 'link': return n.href
        ? <a key={i} href={n.href} target="_blank" rel="noopener noreferrer nofollow">{inlines(n.c)}</a>
        : <span key={i}>{inlines(n.c)}</span>
    }
  })
}

function blocks(list: Block[]): ComponentChildren {
  return list.map((b, i) => {
    switch (b.t) {
      case 'h': { const H = `h${Math.min(6, b.level + 2)}` as 'h3'; return <H key={i}>{inlines(b.c)}</H> }
      case 'p': return <p key={i}>{inlines(b.c)}</p>
      case 'pre': return <pre key={i}><code>{b.v}</code></pre>
      case 'quote': return <blockquote key={i}>{blocks(b.c)}</blockquote>
      case 'hr': return <hr key={i} />
      case 'list': {
        const items = b.items.map((it, j) => (
          <li key={j} class={it.checked !== null ? 'task' : undefined}>
            {it.checked !== null && <input type="checkbox" checked={it.checked} disabled aria-label={it.checked ? '已完成' : '未完成'} />}
            {/* a single paragraph item renders without the paragraph margin */}
            {it.c.length === 1 && it.c[0].t === 'p' ? inlines(it.c[0].c) : blocks(it.c)}
          </li>
        ))
        return b.ordered ? <ol key={i} start={b.start}>{items}</ol> : <ul key={i}>{items}</ul>
      }
      case 'table': return (
        <div key={i} class="md-table">
          <table>
            <thead><tr>{b.head.map((c, j) => <th key={j}>{inlines(c)}</th>)}</tr></thead>
            <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}>{inlines(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )
    }
  })
}

export function Markdown({ source }: { source: string }) {
  return <div class="markdown">{blocks(parseMarkdown(source))}</div>
}
