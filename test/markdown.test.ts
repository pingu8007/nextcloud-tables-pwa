import { describe, expect, it } from 'vitest'
import { parseInline, parseMarkdown } from '../src/lib/markdown'

describe('markdown', () => {
  it('parses inline formatting', () => {
    expect(parseInline('a **b** *c* ~~d~~ `e`')).toEqual([
      { t: 'text', v: 'a ' }, { t: 'strong', c: [{ t: 'text', v: 'b' }] }, { t: 'text', v: ' ' },
      { t: 'em', c: [{ t: 'text', v: 'c' }] }, { t: 'text', v: ' ' }, { t: 'del', c: [{ t: 'text', v: 'd' }] },
      { t: 'text', v: ' ' }, { t: 'code', v: 'e' },
    ])
    expect(parseInline('snake_case_name')).toEqual([{ t: 'text', v: 'snake_case_name' }]) // "_" inside a word is not emphasis
    expect(parseInline('\\*not\\*')).toEqual([{ t: 'text', v: '*not*' }])
  })

  it('keeps only safe links; images become links; bare URLs are linked', () => {
    expect(parseInline('[x](https://a.example/p)')).toEqual([{ t: 'link', href: 'https://a.example/p', c: [{ t: 'text', v: 'x' }] }])
    expect(parseInline('[x](javascript:alert(1))')).toEqual([{ t: 'link', href: null, c: [{ t: 'text', v: 'x' }] }])
    expect(parseInline('[w](https://e.com/a_(b))')).toEqual([{ t: 'link', href: 'https://e.com/a_(b)', c: [{ t: 'text', v: 'w' }] }])
    expect(parseInline('![logo](https://a.example/i.png)')).toEqual([{ t: 'link', href: 'https://a.example/i.png', c: [{ t: 'text', v: 'logo' }] }])
    expect(parseInline('see https://a.example/x.')).toEqual([{ t: 'text', v: 'see ' }, { t: 'link', href: 'https://a.example/x', c: [{ t: 'text', v: 'https://a.example/x' }] }, { t: 'text', v: '.' }])
  })

  it('keeps HTML as text', () => {
    expect(parseMarkdown('<img src=x onerror=alert(1)>')).toEqual([{ t: 'p', c: [{ t: 'text', v: '<img src=x onerror=alert(1)>' }] }])
  })

  it('parses blocks', () => {
    const b = parseMarkdown('# Title\n\nline one\nline two\\\nline three\n\n- [x] done\n- [ ] todo\n  - nested\n\n1. a\n2. b\n\n> quote\n\n---\n\n```\ncode **x**\n```\n\n| A | B |\n|---|---|\n| 1 | a\\|b |')
    expect(b.map((x) => x.t)).toEqual(['h', 'p', 'list', 'list', 'quote', 'hr', 'pre', 'table'])
    expect(b[1]).toEqual({ t: 'p', c: [{ t: 'text', v: 'line one line two' }, { t: 'br' }, { t: 'text', v: 'line three' }] })
    const tasks = b[2] as Extract<typeof b[number], { t: 'list' }>
    expect(tasks.items.map((i) => i.checked)).toEqual([true, false])
    expect(tasks.items[1].c.map((x) => x.t)).toEqual(['p', 'list'])
    expect((b[3] as { ordered: boolean }).ordered).toBe(true)
    expect(b[6]).toEqual({ t: 'pre', v: 'code **x**' })
    expect((b[7] as { rows: unknown[][][] }).rows[0][1]).toEqual([{ t: 'text', v: 'a|b' }])
  })
})

describe('plain text of rich text (list cells)', () => {
  it('drops markup, keeps the words', async () => {
    const { plainText } = await import('../src/lib/values')
    expect(plainText('## 標題\n\n**粗體** 與 *斜體*、`code`\n\n- [x] 已完成\n- [ ] 未完成\n1. 一\n> 引言\n\n[安全](https://e.com/a) [危險](javascript:alert(1)) ![圖](https://e.com/i.png)'))
      .toBe('標題 粗體 與 斜體、code 已完成 未完成 一 引言 安全 危險 圖')
  })
})
