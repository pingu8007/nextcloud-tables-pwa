// Changes to the structure of tables (title, emoji, archive state; columns later). Like
// row edits they need a connection and go to the server at once; the cache is updated
// from the server's answer, then a sync brings the rest (views, row counts) up to date.
//
// Tables are archived, never deleted, from this app: deleting removes all rows, columns
// and views on the server, and Tables has no trash to restore them from.
import { tableToNode } from './api'
import { clientFor } from './auth'
import { emit } from './bus'
import { nodeKey, reqP, tx } from './db'
import { assertSessionUser, syncAccount } from './sync'
import type { Account, NodeMeta } from './types'

/** Templates of Tables 2.5 (TableTemplateService); 'custom' is an empty table. */
export const TABLE_TEMPLATES = [
  { name: 'custom', label: '空白表格', emoji: '' },
  { name: 'todo', label: '待辦清單', emoji: '✅' },
  { name: 'members', label: '成員', emoji: '🫂' },
  { name: 'customers', label: '客戶', emoji: '💼' },
  { name: 'vacation-requests', label: '休假申請', emoji: '🏝' },
  { name: 'weight', label: '體重記錄', emoji: '📉' },
] as const

/** Whether the user may change the structure of a node (owner, or shared with manage). */
export const canManage = (node: NodeMeta) => node.type === 'table' && (!node.permissions || node.permissions.manage)

async function before(acc: Account) {
  // Nextcloud app build: never write with another user's session
  if (acc.authType === 'session') await assertSessionUser(acc)
}

async function storeNode(acc: Account, n: NodeMeta) {
  await tx('nodes', 'readwrite', async (t) => {
    const prev = await reqP(t.objectStore('nodes').get(n.key) as IDBRequest<NodeMeta | undefined>)
    // fields the answer lacks keep their cached value
    const merged: Record<string, unknown> = { ...prev }
    for (const [k, v] of Object.entries(n)) if (v !== undefined) merged[k] = v
    t.objectStore('nodes').put(prev ? { ...merged, offline: prev.offline, lastSyncedAt: prev.lastSyncedAt } : n)
  })
  emit({ type: 'nodes', acc: acc.id })
}

/** Create a table and download it; resolves with its node key. */
export async function createTable(acc: Account, title: string, emoji: string, template: string): Promise<string> {
  await before(acc)
  const t = await clientFor(acc).createTable(title.trim(), emoji.trim() || null, template)
  const node = tableToNode(acc.id, acc.userId, t)
  await storeNode(acc, node)
  // a template brings columns and rows: fetch them, and refresh the list in the same run
  await syncAccount(acc.id, { nav: true, pull: [node.key], wait: true }).catch(() => {})
  return nodeKey(acc.id, 'table', t.id)
}

export async function updateTable(acc: Account, node: NodeMeta, patch: Partial<{ title: string; emoji: string; archived: boolean }>): Promise<void> {
  if (!canManage(node)) throw new Error('no manage permission')
  await before(acc)
  const t = await clientFor(acc).updateTable(node.id, {
    title: (patch.title ?? node.title).trim(),
    emoji: (patch.emoji ?? node.emoji ?? '').trim() || null,
    archived: patch.archived ?? node.archived,
  })
  await storeNode(acc, tableToNode(acc.id, acc.userId, t, node))
}
