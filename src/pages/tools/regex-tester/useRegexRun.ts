import { useEffect, useRef, useState } from 'react';
import type { RegexRunResult } from '@lib/regex-utils';
import type { RegexWorkerRequest } from '@lib/regex.worker';
import RegexWorker from '@lib/regex.worker?worker';

export const TIMEOUT_MS = 2000;

export type RegexRunState =
  | { status: 'ok'; result: RegexRunResult }
  | { status: 'timeout' };

export type RegexRunRequest = Omit<RegexWorkerRequest, 'id'>;

/** Runs the regex in a worker, restarting it if a run takes too long (catastrophic backtracking). */
export default function useRegexRun(request: RegexRunRequest): RegexRunState {
  const workerRef = useRef<Worker | null>(null);
  const idRef = useRef(0);
  const [state, setState] = useState<RegexRunState>({ status: 'ok', result: { matches: [], truncated: false } });

  useEffect(() => () => {
    workerRef.current?.terminate();
    workerRef.current = null;
  }, []);

  useEffect(() => {
    if (!workerRef.current) workerRef.current = new RegexWorker();
    const worker = workerRef.current;
    const id = ++idRef.current;
    const timer = setTimeout(() => {
      if (idRef.current !== id) return;
      worker.terminate();
      workerRef.current = null;
      setState({ status: 'timeout' });
    }, TIMEOUT_MS);
    const onMessage = (e: MessageEvent<{ id: number; result: RegexRunResult }>) => {
      if (e.data.id !== id) return;
      clearTimeout(timer);
      setState({ status: 'ok', result: e.data.result });
    };
    worker.addEventListener('message', onMessage);
    const message: RegexWorkerRequest = { ...request, id };
    worker.postMessage(message);
    return () => {
      clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
    };
  }, [request]);

  return state;
}
