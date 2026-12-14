interface ImportMetaEnv { readonly VITE_DEMO?: string }

/** Set at build time (vite.config.ts buildInfo). */
declare const __BUILD_INFO__: {
  version: string
  commit: string | null
  /** commit date, ISO 8601 */
  date: string | null
  /** built from a working tree with uncommitted changes */
  dirty: boolean
  repo: string
}
