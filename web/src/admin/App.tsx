import { useCallback, useEffect, useRef, useState } from 'react';
import type { Overview } from '../../../shared/types.ts';
import { api, setUnauthorizedHandler, token } from '../shared/api.ts';
import { useLiveState } from '../shared/live.ts';
import { Logo } from '../shared/Logo.tsx';
import { Announcer } from './Announcer.tsx';
import { Live } from './Live.tsx';
import { Settings } from './Settings.tsx';
import { Sung } from './Sung.tsx';
import { ToastHost, toast } from './toast.tsx';

type Tab = 'live' | 'sung' | 'announcer' | 'settings';
const TABS: Record<Tab, string> = { live: 'Live', sung: 'Sung', announcer: 'Announcer', settings: 'Settings' };

export function App() {
  const [authed, setAuthed] = useState(!!token.get());
  useEffect(() => setUnauthorizedHandler(() => setAuthed(false)), []);
  return (
    <>
      {authed ? <Shell onLogout={() => { token.clear(); setAuthed(false); }} /> : <Login onDone={() => setAuthed(true)} />}
      <ToastHost />
    </>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <main className="login">
      <Logo className="login-logo" />
      <form className="login-card" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setErr('');
        try {
          token.set((await api<{ token: string }>('POST', '/auth/login', { password: pw })).token);
          onDone();
        } catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
      }}>
        <label className="field"><span>Host password</span>
          <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" /></label>
        {err && <div className="form-error">{err}</div>}
        <button className="btn btn-hot btn-lg" disabled={busy || !pw}>{busy ? 'Checking…' : 'Log in'}</button>
      </form>
      <a href="/" className="link">Just here to sing?</a>
    </main>
  );
}

function Shell({ onLogout }: { onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>(() => { const h = location.hash.slice(1) as Tab; return h in TABS ? h : 'live'; });
  const [ov, setOv] = useState<Overview | null>(null);
  const { state } = useLiveState();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const refresh = useCallback(async () => {
    try { setOv(await api<Overview>('GET', '/admin/overview')); } catch (e) { toast((e as Error).message); }
  }, []);
  // Refetch whenever the live state changes (sign-ups, songs ending, another host).
  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(refresh, 100);
  }, [state, refresh]);
  useEffect(() => { history.replaceState(null, '', `#${tab}`); }, [tab]);

  return (
    <div className="shell">
      <header className="topbar">
        <a href="/" className="topbar-logo"><Logo /></a>
        <nav className="tabs">
          {(Object.keys(TABS) as Tab[]).map((t) => <button key={t} className={`tab ${tab === t ? 'on' : ''}`} onClick={() => setTab(t)}>{TABS[t]}</button>)}
        </nav>
        <div className="topbar-right">
          <a className="btn" href="/poster" target="_blank" rel="noreferrer">Print QR ↗</a>
          <a className="btn" href="/display" target="_blank" rel="noreferrer">Open TV ↗</a>
          <button className="btn" onClick={onLogout}>Log out</button>
        </div>
      </header>
      <main className="content">
        {!ov ? <div className="empty">Loading…</div>
          : tab === 'live' ? <Live ov={ov} refresh={refresh} goSettings={() => setTab('settings')} />
          : tab === 'sung' ? <Sung ov={ov} refresh={refresh} />
          : tab === 'announcer' ? <Announcer queue={ov.state.queue.length} />
          : <Settings ov={ov} refresh={refresh} />}
      </main>
    </div>
  );
}
