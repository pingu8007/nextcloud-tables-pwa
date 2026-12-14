// Shares of a table or view. Listing and changing them needs the manage permission and a
// connection; nothing about shares is cached. API v1 has CORS; finding users and groups
// to share with uses the OCS autocomplete, which cross-origin needs CORS for OCS.
import type { ApiShare, SharePermission, SharePermissions } from './api'
import { clientFor } from './auth'
import { assertSessionUser } from './sync'
import type { Account, NodeMeta } from './types'

export type Share = ApiShare

async function before(acc: Account) {
  if (acc.authType === 'session') await assertSessionUser(acc)
}

export async function listShares(acc: Account, node: NodeMeta): Promise<Share[]> {
  const list = await clientFor(acc).listShares(node.type, node.id)
  // a table's list holds only its own shares; keep users before groups, then by name
  return list.sort((a, b) => a.receiverType.localeCompare(b.receiverType) * -1 ||
    (a.receiverDisplayName ?? a.receiver).localeCompare(b.receiverDisplayName ?? b.receiver))
}

/** Read is implied by the other permissions; Tables requires it for every share. */
export const DEFAULT_PERMISSIONS: SharePermissions = {
  permissionRead: true, permissionCreate: false, permissionUpdate: false, permissionDelete: false, permissionManage: false,
}

export async function addShare(acc: Account, node: NodeMeta, receiver: string, receiverType: 'user' | 'group', p: SharePermissions) {
  await before(acc)
  return clientFor(acc).createShare({ nodeType: node.type, nodeId: node.id, receiver, receiverType, ...p })
}

export async function setSharePermission(acc: Account, share: Share, which: SharePermission, on: boolean) {
  await before(acc)
  return clientFor(acc).updateSharePermission(share.id, which, on)
}

export async function removeShare(acc: Account, share: Share) {
  await before(acc)
  await clientFor(acc).deleteShare(share.id)
}

export async function searchSharees(acc: Account, search: string) {
  return (await clientFor(acc).searchSharees(search)).filter((x) => !(x.type === 'user' && x.id === acc.userId))
}
