// A small Markdown parser for rich-text cells and descriptions (Tables stores them as the
// Markdown of the Nextcloud Text editor). It returns a plain tree that the UI turns into
// elements; nothing is ever inserted as HTML, so stored content cannot run script. Links
// are kept only for http(s) and mailto; images become links (they would otherwise be
// fetched from anywhere, and attachments need the user's session).
//
// Covers what the Text editor writes: headings, paragraphs, hard breaks, bold, italic,
// strike, inline code, code blocks, block quotes, bullet/numbered/task lists (nested by
// indentation), horizontal rules, tables, links and images.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'br' }
  | { t: 'code'; v: string }
  | { t: 'strong' | 'em' | 'del'; c: Inline[] }
  | { t: 'link'; href: string | null; c: Inline[] }

export type Block =
  | { t: 'h'; level: number; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'pre'; v: string }
  | { t: 'quote'; c: Block[] }
  | { t: 'list'; ordered: boolean; start: number; items: { checked: boolean | null; c: Block[] }[] }
  | { t: 'hr' }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }

export function safeHref(url: string): string | null {
  const u = url.trim().replace(/^<|>$/g, '')
  return /^(https?:\/\/|mailto:)/i.test(u) ? u : null
}

// ---- inline ----

const ESCAPABLE = '\\`*_{}[]()#+-.!~|>'

