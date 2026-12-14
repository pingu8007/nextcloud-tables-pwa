// Actions of the open table or view, shown in the header (the toolbar keeps only what
// changes how the data is viewed: search, filter, sort). The table screen publishes them.
import type { IconName } from './icons'

export interface HeaderAction {
  icon: IconName
  label: string
  run: () => void
  /** why it cannot be used now (shown as its tooltip and in the menu); undefined = usable */
  disabledReason?: string
  pressed?: boolean
}

export interface HeaderActions {
  /** always shown (disabled with a reason when rows cannot be added) */
  add: HeaderAction
  /** shown in this order when there is room, else in the "more" menu */
  optional: HeaderAction[]
  /** the most recently changed cached row, for the info dialog */
  dataEdit?: { by: string; at: string } | null
}
