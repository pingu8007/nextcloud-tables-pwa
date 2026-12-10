// Why the current table or view cannot be edited. Shown on the read-only badge in the
// header and in the row dialog.
import type { NodeMeta } from '../lib/types'

/**
 * Views are always read-only here: a row added or changed in a view can fall outside the
 * view's filter and vanish, and a user without access to the table cannot reach it again.
 */
export function readOnlyReasons(node: NodeMeta, online: boolean, unreachable = false): string[] {
  const reasons: string[] = []
  const p = node.permissions
  if (node.type === 'view') {
    reasons.push('這是檢視。在檢視中新增或修改的資料，可能因為不符合檢視的條件而從畫面上消失，所以本 app 不提供在檢視中編輯。需要編輯時，請開啟原本的表格，或使用 Nextcloud 網頁版。')
  } else if (p && !p.create && !p.update && !p.delete) {
    reasons.push('你對這個表格沒有編輯權限，只能檢視。需要編輯時，請聯絡表格擁有者。')
  }
  if (!online) reasons.push('目前離線。離線時只能檢視，連線後即可編輯。')
  else if (unreachable) reasons.push('目前無法連線到伺服器，只能檢視。恢復連線後即可編輯，可按右上角的同步按鈕再試一次。')
  return reasons
}
