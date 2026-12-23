import { useEffect, useRef, useState } from 'react';
import { clock, names, type AdminEntry, type Overview, type Phase, type TvStatus } from '../../../shared/types.ts';
import { api } from '../shared/api.ts';
import { Art, waitWords } from '../shared/Logo.tsx';
import { EntryForm } from './EntryForm.tsx';
import { toast } from './toast.tsx';
import { VideoPicker } from './VideoPicker.tsx';

const RAIL: [Phase, string][] = [['lobby', 'QR code'], ['upnext', 'Next up'], ['singing', 'Singing'], ['applause', 'Applause']];

export function Live({ ov, refresh, goSettings }: { ov: Overview; refresh: () => Promise<void>; goSettings: () => void }) {
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [editing, setEditing] = useState<AdminEntry | 'new' | null>(null);
  const { phase, currentId } = ov.meta;
  const now = ov.entries.find((e) => e.id === currentId) ?? null;
  const queue = ov.entries.filter((e) => e.status === 'queued').sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  const waits = new Map(ov.state.queue.map((q) => [q.id, q.waitSec]));
  const next = queue[0];
  const pickEntry = ov.entries.find((e) => e.id === picking);

  const run = async (method: string, path: string, body?: object, ok?: string) => {
    setBusy(true);
    try { await api(method, path, body); if (ok) toast(ok, 'ok'); }
    catch (e) { toast((e as Error).message); }
    finally { await refresh(); setBusy(false); }
  };
  const go = (action: string, body: object = {}) => run('POST', `/control/${action}`, { expect: phase, ...body });

  let eyebrow = '', title = '', sub = '';
  switch (phase) {
    case 'lobby': eyebrow = 'The TV shows the QR code and the queue'; title = next ? `Next: ${names(next.singers)}` : 'Waiting for singers'; sub = next ? next.song.title : 'Songs appear below as people sign up.'; break;
    case 'upnext': eyebrow = 'Called to the front'; title = now ? names(now.singers) : ''; sub = now ? `${now.song.title}. Start the song when they have the mic.` : ''; break;
    case 'singing': eyebrow = 'On stage'; title = now ? names(now.singers) : ''; sub = now?.song.title ?? ''; break;
    case 'applause': eyebrow = 'Applause'; title = now ? names(now.singers) : '';
      sub = next ? (ov.config.autoNext ? `${names(next.singers)} will be called up in a moment.` : 'Call the next singers when you are ready.') : 'The queue is empty: the QR code comes back in a moment.'; break;
    case 'finale': eyebrow = 'The night is finished'; title = 'Merry Christmas!'; sub = `${ov.state.sung.length} songs sung. Changed your mind? Go back to the QR code, or call somebody up.`; break;
  }

  const warnings: { text: string; label?: string; act?: () => void }[] = [];
  if (!ov.youtube.hasKey) warnings.push({ text: 'YouTube search is not set up, so you will need to paste links.', label: 'Add the key', act: goSettings });
  else if (ov.youtube.error) warnings.push({ text: ov.youtube.error });
  if (!ov.tv.connected) warnings.push({ text: 'No TV is connected. Open the TV page on the big screen and click it once.', label: 'Open TV', act: () => window.open('/display', '_blank') });
  if (ov.announcer.error) warnings.push({ text: `The announcer cannot record names: ${ov.announcer.error}` });
  const missing = queue.filter((e) => !e.matching && (!e.video || e.blocked)).length;
  const unsure = queue.filter((e) => !e.blocked && e.doubts.length > 0).length;
  if (unsure) warnings.push({ text: `${unsure} song${unsure === 1 ? '' : 's'} may have the wrong video. Look for ⚠ in the queue.` });
  if (missing) warnings.push({ text: `${missing} song${missing === 1 ? ' needs' : 's need'} a video choosing.` });

  return (
    <div className="live">
      <section className="panel">
        <ol className="rail">{RAIL.map(([p, label]) => <li key={p} className={p === phase ? 'on' : ''}>{label}</li>)}</ol>
        <div className="control-main">
          <div className="control-now">
            <div className="eyebrow">{eyebrow}</div>
            <h2>{title}</h2>
            <p className="help">{sub}</p>
          </div>
          <div className="control-buttons">
            {phase === 'upnext' && now && (now.video && !now.blocked
              ? <button className="btn btn-hot btn-xl" disabled={busy} onClick={() => go('start')}>▶ Start the song</button>
              : <button className="btn btn-sun btn-xl" disabled={busy} onClick={() => setPicking(now.id)}>Choose a video</button>)}
            {phase === 'singing' && <button className="btn btn-hot btn-xl" disabled={busy} onClick={() => go('finish')}>👏 End song</button>}
            {(phase === 'lobby' || phase === 'applause' || phase === 'finale') && next && (
              <button className="btn btn-hot btn-xl" disabled={busy} onClick={() => go('callup')}>📣 Call up {names(next.singers)}</button>
            )}
          </div>
        </div>

        {phase === 'singing' && now && <Transport ov={ov} entry={now} busy={busy} run={run} />}
        {(phase === 'upnext' || phase === 'singing') && now?.video && (
          <div className="now-video">
            <img src={now.video.thumb} alt="" />
            <div><strong>{now.video.title}</strong><span>{now.video.channel}{now.video.seconds ? ` · ${clock(now.video.seconds)}` : ''}</span>
              {phase === 'upnext' && now.doubts.length > 0 && <span className="chip chip-warn">⚠ {now.doubts.join('. ')}</span>}</div>
            <button className="btn btn-sm" onClick={() => setPicking(now.id)}>Change video</button>
          </div>
        )}

        <div className="control-extra">
          {(phase === 'upnext' || phase === 'applause') && ov.announcer.on && <button className="btn" disabled={busy} onClick={() => go('announce')}>📢 Announce again</button>}
          {phase === 'upnext' && <button className="btn" disabled={busy} onClick={() => go('lobby')}>Not yet, back to the QR code</button>}
          {phase === 'upnext' && <button className="btn" disabled={busy} onClick={() => { if (confirm('Skip them and take their song out of the queue?')) void go('skip'); }}>No show, skip</button>}
          {(phase === 'applause' || phase === 'finale') && <button className="btn" disabled={busy} onClick={() => go('lobby')}>Show the QR code</button>}
          {phase === 'lobby' && <button className="btn" disabled={busy} onClick={() => { if (confirm('Finish the night? The TV shows everyone who sang.')) void go('finale'); }}>🎄 Finish the night</button>}
          <button className="btn" disabled={busy} onClick={() => run('POST', '/control/signups', { open: !ov.meta.signupsOpen })}>
            {ov.meta.signupsOpen ? '🔓 Sign-ups open' : '🔒 Sign-ups closed'}
          </button>
          <button className="btn" disabled={busy} onClick={() => run('PUT', '/admin/config', { fullVideo: !ov.config.fullVideo })}>
            {ov.config.fullVideo ? '⛶ Video fills the TV' : '▣ Video with names'}
          </button>
          <span className="grow" />
          <button className="btn" disabled={busy || !ov.canUndo} onClick={() => run('POST', '/control/undo', undefined, 'Went back one step')}>↩ Undo</button>
        </div>
        {warnings.length > 0 && (
          <ul className="warnings">{warnings.map((w) => <li key={w.text}>{w.text} {w.act && <button className="link" onClick={w.act}>{w.label} →</button>}</li>)}</ul>
        )}
      </section>

      <section className="panel">
        <div className="queue-head">
          <h3>The queue <span className="hint">{queue.length} waiting{queue.length > 0 && ` · last one sings in ${waitWords(waits.get(queue[queue.length - 1].id) ?? null)}`}</span></h3>
          <button className="btn btn-sun" onClick={() => setEditing('new')}>+ Add a singer</button>
        </div>
        {!queue.length && <div className="empty small">Nobody is waiting. Sing something yourself!</div>}
        <Queue queue={queue} waits={waits} busy={busy} run={run} pick={setPicking} edit={setEditing}
          callUp={(e) => { if (phase !== 'singing' || confirm(`Stop this song and call up ${names(e.singers)}?`)) void go('callup', { id: e.id }); }} />
      </section>

      {pickEntry && <VideoPicker entry={pickEntry} left={ov.youtube.searchLimit - ov.youtube.searchesToday} hasKey={ov.youtube.hasKey} onClose={() => { setPicking(null); void refresh(); }} />}
      {editing && <EntryForm entry={editing === 'new' ? null : editing} onClose={() => { setEditing(null); void refresh(); }} />}
    </div>
  );
}

