/// <reference lib="webworker" />
import { type BuildRequest, runBuild } from './build';

self.onmessage = (ev: MessageEvent<{ rev: number; req: BuildRequest }>) => {
  const { rev, req } = ev.data;
  try {
    (self as unknown as Worker).postMessage({ rev, result: runBuild(req) });
  } catch (err) {
    (self as unknown as Worker).postMessage({ rev, error: String((err as Error)?.stack ?? err) });
  }
};