export function parseInline(s: string): Inline[] {
  const out: Inline[] = []
  let text = ''
  const flush = () => { if (text) { out.push({ t: 'text', v: text }); text = '' } }
  let i = 0
  while (i < s.length) {
    const ch = s[i]
    // hard break: backslash or two spaces before a newline
    if (ch === '\n') {
      if (text.endsWith('  ') || text.endsWith('\\')) { text = text.replace(/(\s{2,}|\\)$/, ''); flush(); out.push({ t: 'br' }) }
      else text += ' '
      i++; continue
    }
    if (ch === '\\' && i + 1 < s.length && ESCAPABLE.includes(s[i + 1])) { text += s[i + 1]; i += 2; continue }
    if (ch === '`') {
      const n = s.slice(i).match(/^`+/)![0].length
      const end = s.indexOf('`'.repeat(n), i + n)
      if (end > 0) { flush(); out.push({ t: 'code', v: s.slice(i + n, end).trim() }); i = end + n; continue }
    }
    const img = ch === '!' && s[i + 1] === '['
    if (ch === '[' || img) {
      const m = s.slice(img ? i + 1 : i).match(/^\[((?:\\.|[^\]\\])*)\]\(\s*(<[^>]*>|(?:[^\s()]|\([^\s()]*\))*)(?:\s+"[^"]*")?\s*\)/)
      if (m) {
        flush()
        const label = img ? [{ t: 'text', v: m[1] || '圖片' } as Inline] : parseInline(m[1])
        out.push({ t: 'link', href: safeHref(m[2]), c: label })
        i += m[0].length + (img ? 1 : 0); continue
      }
    }
    if (ch === '<') {
      const m = s.slice(i).match(/^<((?:https?:\/\/|mailto:)[^>\s]+)>/i)
      if (m) { flush(); out.push({ t: 'link', href: m[1], c: [{ t: 'text', v: m[1] }] }); i += m[0].length; continue }
    }
    if (ch === 'h' && /^https?:\/\//.test(s.slice(i, i + 8)) && !/\w/.test(s[i - 1] ?? '')) {
      const m = s.slice(i).match(/^https?:\/\/[^\s<]*[^\s<.,:;"')\]]/)
      if (m) { flush(); out.push({ t: 'link', href: m[0], c: [{ t: 'text', v: m[0] }] }); i += m[0].length; continue }
    }
    if (ch === '~' && s[i + 1] === '~') {
      const end = s.indexOf('~~', i + 2)
      if (end > i + 2) { flush(); out.push({ t: 'del', c: parseInline(s.slice(i + 2, end)) }); i = end + 2; continue }
    }
    if (ch === '*' || ch === '_') {
      const dbl = s[i + 1] === ch
      const mark = dbl ? ch + ch : ch
      // "_" inside a word is not emphasis (snake_case)
      const wordy = ch === '_' && /\w/.test(s[i - 1] ?? '')
      const end = wordy ? -1 : findClose(s, mark, i + mark.length)
      if (end > i + mark.length) {
        flush()
        out.push({ t: dbl ? 'strong' : 'em', c: parseInline(s.slice(i + mark.length, end)) })
        i = end + mark.length; continue
      }
    }
    text += ch; i++
  }
  flush()
  return out
}

/** Index of the closing emphasis mark: not followed by whitespace before it, not part of a longer run. */
function findClose(s: string, mark: string, from: number): number {
  if (/\s/.test(s[from] ?? ' ')) return -1
  for (let j = from + 1; j <= s.length - mark.length; j++) {
    if (s[j] === '\\') { j++; continue }
    if (s[j] === '`') { const e = s.indexOf('`', j + 1); if (e > 0) { j = e; continue } }
    if (s.startsWith(mark, j) && !/\s/.test(s[j - 1]) && (mark.length === 2 || s[j + 1] !== mark[0])) return j
  }
  return -1
}

// ---- blocks ----

const RE_FENCE = /^ {0,3}(`{3,}|~{3,})/
const RE_HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/
const RE_HR = /^ {0,3}([-*_])(\s*\1){2,}\s*$/
const RE_QUOTE = /^ {0,3}> ?/
const RE_ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+(.*)$/
const RE_TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/

function cellsOf(line: string): Inline[][] {
  const s = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  const cells: string[] = []
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '\\|'; i++ } // kept escaped; parseInline unescapes it
    else if (s[i] === '|') { cells.push(cur); cur = '' }
    else cur += s[i]
  }
  cells.push(cur)
  return cells.map((c) => parseInline(c.trim()))
}

export function parseMarkdown(src: string): Block[] {
  return parseBlocks(src.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'))
}

function parseBlocks(lines: string[]): Block[] {
  const out: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    let m: RegExpMatchArray | null
    if ((m = line.match(RE_FENCE))) {
      const fence = m[1]
      const body: string[] = []
      i++
      while (i < lines.length && !lines[i].trimStart().startsWith(fence)) body.push(lines[i++])
      i++
      out.push({ t: 'pre', v: body.join('\n') })
      continue
    }
    if ((m = line.match(RE_HEADING))) { out.push({ t: 'h', level: m[1].length, c: parseInline(m[2] ?? '') }); i++; continue }
    if (RE_HR.test(line)) { out.push({ t: 'hr' }); i++; continue }
    if (RE_QUOTE.test(line)) {
      const body: string[] = []
      while (i < lines.length && lines[i].trim() && RE_QUOTE.test(lines[i])) body.push(lines[i++].replace(RE_QUOTE, ''))
      out.push({ t: 'quote', c: parseBlocks(body) })
      continue
    }
    if (line.includes('|') && i + 1 < lines.length && RE_TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const head = cellsOf(line)
      const rows: Inline[][][] = []
      i += 2
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cellsOf(lines[i++]))
      out.push({ t: 'table', head, rows })
      continue
    }
    if ((m = line.match(RE_ITEM))) {
      const indent = m[1].length
      const ordered = /\d/.test(m[2])
      const list: Extract<Block, { t: 'list' }> = { t: 'list', ordered, start: ordered ? parseInt(m[2], 10) : 1, items: [] }
      while (i < lines.length) {
        const im = lines[i].match(RE_ITEM)
        if (!im || im[1].length !== indent || /\d/.test(im[2]) !== ordered) break
        // the item's own lines: continuation and nested lines are indented further
        const body = [im[3]]
        i++
        while (i < lines.length && (lines[i].trim() === '' ? (lines[i + 1] ?? '').search(/\S/) > indent : lines[i].search(/\S/) > indent)) {
          body.push(lines[i].slice(Math.min(indent + 2, lines[i].search(/\S/))))
          i++
        }
        const task = body[0].match(/^\[([ xX])\]\s+/)
        if (task) body[0] = body[0].slice(task[0].length)
        list.items.push({ checked: task ? task[1] !== ' ' : null, c: parseBlocks(body) })
      }
      out.push(list)
      continue
    }
    // paragraph: until a blank line or the start of another block
    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !(para.length && (RE_FENCE.test(lines[i]) || RE_HEADING.test(lines[i]) || RE_QUOTE.test(lines[i]) || RE_ITEM.test(lines[i]) || RE_HR.test(lines[i])))) {
      para.push(lines[i++])
    }
    out.push({ t: 'p', c: parseInline(para.join('\n')) })
  }
  return out
}
