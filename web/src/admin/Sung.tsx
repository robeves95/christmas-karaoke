import { useState } from 'react';
import { names, type Overview } from '../../../shared/types.ts';
import { api } from '../shared/api.ts';
import { toast } from './toast.tsx';

export function Sung({ ov, refresh }: { ov: Overview; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const done = ov.entries.filter((e) => e.status === 'done').sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
  const skipped = ov.entries.filter((e) => e.status === 'skipped').sort((a, b) => b.createdAt - a.createdAt);
  const again = async (id: string) => {
    setBusy(true);
    try { await api('POST', `/admin/entries/${id}/again`); toast('Back in the queue', 'ok'); } catch (e) { toast((e as Error).message); }
    finally { await refresh(); setBusy(false); }
  };
  const table = (list: typeof done, cheers: boolean, label: string) => (
    <div className="table-wrap"><table className="ledger">
      <thead><tr><th>Who</th><th>Song</th>{cheers && <th className="num">Cheers</th>}<th /></tr></thead>
      <tbody>{list.map((e) => (
        <tr key={e.id}><td><strong>{names(e.singers)}</strong></td><td>{e.song.title} <span className="muted">{e.song.artist}</span></td>
          {cheers && <td className="num">{e.cheers}</td>}<td className="num"><button className="btn btn-sm" disabled={busy} onClick={() => again(e.id)}>{label}</button></td></tr>
      ))}</tbody></table></div>
  );
  return (
    <div className="live">
      <section className="panel"><h3>Sung tonight <span className="hint">{done.length} songs</span></h3>
        {done.length ? table(done, true, 'Encore!') : <div className="empty small">Nobody has sung yet.</div>}</section>
      {skipped.length > 0 && <section className="panel"><h3>Cancelled and skipped</h3>{table(skipped, false, 'Put back')}</section>}
    </div>
  );
}