type Run = (method: string, path: string, body?: object, ok?: string) => Promise<void>;

function Queue({ queue, waits, busy, run, pick, edit, callUp }: {
  queue: AdminEntry[]; waits: Map<string, number | null>; busy: boolean; run: Run; pick: (id: string) => void; edit: (e: AdminEntry) => void; callUp: (e: AdminEntry) => void;
}) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const move = (id: string, to: number) => run('POST', `/admin/entries/${id}/move`, { to });
  return (
    <ol className="queue">
      {queue.map((e, i) => (
        <li key={e.id} className={`q ${drag === e.id ? 'dragging' : ''} ${over === i && drag !== e.id ? 'over' : ''}`}
          onDragOver={(ev) => { if (drag) { ev.preventDefault(); setOver(i); } }}
          onDrop={(ev) => { ev.preventDefault(); if (drag && drag !== e.id) void move(drag, i); setDrag(null); setOver(null); }}>
          <span className="q-n" draggable title="Drag to move" onDragStart={(ev) => { ev.dataTransfer.effectAllowed = 'move'; setDrag(e.id); }} onDragEnd={() => { setDrag(null); setOver(null); }}>{i + 1}</span>
          <div className="q-who">
            <strong>{names(e.singers)}</strong>{e.kind === 'duo' && <span className="chip chip-duo">Duo</span>}
            <div className="q-song"><Art song={e.song} size={34} /><span>{e.song.title}{e.song.artist && <em> · {e.song.artist}</em>}</span></div>
            <span className="hint">{waitWords(waits.get(e.id) ?? null)}</span>
          </div>
          <VideoCell e={e} busy={busy} run={run} pick={pick} />
          <div className="q-act">
            <div className="q-move">
              <button className="icon" disabled={busy || i === 0} onClick={() => move(e.id, 0)} title="Next to sing" aria-label="Move to the top">⤒</button>
              <button className="icon" disabled={busy || i === 0} onClick={() => move(e.id, i - 1)} aria-label="Move up">▲</button>
              <button className="icon" disabled={busy || i === queue.length - 1} onClick={() => move(e.id, i + 1)} aria-label="Move down">▼</button>
            </div>
            <button className="btn btn-sm" disabled={busy} onClick={() => callUp(e)}>Call up</button>
            <button className="btn btn-sm" onClick={() => edit(e)}>Edit</button>
            <button className="btn btn-sm" disabled={busy} onClick={() => run('DELETE', `/admin/entries/${e.id}`, undefined, 'Removed. Undo brings it back.')}>Remove</button>
          </div>
        </li>
      ))}
    </ol>
  );
}

