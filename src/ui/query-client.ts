import { isNextcloudBuild, ncConfig } from '../nextcloud'
import type { WorkerRequest, WorkerResponse } from '../workers/protocol'

type Pending = (r: WorkerResponse) => void
type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never

/** Single shared query worker. */
class QueryClient {
  private worker: Worker | null = null
  private seq = 0
  private pending = new Map<number, Pending>()

  private ensure(): Worker {
    if (this.worker) return this.worker
    // Nextcloud app build: load the worker from the app route, so the service worker
    // (whose scope is the app route) can serve it offline
    const ncWorker = isNextcloudBuild ? ncConfig()?.worker : undefined
    this.worker = ncWorker
      ? new Worker(ncWorker, { type: 'module' })
      : new Worker(new URL('../workers/query.worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const cb = this.pending.get(e.data.reqId)
      if (cb) { this.pending.delete(e.data.reqId); cb(e.data) }
    }
    return this.worker
  }

  /** Fire-and-forget (no response expected). */
  post(msg: DistributiveOmit<WorkerRequest, 'reqId'>) {
    this.ensure().postMessage({ ...msg, reqId: 0 } as WorkerRequest)
  }

  send(msg: DistributiveOmit<WorkerRequest, 'reqId'>): Promise<WorkerResponse> {
    const reqId = ++this.seq
    return new Promise((resolve) => {
      this.pending.set(reqId, resolve)
      this.ensure().postMessage({ ...msg, reqId } as WorkerRequest)
    })
  }
}

export const queryClient = new QueryClient()
