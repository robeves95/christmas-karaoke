import { useEffect, useRef, useState } from 'react';
import type { PublicState } from '../../../shared/types.ts';

export interface Cheer { emojis: string[]; total: number }

/** The live state over a stream, with polling when the stream drops. `offset` = server clock minus ours. */
export function useLiveState(opts: { tv?: boolean; onCheer?: (c: Cheer) => void } = {}) {
  const [state, setState] = useState<PublicState | null>(null);
  const [online, setOnline] = useState(true);
  const offset = useRef(0);
  const onCheer = useRef(opts.onCheer);
  onCheer.current = opts.onCheer;
  const url = `/api/public/stream${opts.tv ? '?tv=1' : ''}`;

  useEffect(() => {
    let es: EventSource | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let newest = 0;
    let heard = Date.now();
    const accept = (s: PublicState) => {
      // A slow fetch can land after a newer live update: never go backwards.
      if (s.serverTime < newest) return;
      newest = s.serverTime;
      offset.current = s.serverTime - Date.now();
      setState(s);
      setOnline(true);
    };
    const fetchOnce = async () => {
      try {
        const r = await fetch('/api/public/state');
        if (!r.ok) throw new Error();
        accept(await r.json());
      } catch { setOnline(false); }
    };
    const connect = () => {
      es?.close();
      heard = Date.now();
      es = new EventSource(url);
      es.addEventListener('state', (e) => { heard = Date.now(); accept(JSON.parse((e as MessageEvent).data)); });
      es.addEventListener('cheer', (e) => { heard = Date.now(); onCheer.current?.(JSON.parse((e as MessageEvent).data)); });
      es.addEventListener('ping', () => { heard = Date.now(); });
      es.onopen = () => { heard = Date.now(); if (poll) { clearInterval(poll); poll = null; } };
      es.onerror = () => {
        setOnline(false);
        void fetchOnce();
        poll ??= setInterval(fetchOnce, 3000);
        // After an error page (a deploy, say) the browser gives up for good: start again.
        if (es?.readyState === EventSource.CLOSED) setTimeout(() => { if (es?.readyState === EventSource.CLOSED) connect(); }, 3000);
      };
    };
    connect();
    // The server pings every 15 seconds. Silence for much longer means the connection died quietly.
    const watchdog = setInterval(() => {
      if (Date.now() - heard < 40_000) return;
      void fetchOnce();
      connect();
    }, 5000);
    // Phones sleep: catch up the moment the page is looked at again.
    const wake = () => {
      if (document.visibilityState !== 'visible') return;
      void fetchOnce();
      if (Date.now() - heard > 20_000) connect();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      const old = es; es = null; old?.close();
      clearInterval(watchdog); if (poll) clearInterval(poll);
      document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake);
    };
  }, [url]);

  return { state, online, offset };
}
