import { useEffect, useState } from 'react';
import type { AdminEntry, Kind, Song } from '../../../shared/types.ts';
import { api } from '../shared/api.ts';
import { Modal } from './Modal.tsx';
import { toast } from './toast.tsx';

/** Add somebody by hand (Grandma has no phone), or fix a name or a song. */
export function EntryForm({ entry, onClose }: { entry: AdminEntry | null; onClose: () => void }) {
  const [kind, setKind] = useState<Kind>(entry?.kind ?? 'solo');
  const [a, setA] = useState(entry?.singers[0] ?? '');
  const [b, setB] = useState(entry?.singers[1] ?? '');
  const [song, setSong] = useState<Song>(entry?.song ?? { title: '', artist: '', art: null });
  const [found, setFound] = useState<Song[]>([]);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState(false);

  useEffect(() => {
    const q = `${song.title} ${song.artist}`.trim();
    if (!typed || q.length < 2) { setFound([]); return; }
    const stop = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/public/songs?q=${encodeURIComponent(q)}`, { signal: stop.signal }).then((r) => r.json()).then((r) => setFound(r.songs ?? [])).catch(() => undefined);
    }, 350);
    return () => { clearTimeout(t); stop.abort(); };
  }, [song.title, song.artist, typed]);

  return (
    <Modal title={entry ? 'Edit' : 'Add a singer'} onClose={onClose}>
      <form className="entry-form" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const body = { kind, singers: kind === 'duo' ? [a, b] : [a], song };
        try {
          await api(entry ? 'PUT' : 'POST', `/admin/entries${entry ? `/${entry.id}` : ''}`, body);
          toast(entry ? 'Saved' : 'Added to the queue', 'ok');
          onClose();
        } catch (e2) { toast((e2 as Error).message); setBusy(false); }
      }}>
        <div className="row">
          <button type="button" className={`btn ${kind === 'solo' ? 'on' : ''}`} onClick={() => setKind('solo')}>🎤 Solo</button>
          <button type="button" className={`btn ${kind === 'duo' ? 'on' : ''}`} onClick={() => setKind('duo')}>👯 Duo</button>
        </div>
        <div className="two">
          <label className="field"><span>{kind === 'duo' ? 'Singer 1' : 'Singer'}</span><input autoFocus={!entry} maxLength={24} value={a} onChange={(e) => setA(e.target.value)} /></label>
          {kind === 'duo' && <label className="field"><span>Singer 2</span><input maxLength={24} value={b} onChange={(e) => setB(e.target.value)} /></label>}
        </div>
        <div className="two">
          <label className="field"><span>Song</span><input maxLength={100} value={song.title} onChange={(e) => { setTyped(true); setSong({ ...song, title: e.target.value, art: null }); }} /></label>
          <label className="field"><span>Artist</span><input maxLength={100} value={song.artist} onChange={(e) => { setTyped(true); setSong({ ...song, artist: e.target.value, art: null }); }} /></label>
        </div>
        {found.length > 0 && (
          <div className="suggest">{found.slice(0, 6).map((s) => (
            <button type="button" key={`${s.title}|${s.artist}`} onClick={() => { setTyped(false); setFound([]); setSong(s); }}><strong>{s.title}</strong> {s.artist}</button>
          ))}</div>
        )}
        <button className="btn btn-hot btn-lg" disabled={busy || a.trim().length < 2 || (kind === 'duo' && b.trim().length < 2) || !song.title.trim()}>{entry ? 'Save' : 'Add to the queue'}</button>
      </form>
    </Modal>
  );
}
