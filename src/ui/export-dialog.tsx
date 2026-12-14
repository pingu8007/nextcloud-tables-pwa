// Export the cached rows of the open table or view as CSV. Works offline: the file is made
// from the device's copy, as of the last sync.
import { useState } from 'preact/hooks'
import type { NodeMeta } from '../lib/types'
import { Modal } from './modal'
import { queryClient } from './query-client'

function fileName(node: NodeMeta) {
  const d = new Date() // the local date, not UTC
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return `${node.title.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim() || 'table'} ${day}.csv`
}

export function ExportDialog({ node, shown, total, onClose }: { node: NodeMeta; shown: number; total: number; onClose: () => void }) {
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const download = async () => {
    setBusy(true); setError(null)
    try {
      const r = await queryClient.send({ type: 'export', key: node.key, all })
      if (r.type !== 'export') throw new Error(r.type === 'error' ? r.message : 'unexpected answer')
      const url = URL.createObjectURL(new Blob([r.csv], { type: 'text/csv;charset=utf-8' }))
      const a = Object.assign(document.createElement('a'), { href: url, download: fileName(node) })
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      onClose()
    } catch (e) {
      setError(`匯出失敗：${e instanceof Error ? e.message : String(e)}`)
      setBusy(false)
    }
  }

  return (
    <Modal title="匯出 CSV" onClose={onClose} footer={
      <>
        <span class="spacer" />
        <button class="btn" onClick={onClose}>取消</button>
        <button class="btn primary" onClick={download} disabled={busy}>{busy ? '產生中…' : '下載'}</button>
      </>
    }>
      {error && <div class="notice error" role="alert">{error}</div>}
      <fieldset class="field">
        <legend>要匯出的列</legend>
        <label class="checkbox field-check">
          <input type="radio" name="scope" checked={!all} onChange={() => setAll(false)} />
          目前顯示的 {shown} 列（套用篩選、排序與搜尋）
        </label>
        <label class="checkbox field-check">
          <input type="radio" name="scope" checked={all} onChange={() => setAll(true)} />
          {node.type === 'view' ? '此視圖' : '此表格'}在這台裝置上的全部 {total} 列
        </label>
      </fieldset>
      <p class="hint">
        匯出目前顯示的欄位，依顯示順序。資料取自這台裝置上的副本（最後同步：{node.lastSyncedAt ? new Date(node.lastSyncedAt).toLocaleString() : '未知'}），離線時也能匯出。
        數字不含前後綴，選項以名稱表示，勾選欄位為 true／false，格式化文字保留 Markdown 原文。
      </p>
    </Modal>
  )
}