function VideoCell({ e, busy, run, pick }: { e: AdminEntry; busy: boolean; run: Run; pick: (id: string) => void }) {
  if (e.matching && !e.video) return <div className="q-video"><span className="q-none">Finding a video…</span></div>;
  if (!e.video) return <div className="q-video"><button className="btn btn-hot" onClick={() => pick(e.id)}>Choose a video</button></div>;
  return (
    <div className={`q-video ${e.blocked ? 'bad' : e.videoBy === 'host' ? 'good' : e.doubts.length ? 'unsure' : 'auto'}`}>
      <button className="thumb" onClick={() => pick(e.id)} aria-label="Preview or change the video"><img src={e.video.thumb} alt="" loading="lazy" /><span>{clock(e.video.seconds)}</span></button>
      <div>
        <strong>{e.video.title}</strong><span className="muted">{e.video.channel}</span>
        {!e.blocked && e.doubts.length > 0 && <span className="chip chip-warn">⚠ {e.doubts.join('. ')}</span>}
        <div className="q-video-act">
          {e.blocked ? <span className="chip chip-hot">Will not play</span>
            : e.videoBy === 'host' ? <span className="chip chip-ok">✓ Your pick</span>
            : <button className="btn btn-sm btn-ok" disabled={busy} onClick={() => run('PUT', `/admin/entries/${e.id}/video`, {})}>✓ Looks right</button>}
          <button className="link" onClick={() => pick(e.id)}>{e.blocked ? 'Choose another' : 'Check or change'}</button>
        </div>
      </div>
    </div>
  );
}

