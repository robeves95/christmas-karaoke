import { useEffect, useRef, useState } from 'react';
import { clock, names, type AdminEntry, type Video, type VideoResult } from '../../../shared/types.ts';
import { api } from '../shared/api.ts';
import { captionsOff, loadYouTube, playerErrorText, YT_STATE, type YTPlayer } from '../shared/youtube.ts';
import { Modal } from './Modal.tsx';
import { toast } from './toast.tsx';

const looksLikeLink = (s: string) => /youtu\.?be/i.test(s);

/** Search YouTube, watch a preview, and choose. A preview plays under the same rules as the TV, so if it
 *  works here it works there. */
export function VideoPicker({ entry, left, hasKey, onClose }: { entry: AdminEntry; left: number; hasKey: boolean; onClose: () => void }) {
  const [q, setQ] = useState(`${entry.song.title} ${entry.song.artist} karaoke`.replace(/\s+/g, ' '));
  const [videos, setVideos] = useState<VideoResult[] | null>(null);
  const [preview, setPreview] = useState<Video | null>(entry.video);
  const [bad, setBad] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  /** Still showing the app's own suggestions, which cost nothing. */
  const [free, setFree] = useState(true);

  const search = async (text = q) => {
    setBusy(true); setErr(''); setFree(false);
    try {
      if (looksLikeLink(text)) {
        const { video } = await api<{ video: VideoResult }>('POST', '/admin/youtube/lookup', { link: text });
        setVideos([video]); setPreview(video);
      } else {
        const r = await api<{ videos: VideoResult[]; error: string | null }>('GET', `/admin/youtube/search?q=${encodeURIComponent(text)}&entry=${entry.id}`);
        setVideos(r.videos);
        if (r.error) setErr(r.error);
      }
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  // The library first. YouTube searches are precious, so one is only used when the library has nothing, or when asked.
  useEffect(() => {
    let gone = false;
    setBusy(true);
    api<{ videos: VideoResult[] }>('GET', `/admin/entries/${entry.id}/videos`).then((r) => r.videos, () => []).then((list) => {
      if (gone) return;
      setBusy(false);
      if (list.length) setVideos(list); else if (hasKey) void search();
    });
    return () => { gone = true; };
  }, []);

  const choose = async (v: Video) => {
    setBusy(true);
    try { await api('PUT', `/admin/entries/${entry.id}/video`, { video: v }); toast('Video chosen', 'ok'); onClose(); }
    catch (e) { toast((e as Error).message); setBusy(false); }
  };

  return (
    <Modal wide title={`${entry.song.title} · ${names(entry.singers)}`} onClose={onClose}>
      <form className="yt-search" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search YouTube, or paste a YouTube link" aria-label="Search YouTube or paste a link" />
        <button className="btn btn-hot" disabled={busy || !q.trim()}>{busy ? 'Looking…' : looksLikeLink(q) ? 'Use link' : 'Search YouTube'}</button>
      </form>
      <p className="help yt-note">
        {free && !!videos?.length && <>These are from the karaoke library and earlier searches. Not right? Press Search YouTube. </>}
        {hasKey && <>{left} YouTube searches left today (repeats are free). </>}
        <a href={`https://www.youtube.com/results?search_query=${encodeURIComponent(looksLikeLink(q) ? `${entry.song.title} karaoke` : q)}`} target="_blank" rel="noreferrer">Search on YouTube itself ↗</a> and paste the link here.
      </p>
      {err && <div className="form-error">{err}</div>}
      <div className="yt">
        <div className="yt-preview">
          {preview ? (
            <>
              <Preview key={preview.id} video={preview} onBad={(code) => {
                setBad((b) => ({ ...b, [preview.id]: playerErrorText(code) }));
                if ([2, 100, 101, 150].includes(code)) void api('POST', '/admin/youtube/blocked', { id: preview.id }).catch(() => undefined);
              }} />
              <strong>{preview.title}</strong>
              {entry.video?.id === preview.id && entry.doubts.length > 0 && <span className="chip chip-warn">⚠ {entry.doubts.join('. ')}</span>}
              <span className="muted">{preview.channel}{preview.seconds ? ` · ${clock(preview.seconds)}` : ''}</span>
              {bad[preview.id] && <div className="form-error">{bad[preview.id]} Pick another.</div>}
              <button className="btn btn-hot btn-lg" disabled={busy || !!bad[preview.id]} onClick={() => choose(preview)}>✓ Use this video</button>
            </>
          ) : <div className="empty">Pick a video to preview it here.</div>}
        </div>
        <ul className="yt-list">
          {videos?.length === 0 && <li className="empty small">Nothing found. Try different words.</li>}
          {videos?.map((v) => (
            <li key={v.id} className={`${preview?.id === v.id ? 'on' : ''} ${v.blocked || bad[v.id] ? 'blocked' : ''}`}>
              <button className="yt-item" onClick={() => setPreview(v)}>
                <span className="thumb"><img src={v.thumb} alt="" loading="lazy" /><span>{clock(v.seconds)}</span></span>
                <span className="yt-text"><strong>{v.title}</strong><span className="muted">{v.channel}</span>
                  {(v.blocked || bad[v.id]) && <span className="chip chip-hot">Will not play</span>}
                  {!v.blocked && !bad[v.id] && v.doubts.length > 0 && <span className="chip chip-warn">⚠ {v.doubts[0]}</span>}
                  {entry.video?.id === v.id && <span className="chip chip-ok">Chosen now</span>}</span>
              </button>
              <button className="btn btn-sm" disabled={busy || !!bad[v.id]} onClick={() => choose(v)}>Use</button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}

function Preview({ video, onBad }: { video: Video; onBad: (code: number) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let p: YTPlayer | null = null;
    let gone = false;
    loadYouTube().then((YT) => {
      if (gone || !host.current) return;
      const el = document.createElement('div');
      host.current.replaceChildren(el);
      p = new YT.Player(el, {
        width: '100%', height: '100%', videoId: video.id, playerVars: { rel: 0, playsinline: 1, origin: location.origin },
        events: { onError: ({ data }) => onBad(data), onApiChange: () => captionsOff(p), onStateChange: ({ data }) => { if (data === YT_STATE.playing) setFailed(false); } },
      });
    }).catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; p?.destroy(); };
  }, []);
  return <div className="preview"><div ref={host} />{failed && <span>Could not load the YouTube player.</span>}</div>;
}
