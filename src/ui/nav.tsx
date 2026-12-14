import { useState } from 'preact/hooks'
import type { Account, NodeMeta } from '../lib/types'
import { Icon } from './icons'
import { isNextcloudBuild, ncConfig } from '../nextcloud'
import type { SyncState } from './store'

export function accountLabel(a: Account) {
  // one account only in the Nextcloud app build: the server is implied
  return isNextcloudBuild ? a.displayName : `${a.displayName} @ ${a.server.replace(/^https?:\/\//, '')}`
}

function NodeItem({ n, active, child, onSelect }: { n: NodeMeta; active: boolean; child?: boolean; onSelect: (k: string) => void }) {
  return (
    <button class={`nav-item${child ? ' child' : ''}${active ? ' active' : ''}`} onClick={() => onSelect(n.key)}
      aria-current={active ? 'page' : undefined} title={n.title}>
      <span class="emoji">{n.emoji || <Icon name={n.type === 'table' ? 'table' : 'view'} size={18} />}</span>
      <span class="label">{n.title}</span>
      <span class="meta">
        {n.favorite && <span class="fav"><Icon name="star" size={14} title="我的最愛" /></span>}
        {n.syncError && <Icon name="alert" size={14} title={n.syncError} />}
        {n.offline && <Icon name="pin" size={14} title="已設為離線可用" />}
        {n.rowsCount > 0 && <span>{n.rowsCount}</span>}
      </span>
    </button>
  )
}

export function Navigation({ accounts, nodes, sync, current, onSelect, onAddAccount, onNewTable, online, onSettings, open, onClose }: {
  accounts: Account[]
  nodes: Record<string, NodeMeta[]>
  sync: Record<string, SyncState>
  current: string | null
  onSelect: (key: string) => void
  onAddAccount: () => void
  onNewTable: (acc: Account) => void
  online: boolean
  onSettings: () => void
  open: boolean
  onClose: () => void
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [showArchived, setShowArchived] = useState(false)

  return (
    <>
      <div class={`nav-backdrop${open ? ' open' : ''}`} onClick={onClose} />
      <nav id="app-navigation" class={open ? 'open' : ''} aria-label="表格清單">
        <div class="nav-scroll">
          {accounts.map((a) => {
            const list = nodes[a.id] ?? []
            const tables = list.filter((n) => n.type === 'table' && (showArchived || !n.archived))
              .sort((x, y) => Number(y.favorite) - Number(x.favorite) || x.title.localeCompare(y.title))
            const views = list.filter((n) => n.type === 'view')
            const orphanViews = views.filter((v) => !list.some((t) => t.type === 'table' && t.id === v.tableId))
            const st = sync[a.id]
            return (
              <section class="nav-section" key={a.id}>
                <div class="nav-account">
                  <button class="header-btn" style={{ width: '28px', height: '28px', color: 'inherit' }}
                    onClick={() => setCollapsed((c) => ({ ...c, [a.id]: !c[a.id] }))}
                    aria-label={collapsed[a.id] ? '展開' : '收合'} aria-expanded={!collapsed[a.id]}>
                    <span style={{ transform: collapsed[a.id] ? 'rotate(-90deg)' : 'none', display: 'flex' }}><Icon name="chevron" size={18} /></span>
                  </button>
                  <span class="name" title={accountLabel(a)}>{accountLabel(a)}</span>
                  {a.authError && <span class="err" title={a.authError}><Icon name="alert" size={16} /></span>}
                  {st?.running && <span class="spin"><Icon name="refresh" size={14} /></span>}
                  <button class="header-btn nav-add" onClick={() => onNewTable(a)}
                    disabled={!online || !!st?.unreachable || !!a.authError}
                    title={!online ? '離線時無法新增表格' : st?.unreachable ? '無法連線到伺服器' : a.authError ? '請先重新登入' : '新增表格'} aria-label="新增表格">
                    <Icon name="plus" size={18} />
                  </button>
                </div>
                {!collapsed[a.id] && (
                  <>
                    {list.length === 0 && <div class="hint" style={{ padding: '0 14px 8px' }}>{st?.running ? '載入中…' : st?.error ?? '沒有表格'}</div>}
                    {tables.map((t) => (
                      <div key={t.key}>
                        <NodeItem n={t} active={current === t.key} onSelect={onSelect} />
                        {views.filter((v) => v.tableId === t.id).map((v) => (
                          <NodeItem key={v.key} n={v} child active={current === v.key} onSelect={onSelect} />
                        ))}
                      </div>
                    ))}
                    {orphanViews.length > 0 && (
                      <>
                        <div class="hint" style={{ padding: '6px 14px 2px' }}>與我共用的檢視</div>
                        {orphanViews.map((v) => <NodeItem key={v.key} n={v} active={current === v.key} onSelect={onSelect} />)}
                      </>
                    )}
                  </>
                )}
              </section>
            )
          })}
        </div>
        <div class="nav-footer">
          <label class="nav-item checkbox" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.currentTarget.checked)} />
            <span class="label">顯示已封存表格</span>
          </label>
          {isNextcloudBuild
            ? <a class="nav-item" href={ncConfig()?.home ?? '/'}><span class="emoji"><Icon name="up" size={18} /></span><span class="label">回到 Nextcloud</span></a>
            : <button class="nav-item" onClick={onAddAccount}><span class="emoji"><Icon name="plus" size={18} /></span><span class="label">新增帳號</span></button>}
          <button class="nav-item" onClick={onSettings}><span class="emoji"><Icon name="cog" size={18} /></span><span class="label">設定與同步狀態</span></button>
        </div>
      </nav>
    </>
  )
}
