import { useEffect, useRef, useState } from 'react';
import type { AnnouncerView, LineKind } from '../../../shared/types.ts';
import { api } from '../shared/api.ts';
import { toast } from './toast.tsx';

type Line = AnnouncerView['lines'][number];
interface Voice { voiceId: string; name: string; category: string }

const GROUPS: { kind: LineKind; title: string; help: string }[] = [
  { kind: 'callup', title: 'Next up', help: "Stop just before the name: it is joined on the end by itself." },
  { kind: 'again', title: 'Before saying it again', help: 'One of these goes between the two readings.' },
  { kind: 'applause', title: 'Round of applause', help: 'Said as each song ends, picked at random. Delete any that are too cheeky for your crowd.' },
];
const STATUS: Record<Line['status'], string> = { ready: '✓ Recorded', stale: 'Changed: record it again', missing: 'Not recorded yet' };

/** One player, so only one clip plays at a time. */
const player = new Audio();
const play = (url: string) => { player.src = url; player.play().catch((e) => toast(`Couldn't play it: ${(e as Error).message}`)); };

export function Announcer({ queue }: { queue: number }) {
  const [view, setView] = useState<AnnouncerView | null>(null);
  const [voices, setVoices] = useState<Voice[] | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const cancel = useRef(false);

  const call = async (method: string, path: string, body?: object, ok?: string) => {
    try { const v = await api<AnnouncerView>(method, `/admin/announcer${path}`, body); setView(v); if (ok) toast(ok, 'ok'); return v; }
    catch (e) { toast((e as Error).message); return null; }
  };
  const put = async (body: object, ok?: string) => { setBusy(true); const v = await call('PUT', '', body, ok); setBusy(false); return !!v; };
  useEffect(() => { void call('GET', ''); }, [queue]);
  useEffect(() => () => { player.pause(); cancel.current = true; }, []);
  // Names are recorded in the background: keep the count up to date.
  const naming = !!view && view.names.ready < view.names.total;
  useEffect(() => { if (!naming) return; const t = setInterval(() => { void call('GET', ''); }, 3000); return () => clearInterval(t); }, [naming]);
  useEffect(() => {
    if (!view?.hasKey) return;
    api<Voice[]>('GET', '/admin/announcer/voices').then(setVoices, (e) => toast((e as Error).message));
  }, [view?.hasKey]);
  if (!view) return <div className="empty">Loading…</div>;

  const todo = view.lines.filter((l) => l.status !== 'ready');
  const canRecord = view.hasKey && !!view.voiceId;
  const recordAll = async () => {
    cancel.current = false;
    const list = [...todo];
    let done = 0;
    setProgress({ done, total: list.length });
    const worker = async () => {
      for (let l = list.shift(); l && !cancel.current; l = list.shift()) {
        if (!(await call('POST', `/lines/${l.id}/record`))) { cancel.current = true; return; }
        setProgress((p) => p && { ...p, done: ++done });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    // Three at once can answer out of order: finish with the true picture.
    await call('GET', '');
    setProgress(null);
    if (done) toast(`Recorded ${done} line${done === 1 ? '' : 's'}`, 'ok');
  };
  const tick = (k: 'callUpTwice' | 'applauseTwice', title: string, text: string) => (
    <label className="check"><input type="checkbox" checked={view[k]} disabled={busy} onChange={(e) => put({ [k]: e.target.checked })} />
      <span><strong>{title}</strong><br />{text}</span></label>
  );

  return (
    <div className="settings">
      <section className="panel">
        <div className="queue-head">
          <h3>The announcer</h3>
          <button className={`btn ${view.enabled ? 'btn-ok' : ''}`} aria-pressed={view.enabled} disabled={busy} onClick={() => put({ enabled: !view.enabled })}>{view.enabled ? '● Announcer is on' : '○ Announcer is off'}</button>
        </div>
        <p className="help">Calls the next singers up by name, and gets them a round of applause when the song ends, through the TV's speakers. Record the lines below before the night.
          Each singer's name is recorded by itself as they get near the front.</p>
        {view.error && <p className="form-error">Names: {view.error}</p>}

        <div className="form-grid">
          <form className="field wide" onSubmit={async (e) => { e.preventDefault(); if (await put({ apiKey: key }, 'Key saved')) setKey(''); }}>
            <span>ElevenLabs API key</span>
            <div className="row">
              <input className="plain-input" type="password" autoComplete="off" value={key} aria-label="ElevenLabs API key" placeholder={view.hasKey ? 'Saved. Paste a new one to replace it.' : 'sk_…'} onChange={(e) => setKey(e.target.value)} />
              <button className="btn" disabled={busy || !key.trim()}>{busy ? 'Checking…' : 'Save key'}</button>
            </div>
            <small>From elevenlabs.io → Developers → API keys. It needs Text to Speech, and Voices (read). The one from Bongo Bingo works here too.</small>
          </form>
          <label className="field"><span>Voice</span>
            <select value={view.voiceId ?? ''} disabled={busy || !voices} onChange={(e) => { const v = voices?.find((x) => x.voiceId === e.target.value); if (v) void put({ voiceId: v.voiceId, voiceName: v.name }, `Voice: ${v.name}`); }}>
              <option value="" disabled>{!view.hasKey ? 'Save the key first' : voices ? 'Choose a voice…' : 'Loading…'}</option>
              {view.voiceId && !voices?.some((v) => v.voiceId === view.voiceId) && <option value={view.voiceId}>{view.voiceName ?? view.voiceId}</option>}
              {voices?.map((v) => <option key={v.voiceId} value={v.voiceId}>{v.name}{v.category ? ` (${v.category})` : ''}</option>)}
            </select></label>
          <label className="field"><span>Model</span>
            <select value={view.modelId} disabled={busy} onChange={(e) => put({ modelId: e.target.value })}>{view.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        </div>
        {tick('callUpTwice', 'Call singers up twice', 'For the ones who were talking.')}
        {tick('applauseTwice', 'Ask for applause twice', 'The TV waits for him to finish before moving on.')}
        {view.hasKey && view.names.total > 0 && <p className="ok-line names-line">Names of who is on soon: {view.names.ready} of {view.names.total} recorded</p>}
      </section>

      <section className="panel">
        <div className="queue-head">
          <h3>What he says <span className="hint">{view.lines.length - todo.length} of {view.lines.length} recorded</span></h3>
          {progress
            ? <button className="btn" onClick={() => { cancel.current = true; }}>Recording {Math.min(progress.done + 1, progress.total)} of {progress.total}… Stop</button>
            : <button className="btn btn-hot" disabled={!canRecord || !todo.length} onClick={recordAll}>{todo.length ? `Record all (${todo.length})` : 'All recorded ✓'}</button>}
        </div>
        <p className="help">[Square brackets] tell him how to say it: [shouting], [sarcastic], [whispers], [laughs]. CAPITALS get punched.</p>
        {GROUPS.map((g) => (
          <div className="says" key={g.kind}>
            <h4>{g.title}</h4>
            <p className="help">{g.help}</p>
            {view.lines.filter((l) => l.kind === g.kind).map((l) => <LineRow key={l.id} line={l} canRecord={canRecord && !progress} call={call} />)}
            <AddLine add={async (text) => !!(await call('POST', '/lines', { kind: g.kind, text }))} />
          </div>
        ))}
      </section>
    </div>
  );
}

function LineRow({ line, canRecord, call }: { line: Line; canRecord: boolean; call: (method: string, path: string, body?: object, ok?: string) => Promise<AnnouncerView | null> }) {
  const [text, setText] = useState(line.text);
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(line.text), [line.text]);
  const path = `/lines/${line.id}`;
  const save = async () => text.trim() === line.text || !!(await call('PUT', path, { text }));
  const record = async () => {
    setBusy(true);
    const v = (await save()) ? await call('POST', `${path}/record`) : null;
    setBusy(false);
    const url = v?.lines.find((l) => l.id === line.id)?.url;
    if (url) play(url);
  };
  return (
    <div className={`says-row ${line.status}`}>
      <textarea value={text} rows={2} maxLength={400} aria-label="What he says" onChange={(e) => setText(e.target.value)} onBlur={() => { if (text.trim()) void save(); else setText(line.text); }} />
      <div className="says-act">
        <span className="hint">{STATUS[line.status]}</span>
        {line.url && <button className="btn btn-sm" onClick={() => play(line.url!)}>▶ Play</button>}
        <button className="btn btn-sm" disabled={!canRecord || busy || !text.trim()} onClick={record}>{busy ? 'Recording…' : line.status === 'ready' ? 'New take' : 'Record'}</button>
        <button className="btn btn-sm" disabled={busy} onClick={() => { if (confirm('Delete this line?')) void call('DELETE', path); }}>Delete</button>
      </div>
    </div>
  );
}

function AddLine({ add }: { add: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState('');
  return (
    <form className="row" onSubmit={async (e) => { e.preventDefault(); if (await add(text)) setText(''); }}>
      <input className="plain-input" value={text} maxLength={400} placeholder="Add your own line" aria-label="Add your own line" onChange={(e) => setText(e.target.value)} />
      <button className="btn" disabled={!text.trim()}>Add</button>
    </form>
  );
}