/** Play, pause and jump about in the song on the TV. */
function Transport({ ov, entry, busy, run }: { ov: Overview; entry: AdminEntry; busy: boolean; run: Run }) {
  const [tv, setTv] = useState<TvStatus>(ov.tv);
  const [vol, setVol] = useState(ov.meta.volume);
  const [scrub, setScrub] = useState<number | null>(null);
  const volTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const t = setInterval(() => { api<TvStatus>('GET', '/admin/tv').then(setTv).catch(() => undefined); }, 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => setVol(ov.meta.volume), [ov.meta.volume]);
  const length = tv.duration || entry.video?.seconds || 0;
  const time = scrub ?? tv.time;
  const seek = (to: number) => run('POST', '/control/seek', { to: Math.max(0, Math.min(length ? length - 2 : to, to)) });
  const word = !tv.connected ? 'No TV connected' : tv.error ? tv.error : ov.meta.paused ? 'Paused' : tv.player === 'playing' ? 'Playing on the TV' : tv.player === 'loading' ? 'Loading. Stuck here? Click the TV once.' : tv.player;
  return (
    <div className="transport">
      <div className="transport-row">
        <button className="btn btn-lg btn-sun" disabled={busy} onClick={() => run('POST', '/control/pause', { on: !ov.meta.paused })}>{ov.meta.paused ? '▶ Play' : '⏸ Pause'}</button>
        <button className="btn" disabled={busy} onClick={() => seek(0)}>⟲ From the top</button>
        <button className="btn" disabled={busy} onClick={() => seek(tv.time - 10)}>−10s</button>
        <button className="btn" disabled={busy} onClick={() => seek(tv.time + 10)}>+10s</button>
        <label className="vol"><span>Volume</span>
          <input type="range" min={0} max={100} step={5} value={vol} onChange={(e) => {
            const v = Number(e.target.value);
            setVol(v);
            clearTimeout(volTimer.current);
            volTimer.current = setTimeout(() => { void run('POST', '/control/volume', { to: v }); }, 200);
          }} /></label>
      </div>
      <div className="scrub">
        <span className="mono">{clock(time)}</span>
        <input type="range" aria-label="Position in the song" min={0} max={Math.max(1, Math.floor(length))} value={Math.min(time, length || time)} disabled={!length}
          onChange={(e) => setScrub(Number(e.target.value))}
          onPointerUp={() => { if (scrub !== null) { void seek(scrub); setTv({ ...tv, time: scrub }); setScrub(null); } }}
          onKeyUp={() => { if (scrub !== null) { void seek(scrub); setScrub(null); } }} />
        <span className="mono">{clock(length)}</span>
      </div>
      <div className={`tv-word ${tv.connected && !tv.error ? '' : 'bad'}`}>{word}</div>
    </div>
  );
}
