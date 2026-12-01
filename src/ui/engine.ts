import { type BuildRequest, type BuildResult, runBuild } from './build';

/**
 * Runs the pipeline off the main thread and coalesces requests: while a build is running only the
 * newest pending request is kept, so dragging a slider never queues up stale work.
 */
export class Engine {
  private worker: Worker | null = null;
  private busy = false;
  private queued: BuildRequest | null = null;
  private rev = 0;
  onResult: (r: BuildResult) => void = () => {};
  onBusy: (busy: boolean) => void = () => {};
  onError: (message: string) => void = () => {};

  constructor() {
    try {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev: MessageEvent<{ rev: number; result?: BuildResult; error?: string }>) => this.done(ev.data.result, ev.data.error);
      this.worker.onerror = (ev) => {
        // module workers may be blocked (sandboxed hosts): fall back to the main thread
        console.warn('worker unavailable, building inline', ev.message);
        this.worker = null;
        const pending = this.queued ?? this.last;
        this.busy = false;
        if (pending) this.request(pending);
      };
    } catch {
      this.worker = null;
    }
  }

  private last: BuildRequest | null = null;

  get idle(): boolean {
    return !this.busy && !this.queued;
  }

  request(req: BuildRequest): void {
    if (this.busy) {
      this.queued = req;
      return;
    }
    this.busy = true;
    this.last = req;
    this.onBusy(true);
    const rev = ++this.rev;
    if (this.worker) this.worker.postMessage({ rev, req });
    else
      setTimeout(() => {
        try {
          this.done(runBuild(req));
        } catch (err) {
          this.done(undefined, String(err));
        }
      }, 0);
  }

  private done(result?: BuildResult, error?: string): void {
    this.busy = false;
    if (error) this.onError(error);
    if (result) this.onResult(result);
    const next = this.queued;
    this.queued = null;
    if (next) this.request(next);
    else this.onBusy(false);
  }
}
