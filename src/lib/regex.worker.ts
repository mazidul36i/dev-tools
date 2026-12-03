import { runRegex, type RegexRunOptions } from './regex-utils';

export interface RegexWorkerRequest extends RegexRunOptions {
  id: number;
  pattern: string;
  flags: string;
  text: string;
}

// Runs user-supplied patterns off the main thread so catastrophic
// backtracking can be stopped by terminating the worker.
self.onmessage = (e: MessageEvent<RegexWorkerRequest>) => {
  const { id, pattern, flags, text, ...options } = e.data;
  const result = runRegex(pattern, flags, text, options);
  (self as unknown as Worker).postMessage({ id, result });
};
