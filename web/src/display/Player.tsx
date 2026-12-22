import { useEffect, useRef, useState } from 'react';
import type { PublicState, TvPlayerState } from '../../../shared/types.ts';
import { captionsOff, loadYouTube, YT_STATE, type YTPlayer } from '../shared/youtube.ts';

const screenId = crypto.getRandomValues(new Uint32Array(3)).join('-');

/** Plays the current song and tells the server how it is going. One player lives for the whole night, so the
 *  click that started the TV keeps counting as permission to play sound. Only the main screen plays anything. */
export function Player({ state, started, onMain }: { state: PublicState; started: boolean; onMain: (main: boolean) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const yt = useRef<YTPlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [main, setMain] = useState(false);
  const [stuck, setStuck] = useState(false);
  /** What is loaded now, and how it is doing. */
  const now = useRef({ entryId: '', videoId: '', seek: -1, player: 'idle' as TvPlayerState, error: 0 });
  const beat = useRef<() => void>(() => undefined);

  const want = started && main && state.phase === 'singing' && state.now?.videoId ? state.now : null;
  const { seek, paused, volume, resumeAt } = state.player;

  useEffect(() => {
    if (!started) return;
    let gone = false;
    let retry: ReturnType<typeof setTimeout>;
    const make = () => loadYouTube().then((YT) => {
      if (gone || !host.current) return;
      const el = document.createElement('div');
      host.current.replaceChildren(el);
      const p = new YT.Player(el, {
        width: '100%', height: '100%',
        playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, rel: 0, playsinline: 1, iv_load_policy: 3, origin: location.origin },
        events: {
          onReady: () => { if (!gone) { yt.current = p; setReady(true); } },
          onApiChange: () => captionsOff(p),
          onStateChange: ({ data }) => {
            const n = now.current;
            if (!n.videoId) return;
            if (data === YT_STATE.playing) { n.player = 'playing'; n.error = 0; setStuck(false); captionsOff(p); }
            else if (data === YT_STATE.paused) n.player = 'paused';
            else if (data === YT_STATE.ended) n.player = 'ended';
            else if (data === YT_STATE.buffering) n.player = 'loading';
            beat.current();
          },
          onError: ({ data }) => { if (now.current.videoId) { now.current.player = 'error'; now.current.error = data; beat.current(); } },
        },
      });
    }).catch(() => { if (!gone) retry = setTimeout(make, 4000); });
    void make();
    return () => { gone = true; clearTimeout(retry); yt.current?.destroy(); yt.current = null; };
  }, [started]);

  // Load, jump or stop.
  const key = want ? `${want.id}|${want.videoId}|${seek.n}` : '';
  useEffect(() => {
    const p = yt.current;
    if (!ready || !p) return;
    const n = now.current;
    setStuck(false);
    if (!want) {
      if (n.videoId) p.stopVideo();
      now.current = { entryId: '', videoId: '', seek: -1, player: 'idle', error: 0 };
      return;
    }
    const same = n.entryId === want.id && n.videoId === want.videoId && n.player !== 'error' && n.player !== 'ended';
    now.current = { entryId: want.id, videoId: want.videoId!, seek: seek.n, player: 'loading', error: 0 };
    p.unMute();
    p.setVolume(volume);
    if (same) { p.seekTo(resumeAt, true); p.playVideo(); }
    else p.loadVideoById({ videoId: want.videoId!, startSeconds: Math.floor(resumeAt) });
    // Browsers silently refuse to play sound on a page nobody has clicked.
    const t = setTimeout(() => { if (now.current.player === 'loading') setStuck(true); }, 7000);
    return () => clearTimeout(t);
  }, [key, ready]);

  useEffect(() => {
    if (!ready || !key) return;
    if (paused) yt.current?.pauseVideo();
    else if (now.current.player === 'paused') yt.current?.playVideo();
  }, [paused, key, ready]);
  useEffect(() => { if (ready) yt.current?.setVolume(volume); }, [volume, ready]);

  // Tell the server where we are: every second during a song, now and then otherwise.
  useEffect(() => {
    if (!started) return;
    let timer: ReturnType<typeof setTimeout>;
    let gone = false;
    const report = async () => {
      clearTimeout(timer);
      const n = now.current;
      const p = yt.current;
      try {
        const res = await fetch('/api/public/tv', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: screenId, entryId: n.entryId, videoId: n.videoId, seek: n.seek, player: n.player, error: n.error,
            time: n.videoId ? p?.getCurrentTime() ?? 0 : 0, duration: n.videoId ? p?.getDuration() ?? 0 : 0,
          }),
        });
        if (res.ok && !gone) { const m = (await res.json()).main === true; setMain(m); onMain(m); }
      } catch { /* offline: carry on playing */ }
      clearTimeout(timer);
      if (!gone) timer = setTimeout(report, now.current.videoId ? 1000 : 4000);
    };
    beat.current = () => { void report(); };
    void report();
    const bye = () => { navigator.sendBeacon('/api/public/tv/bye', screenId); };
    window.addEventListener('pagehide', bye);
    return () => { gone = true; clearTimeout(timer); window.removeEventListener('pagehide', bye); };
  }, [started]);

  return (
    <div className={`video ${want ? 'on' : ''} ${state.player.fullVideo ? 'full' : ''}`}>
      <div className="video-host" ref={host} />
      {want && paused && <div className="video-paused">Paused</div>}
      {want && stuck && <button className="video-stuck" onClick={() => { yt.current?.playVideo(); setStuck(false); }}>Click here to start the song</button>}
    </div>
  );
}
