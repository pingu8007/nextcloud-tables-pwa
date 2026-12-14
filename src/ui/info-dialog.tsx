// Information about the open table or view, one section per kind; empty sections are left out.
import { useEffect, useState } from 'preact/hooks'
import { canManage, canManageView } from '../lib/structure'
import { listShares, type Share } from '../lib/shares'
import { describeError } from '../lib/sync'
import type { Account, NodeMeta, Permissions } from '../lib/types'
import { formatServerTime } from '../lib/values'
import { Icon } from './icons'
import { Markdown } from './markdown'
import { Modal } from './modal'

const PERM_LABELS: [keyof Permissions, string][] = [['read', '檢視'], ['create', '新增'], ['update', '修改'], ['delete', '刪除'], ['manage', '管理']]

export function permissionText(p: { read: boolean; create: boolean; update: boolean; delete: boolean; manage: boolean }) {
  if (p.manage) return '管理（全部權限）'
  return PERM_LABELS.filter(([k]) => p[k]).map(([, l]) => l).join('、') || '無'
}
export const sharePerms = (s: Share) => ({
  read: s.permissionRead, create: s.permissionCreate, update: s.permissionUpdate, delete: s.permissionDelete, manage: s.permissionManage,
})
export const receiverLabel = (s: Share) =>
  `${s.receiverDisplayName || s.receiver}${s.receiverType === 'group' ? '（群組）' : s.receiverType === 'user' ? '' : `（${s.receiverType}）`}`

export function InfoDialog({ acc, node, roReasons, dataEdit, online, onShareSettings, onClose }: {
  acc: Account | undefined
  node: NodeMeta
  roReasons: string[]
  dataEdit: { by: string; at: string } | null | undefined
  online: boolean
  onShareSettings: () => void
  onClose: () => void
}) {
  const manage = canManage(node) || canManageView(node)
  const sharedWithMe = !!acc && node.isShared && node.ownership !== acc.userId
  const [shares, setShares] = useState<Share[] | null>(null)
  const [shareError, setShareError] = useState('')
  useEffect(() => {
    if (!acc || !manage || !online) return
    listShares(acc, node).then(setShares, (e) => setShareError(describeError(e)))
  }, [node.key, online])

  const edits = [
    dataEdit && { label: '資料', by: dataEdit.by, at: dataEdit.at },
    node.lastEditAt && { label: node.type === 'table' ? '表格設定' : '視圖設定', by: node.lastEditBy ?? '', at: node.lastEditAt },
  ].filter(Boolean) as { label: string; by: string; at: string }[]

  return (
    <Modal title={`${node.emoji ?? ''} ${node.title}`.trim()} onClose={onClose}
      footer={<button class="btn primary" onClick={onClose}>關閉</button>}>
      <div class="info-sections">
        {node.description?.trim() && <section><h3>說明</h3><Markdown source={node.description} /></section>}
        {roReasons.length > 0 && (
          <section><h3><Icon name="lock" size={16} /> 只能檢視</h3>{roReasons.map((r) => <p key={r}>{r}</p>)}</section>
        )}
        {edits.length > 0 && (
          <section>
            <h3>最後編輯</h3>
            <dl class="info-dl">
              {edits.map((e) => <><dt>{e.label}</dt><dd>{formatServerTime(e.at)}{e.by && `，${e.by}`}</dd></>)}
            </dl>
            {dataEdit && <p class="hint">資料的時間依此裝置已同步的列計算。</p>}
          </section>
        )}
        <section>
          <h3>共用</h3>
          <dl class="info-dl">
            <dt>擁有者</dt><dd>{node.ownerDisplayName || node.ownership}</dd>
            {sharedWithMe && node.permissions && <><dt>你的權限</dt><dd>{permissionText(node.permissions)}</dd></>}
          </dl>
          {manage && (!online ? <p class="hint">連線後才能查看共用對象。</p>
            : shareError ? <p class="notice error">無法取得共用對象：{shareError}</p>
            : !shares ? <p class="hint">載入中…</p>
            : shares.length === 0 ? <p>尚未共用給任何人。</p>
            : (
              <ul class="share-list">
                {shares.map((s) => <li key={s.id}><span>{receiverLabel(s)}</span><small>{permissionText(sharePerms(s))}</small></li>)}
              </ul>
            ))}
          {!manage && sharedWithMe && <p class="hint">共用對象只有具管理權限的使用者能查看。</p>}
          {manage && online && <button class="btn" onClick={onShareSettings}><Icon name="share" size={18} />共用設定</button>}
        </section>
      </div>
    </Modal>
  )
}
