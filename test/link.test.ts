import { describe, expect, it } from 'vitest'
import type { Column } from '../src/lib/types'
import { display, linkParts, makeLink, META_COLUMNS, normalizeLocal, sameValue, toApiValue, validate } from '../src/lib/values'

const link = (pattern: string | null = 'url,files,contacts'): Column =>
  ({ ...META_COLUMNS[0], id: 1, tableId: 1, title: 'L', type: 'text', subtype: 'link', textAllowedPattern: pattern })

describe('link cells', () => {
  it('reads the stored JSON and old bare URLs', () => {
    expect(linkParts('{"title":"範例","value":"https:\\/\\/example.com\\/b","providerId":"url"}'))
      .toEqual({ title: '範例', url: 'https://example.com/b', providerId: 'url' })
    expect(linkParts('https://example.com')).toEqual({ title: 'https://example.com', url: 'https://example.com', providerId: 'url' })
    expect(display(link(), '{"title":"T","value":"https://x.example","providerId":"url"}')).toBe('T')
  })

  it('always sends JSON, so the server does not cut the address with its old regex', () => {
    expect(JSON.parse(toApiValue(link(), 'https://nextcloud.example.museum/x') as string))
      .toEqual({ title: 'https://nextcloud.example.museum/x', value: 'https://nextcloud.example.museum/x', providerId: 'url' })
    expect(JSON.parse(makeLink('https://a.example', '說明')!)).toEqual({ title: '說明', value: 'https://a.example', providerId: 'url' })
    expect(makeLink('  ')).toBeNull()
    expect(toApiValue(link(), null)).toBe('')
    expect(normalizeLocal(link(), 'https://a.example')).toBe(makeLink('https://a.example'))
  })

  it('treats the same link with different escaping as unchanged', () => {
    expect(sameValue('{"title":"a","value":"https:\\/\\/a.example","providerId":"url"}', makeLink('https://a.example', 'a'))).toBe(true)
    expect(sameValue(makeLink('https://a.example'), makeLink('https://b.example'))).toBe(false)
  })

  it('accepts only http(s) addresses and providers the column allows', () => {
    expect(validate(link(), makeLink('https://a.example'))).toBeNull()
    expect(validate(link(), makeLink('example.com'))).toMatch(/http/)
    expect(validate(link(), makeLink('javascript:alert(1)'))).toMatch(/http/)
    expect(validate(link('files'), makeLink('https://a.example'))).toBe('此欄位不接受網址連結')
    expect(validate(link(null), makeLink('https://a.example'))).toBeNull()
  })
})
