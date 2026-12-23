import { useEffect, useState } from 'react';
import type { Config, Overview } from '../../../shared/types.ts';
import { api } from '../shared/api.ts';
import { toast } from './toast.tsx';

export function Settings({ ov, refresh }: { ov: Overview; refresh: () => Promise<void> }) {
  const c = ov.config;
  const from = (x: Config) => ({ title: x.title, maxWaiting: String(x.maxWaiting), applauseSec: String(x.applauseSec), publicUrl: x.publicUrl });
  const [f, setF] = useState(from(c));
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setF(from(c)), [c.title, c.maxWaiting, c.applauseSec, c.publicUrl]);

  const run = async (method: string, path: string, body: object, ok = 'Saved') => {
    setBusy(true);
    try { await api(method, path, body); toast(ok, 'ok'); } catch (e) { toast((e as Error).message); }
    finally { await refresh(); setBusy(false); }
  };
  const tick = (k: 'fairOrder' | 'autoNext' | 'fullVideo', title: string, text: string) => (
    <label className="check"><input type="checkbox" checked={c[k]} disabled={busy} onChange={(e) => run('PUT', '/admin/config', { [k]: e.target.checked })} />
      <span><strong>{title}</strong><br />{text}</span></label>
  );

  return (
    <div className="settings">
      <section className="panel">
        <h3>The night</h3>
        <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void run('PUT', '/admin/config', { ...f, maxWaiting: Number(f.maxWaiting), applauseSec: Number(f.applauseSec) }); }}>
          <label className="field wide"><span>Name of the night</span><input value={f.title} maxLength={40} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
          <label className="field"><span>Songs waiting per phone</span><input type="number" min={1} max={10} value={f.maxWaiting} onChange={(e) => setF({ ...f, maxWaiting: e.target.value })} />
            <small>You can always add more by hand.</small></label>
          <label className="field"><span>Applause (seconds)</span><input type="number" min={5} max={60} value={f.applauseSec} onChange={(e) => setF({ ...f, applauseSec: e.target.value })} /></label>
          <label className="field wide"><span>Address in the QR code</span><input value={f.publicUrl} placeholder={ov.joinBase} onChange={(e) => setF({ ...f, publicUrl: e.target.value })} />
            <small>Leave empty to use {ov.joinBase}</small></label>
          <div className="wide"><button className="btn btn-hot" disabled={busy}>Save</button></div>
        </form>
        {tick('fairOrder', 'Fair turns', "First-timers go ahead of people who have already had a go. Whoever is next is never bumped.")}
        {tick('autoNext', 'Call the next singers automatically', 'After the applause the TV calls up the next singers. You still start the song.')}
        {tick('fullVideo', 'Video fills the whole TV', 'Hides the names and QR code while somebody is singing.')}
      </section>

      <section className="panel">
        <h3>YouTube</h3>
        {ov.youtube.hasKey
          ? <p className="ok-line">✓ Connected. {ov.youtube.searchesToday} of {ov.youtube.searchLimit} searches used today.</p>
          : <p className="form-error">No API key yet: songs will not find their own videos, but you can paste links.</p>}
        {ov.youtube.error && <p className="form-error">{ov.youtube.error}</p>}
        {ov.youtube.hasKey && (
          <p className={ov.youtube.library.songs ? 'ok-line' : 'help'}>
            {ov.youtube.library.songs > 0 && `✓ Karaoke library: ${ov.youtube.library.songs.toLocaleString('en-GB')} videos. `}
            {ov.youtube.library.building ? 'Reading the karaoke channels… this takes a few minutes.'
              : <button className="link" disabled={busy} onClick={() => run('POST', '/admin/youtube/library', {}, 'Reading the karaoke channels')}>{ov.youtube.library.songs ? 'Update it' : 'Read the karaoke channels'} →</button>}
          </p>
        )}
        <p className="help">Songs are found in the library first, which uses no searches. YouTube is only searched for the rest: it allows 100 searches a day, starting again at 8am UK time. Guests looking for a song on their phones never use any.</p>
        <p className="help">The deploy script makes a key by itself. Only paste one here to replace it.</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); void run('PUT', '/admin/youtube-key', { key }).then(() => setKey('')); }}>
          <input className="plain-input" type="password" autoComplete="off" value={key} placeholder="YouTube Data API key" aria-label="YouTube Data API key" onChange={(e) => setKey(e.target.value)} />
          <button className="btn" disabled={busy || !key.trim()}>Save key</button>
          <button type="button" className="btn" disabled={busy} onClick={() => run('PUT', '/admin/youtube-key', { key: '' }, 'Using the key from the deploy script')}>Use the built-in key</button>
        </form>
      </section>

      <section className="panel">
        <h3>The TV</h3>
        <p className={ov.tv.connected ? 'ok-line' : ''}>{ov.tv.connected ? '✓ A TV is connected.' : 'No TV is connected right now.'}</p>
        <p className="help">Only one screen plays the videos. If you want a different one, open <b>/display</b> there, click it, close the old one, then press this.</p>
        <button className="btn" disabled={busy} onClick={() => run('POST', '/admin/tv/release', {}, 'The next screen to check in is the TV')}>Change TV</button>
      </section>

      <section className="panel">
        <h3>Start a new night</h3>
        <p className="help">Deletes every singer, song and result. Settings, keys and the announcer's lines are kept. Use it after a rehearsal.</p>
        <button className="btn btn-danger" disabled={busy} onClick={() => {
          const v = prompt('This deletes the whole queue and everything sung. Type RESET to go ahead.');
          if (v !== null) void run('POST', '/admin/reset', { confirm: v.trim().toUpperCase() }, 'Ready for a new night');
        }}>Start a new night…</button>
      </section>
    </div>
  );
}
