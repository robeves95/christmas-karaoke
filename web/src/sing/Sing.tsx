import { useEffect, useMemo, useRef, useState } from 'react';
import { SONGBOOK } from '../../../shared/songbook.ts';
import { CHEERS, names, type Kind, type PublicEntry, type PublicState, type Song } from '../../../shared/types.ts';
import { Art, Logo, ordinal, waitWords } from '../shared/Logo.tsx';
import { useLiveState } from '../shared/live.ts';

// ---- what this phone remembers ----------------------------------------------------------------
const mem = {
  get: (k: string) => { try { return localStorage.getItem(`ck.${k}`); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(`ck.${k}`, v); } catch { /* private browsing */ } },
};
/** This phone's secret: proves which songs are its own. */
const device = (() => {
  const d = mem.get('device') ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  mem.set('device', d);
  return d;
})();
const savedIds = (): string[] => { try { return JSON.parse(mem.get('mine') ?? '[]'); } catch { return []; } };

async function send<T>(method: string, path: string, body: object = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/public${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Device': device }, body: JSON.stringify({ ...body, device }) });
  } catch { throw new Error('No signal. Check the wifi and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'That did not work. Try again.');
  return data as T;
}

export function Sing() {
  const { state, online } = useLiveState();
  const [name, setName] = useState(mem.get('name') ?? '');
  const [renaming, setRenaming] = useState(false);
  useEffect(() => { if (state) document.title = state.title; }, [state?.title]);

  if (!state) return <main className="p-page p-center"><Logo className="p-logo" /><p className="p-wait">{online ? 'Warming up…' : 'Reconnecting…'}</p></main>;
  return (
    <>
      {!online && <div className="p-offline">Reconnecting…</div>}
      {!name || renaming
        ? <Join initial={name} onDone={(n) => { mem.set('name', n); setName(n); setRenaming(false); }} />
        : <Home state={state} name={name} onRename={() => setRenaming(true)} />}
    </>
  );
}

function Join({ initial, onDone }: { initial: string; onDone: (n: string) => void }) {
  const [name, setName] = useState(initial);
  const clean = name.replace(/\s+/g, ' ').trim();
  return (
    <main className="p-page p-center">
      <Logo className="p-logo" />
      <form className="p-card" onSubmit={(e) => { e.preventDefault(); if (clean.length >= 2) onDone(clean); }}>
        <span className="p-eyebrow">Fancy a sing?</span>
        <h1>What's your name?</h1>
        <p>It goes up on the big screen when it's your turn, so make it one the room will know.</p>
        <input className="p-input" autoFocus maxLength={24} value={name} placeholder="e.g. Auntie Sue" autoComplete="given-name" aria-label="Your name"
          onChange={(e) => setName(e.target.value)} />
        <button className="p-btn p-btn-go" disabled={clean.length < 2}>Pick a song</button>
      </form>
    </main>
  );
}

function Home({ state, name, onRename }: { state: PublicState; name: string; onRename: () => void }) {
  const [mine, setMine] = useState(savedIds);
  const [picked, setPicked] = useState<Song | null>(null);
  const [toast, setToast] = useState('');
  const flash = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = (t: string) => { setToast(t); clearTimeout(flash.current); flash.current = setTimeout(() => setToast(''), 3500); };

  const waiting = state.queue.map((e, i) => ({ e, i })).filter(({ e }) => mine.includes(e.id));
  const onNow = state.now && mine.includes(state.now.id) ? state.now : null;
  const full = waiting.length >= state.maxWaiting;

  // Buzz when it is nearly your turn.
  const alert = onNow && state.phase === 'upnext' ? `on:${onNow.id}` : waiting[0]?.i === 0 ? `next:${waiting[0].e.id}` : '';
  const last = useRef(alert);
  useEffect(() => {
    if (alert && alert !== last.current) navigator.vibrate?.(alert.startsWith('on') ? [200, 100, 200, 100, 500] : [200, 100, 200]);
    last.current = alert;
  }, [alert]);

  const cancel = async (e: PublicEntry) => {
    if (!confirm(`Take "${e.song.title}" out of the queue?`)) return;
    try { await send('DELETE', `/signup/${e.id}`); say('Gone. Pick another!'); } catch (err) { say((err as Error).message); }
  };

  return (
    <main className="p-page">
      <header className="p-top">
        <Logo className="p-top-logo" />
        <button className="p-who" onClick={onRename}><strong>{name}</strong><span>Not you? Change</span></button>
      </header>

      {onNow && state.phase === 'upnext' && (
        <div className="p-banner p-on"><strong>You're on!</strong><span>Get up there: {onNow.song.title}</span></div>
      )}
      {onNow && state.phase === 'applause' && <div className="p-banner p-on"><strong>Take a bow!</strong><span>{onNow.cheers} cheers from the room</span></div>}
      {waiting.map(({ e, i }) => (
        <div key={e.id} className={`p-mine ${i === 0 ? 'next' : ''}`}>
          <b className="p-mine-n">{i + 1}</b>
          <div className="p-mine-body">
            <strong>{e.song.title}</strong>
            <span>{i === 0 ? "You're next! Stay close" : `You're ${ordinal(i + 1)} · ${waitWords(e.waitSec)}`}{e.kind === 'duo' ? ` · ${names(e.singers)}` : ''}</span>
          </div>
          <button className="p-x" onClick={() => cancel(e)} aria-label={`Cancel ${e.song.title}`}>✕</button>
        </div>
      ))}

      {state.now && !onNow && (state.phase === 'singing' || state.phase === 'applause') && <Cheer state={state} />}

      {state.phase === 'finale'
        ? <div className="p-card p-in"><h1>That's all, folks!</h1><p>{state.sung.length} songs sung. Merry Christmas, {name}!</p></div>
        : !state.signupsOpen
          ? <div className="p-card"><h1>Sign-ups are closed</h1><p>The queue is full for now. Ask the host if you're desperate for one more.</p></div>
          : full
            ? <div className="p-card p-in"><h1>You're in!</h1><p>That's {waiting.length === 1 ? 'your song' : `${waiting.length} songs`} in the queue. Pick another once you've sung. Keep this page open: it buzzes when you're next.</p></div>
            : <Picker key={mine.length} onPick={setPicked} again={waiting.length > 0} />}

      <Queue state={state} mine={mine} />

      <nav className="p-links"><a href="/display">TV</a><a href="/admin">Host</a></nav>

      {picked && (
        <Confirm song={picked} name={name} onClose={() => setPicked(null)} onDone={(id) => {
          const next = [...mine, id].slice(-30);
          mem.set('mine', JSON.stringify(next));
          setMine(next);
          setPicked(null);
          navigator.vibrate?.(60);
          say("You're in the queue!");
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }} />
      )}
      {toast && <div className="p-toast" role="status">{toast}</div>}
    </main>
  );
}

function Picker({ onPick, again }: { onPick: (s: Song) => void; again: boolean }) {
  const [q, setQ] = useState('');
  const [songs, setSongs] = useState<Song[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState(SONGBOOK[0].key);
  const clean = q.trim();

  useEffect(() => {
    if (clean.length < 2) { setSongs(null); setBusy(false); return; }
    setBusy(true);
    const stop = new AbortController();
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/public/songs?q=${encodeURIComponent(clean)}`, { signal: stop.signal });
        setSongs(((await r.json()) as { songs?: Song[] }).songs ?? []);
        setBusy(false);
      } catch { if (!stop.signal.aborted) { setSongs([]); setBusy(false); } }
    }, 350);
    return () => { clearTimeout(t); stop.abort(); };
  }, [clean]);

  const section = useMemo(() => SONGBOOK.find((s) => s.key === tab)!, [tab]);
  return (
    <section className="p-card p-picker">
      <h1>{again ? 'Pick another?' : 'Pick your song'}</h1>
      <div className="p-search">
        <input className="p-input" type="search" value={q} placeholder="Song or artist" aria-label="Search for a song or artist" enterKeyHint="search"
          autoComplete="off" autoCorrect="off" spellCheck={false} onChange={(e) => setQ(e.target.value)} />
        {q && <button className="p-clear" onClick={() => setQ('')} aria-label="Clear search">✕</button>}
      </div>
      {clean.length < 2 ? (
        <>
          <p className="p-small">Stuck? Have a flick through these.</p>
          <div className="p-chips">
            {SONGBOOK.map((s) => <button key={s.key} className={s.key === tab ? 'on' : ''} onClick={() => setTab(s.key)}>{s.name}</button>)}
          </div>
          <Songs songs={section.songs.map(([title, artist]) => ({ title, artist, art: null }))} onPick={onPick} />
        </>
      ) : (
        <>
          {!songs && <p className="p-small">Looking…</p>}
          {songs && <div className={busy ? 'p-stale' : ''}><Songs songs={songs} onPick={onPick} /></div>}
          {songs && !busy && (
            <button className="p-typed" onClick={() => onPick({ title: clean, artist: '', art: null })}>
              {songs.length ? "Not there?" : 'No luck finding that.'} <b>Ask for "{clean}" anyway</b>
            </button>
          )}
        </>
      )}
    </section>
  );
}

function Songs({ songs, onPick }: { songs: Song[]; onPick: (s: Song) => void }) {
  return (
    <ul className="p-songs">
      {songs.map((s) => (
        <li key={`${s.title}|${s.artist}`}><button onClick={() => onPick(s)}>
          <Art song={s} size={48} />
          <span><strong>{s.title}</strong><em>{s.artist}</em></span>
          <i aria-hidden>+</i>
        </button></li>
      ))}
    </ul>
  );
}

function Confirm({ song, name, onClose, onDone }: { song: Song; name: string; onClose: () => void; onDone: (id: string) => void }) {
  const [kind, setKind] = useState<Kind>('solo');
  const [partner, setPartner] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', esc); document.body.style.overflow = ''; };
  }, []);
  return (
    <div className="p-sheet-back" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="p-sheet" role="dialog" aria-modal="true" aria-label={`Sign up to sing ${song.title}`} onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setErr('');
        try { onDone((await send<{ id: string }>('POST', '/signup', { kind, singers: kind === 'duo' ? [name, partner] : [name], song })).id); }
        catch (e2) { setErr((e2 as Error).message); setBusy(false); }
      }}>
        <div className="p-sheet-song">
          <Art song={song} size={72} />
          <div><strong>{song.title}</strong><em>{song.artist}</em></div>
          <button type="button" className="p-x" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="p-kind" role="radiogroup" aria-label="Solo or duo">
          <button type="button" role="radio" aria-checked={kind === 'solo'} className={kind === 'solo' ? 'on' : ''} onClick={() => setKind('solo')}><b>🎤</b>Solo<small>Just me</small></button>
          <button type="button" role="radio" aria-checked={kind === 'duo'} className={kind === 'duo' ? 'on' : ''} onClick={() => setKind('duo')}><b>👯</b>Duo<small>Me and a mate</small></button>
        </div>
        {kind === 'duo' && (
          <label className="p-field"><span>Who's singing with you?</span>
            <input className="p-input" autoFocus maxLength={24} value={partner} placeholder="e.g. Uncle Dave" autoComplete="off" onChange={(e) => setPartner(e.target.value)} />
          </label>
        )}
        {err && <div className="p-error" role="alert">{err}</div>}
        <button className="p-btn p-btn-go" disabled={busy || (kind === 'duo' && partner.trim().length < 2)}>{busy ? 'Adding…' : kind === 'duo' ? 'Put us in the queue' : 'Put me in the queue'}</button>
      </form>
    </div>
  );
}

function Cheer({ state }: { state: PublicState }) {
  const [pops, setPops] = useState<{ id: number; e: string; x: number }[]>([]);
  const n = useRef(0);
  const cheer = (e: string) => {
    void send('POST', '/cheer', { emoji: e }).catch(() => undefined);
    navigator.vibrate?.(12);
    const id = ++n.current;
    setPops((p) => [...p.slice(-14), { id, e, x: 10 + Math.random() * 80 }]);
    setTimeout(() => setPops((p) => p.filter((x) => x.id !== id)), 1100);
  };
  return (
    <section className="p-card p-now">
      <span className="p-eyebrow">{state.phase === 'applause' ? 'Give it up for' : 'On stage now'}</span>
      <strong>{names(state.now!.singers)}</strong>
      <em>{state.now!.song.title}</em>
      <div className="p-cheers">
        {CHEERS.map((e) => <button key={e} onClick={() => cheer(e)} aria-label={`Send ${e}`}>{e}</button>)}
      </div>
      <p className="p-small">Tap away: it goes up on the big screen.</p>
      {pops.map((p) => <span key={p.id} className="p-pop" style={{ left: `${p.x}%` }} aria-hidden>{p.e}</span>)}
    </section>
  );
}

function Queue({ state, mine }: { state: PublicState; mine: string[] }) {
  const { queue, now } = state;
  const show = now && state.phase !== 'applause';
  return (
    <section className="p-card p-queue">
      <h2>The queue <span>{queue.length} waiting</span></h2>
      {show && <div className="p-q on"><b>🎤</b><div><strong>{names(now.singers)}</strong><em>{now.song.title}</em></div></div>}
      {!queue.length && !show && <p>Nobody yet. Be the brave one!</p>}
      {queue.map((e, i) => (
        <div key={e.id} className={`p-q ${mine.includes(e.id) ? 'me' : ''}`}><b>{i + 1}</b>
          <div><strong>{names(e.singers)}</strong><em>{e.song.title}{e.song.artist && ` · ${e.song.artist}`}</em></div></div>
      ))}
    </section>
  );
}
