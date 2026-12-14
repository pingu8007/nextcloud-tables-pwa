// Columns hidden on this device only (per table or view); the server is not changed.
import { useState } from 'preact/hooks'
import type { Column } from '../lib/types'
import { Modal } from './modal'

export function ColumnsDialog({ columns, hidden, onApply, onClose }: {
  columns: Column[]
  hidden: number[]
  onApply: (hidden: number[]) => void
  onClose: () => void
}) {
  const [h, setH] = useState(() => new Set(hidden.filter((id) => columns.some((c) => c.id === id))))
  const shown = columns.length - h.size
  const toggle = (id: number, show: boolean) => setH((x) => { const n = new Set(x); if (show) n.delete(id); else n.add(id); return n })
  return (
    <Modal title="顯示的欄位" onClose={onClose} footer={
      <>
        <button class="btn" onClick={() => setH(new Set())} disabled={h.size === 0}>全部顯示</button>
        <span class="spacer" />
        <button class="btn" onClick={onClose}>取消</button>
        <button class="btn primary" onClick={() => onApply([...h])}>套用</button>
      </>
    }>
      <p class="hint">只影響這台裝置的顯示，不會變更伺服器上的表格或視圖。至少要顯示一個欄位。</p>
      <div class="column-picks">
        {columns.map((c) => {
          const on = !h.has(c.id)
          return (
            <label class="checkbox field-check" key={c.id}>
              <input type="checkbox" checked={on} disabled={on && shown <= 1} onChange={(e) => toggle(c.id, e.currentTarget.checked)} />
              <span>{c.title}</span>
            </label>
          )
        })}
      </div>
    </Modal>
  )
}
