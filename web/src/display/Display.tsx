import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { names, type NowSinging, type PublicState } from '../../../shared/types.ts';
import { Art, Logo, QR, shortUrl, waitWords } from '../shared/Logo.tsx';
import { useLiveState } from '../shared/live.ts';
import { playApplause, playFanfare, playPop, sayClips, unlockSound } from '../shared/sound.ts';
import { Confetti } from './Confetti.tsx';
import { Player } from './Player.tsx';
import { Snow } from './Snow.tsx';

const W = 1920;
const H = 1080;
function useStageScale() {
  const [s, setS] = useState(1);
  useLayoutEffect(() => {
    const fit = () => setS(Math.min(window.innerWidth / W, window.innerHeight / H));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return s;
}

type Float = { id: number; e: string; x: number; r: number };

export function Display() {
  const [started, setStarted] = useState(new URLSearchParams(location.search).has('autostart'));
  const [main, setMain] = useState(true);
  const [floats, setFloats] = useState<Float[]>([]);
  const [total, setTotal] = useState(0);
  const n = useRef(0);
  const { state, online, offset } = useLiveState({
    tv: true,
    onCheer: ({ emojis, total: t }) => {
      setTotal(t);
      const add = emojis.map((e) => ({ id: ++n.current, e, x: Math.random(), r: Math.random() * 40 - 20 }));
      setFloats((f) => [...f, ...add].slice(-60));
      setTimeout(() => setFloats((f) => f.filter((x) => !add.includes(x))), 3400);
    },
  });
  const scale = useStageScale();
  useEffect(() => { document.title = `${state?.title ?? 'Christmas Karaoke'} · TV`; }, [state?.title]);
  useEffect(() => { setTotal(state?.now?.cheers ?? 0); }, [state?.now?.id, state?.phase, state?.now?.cheers]);

  // Sounds for the big moments (and a pop when somebody joins the queue between songs).
  const phase = state?.phase;
  const cue = state?.announce ?? null;
  const count = (state?.queue.length ?? 0);
  const prev = useRef({ phase, count });
  useEffect(() => {
    const was = prev.current;
    prev.current = { phase, count };
    if (!started || !main || !was.phase) return;
    if (phase !== was.phase) {
      if (phase === 'upnext' || phase === 'finale') playFanfare();
      if (phase === 'applause' && !cue) playApplause();
    } else if (count > was.count && (phase === 'lobby' || phase === 'upnext')) playPop();
  }, [phase, count, started, main]);

  // The announcer. Only the main screen speaks, and a page that reloads does not repeat old news.
  const [speaking, setSpeaking] = useState(false);
  const said = useRef('');
  useEffect(() => {
    if (!cue || !started || !main || !state || cue.id === said.current) return;
    said.current = cue.id;
    const now = Date.now() + offset.current;
    if (now - cue.at > 8000) return;
    // Let the fanfare finish first.
    const voice = sayClips(cue.parts, phase === 'upnext' ? Math.max(0.2, 1.6 - (now - state.phaseAt) / 1000) : 0.4);
    setSpeaking(true);
    void voice.done.then((end) => {
      if (said.current === cue.id) setSpeaking(false);
      if (end !== 'stopped' && phase === 'applause') playApplause();
    });
    return () => voice.stop();
  }, [cue?.id, started, main]);

  const start = () => {
    unlockSound();
    setStarted(true);
    document.documentElement.requestFullscreen?.().catch(() => undefined);
  };
  const singing = phase === 'singing';

  return (
    <div className={`tv ${started ? 'tv-live' : ''}`} onClick={started ? undefined : start} onKeyDown={started ? undefined : start} tabIndex={0}>
      <div className={`stage phase-${phase ?? 'lobby'}`} style={{ '--s': scale } as CSSProperties}>
        {(!singing || !main) && <div className="burst" aria-hidden />}
        {(!singing || !main) && <Snow />}
        {!state && <div className="loading"><Logo className="logo-xl" /></div>}
        {state && <Player state={state} started={started} onMain={setMain} />}
        {state && phase === 'lobby' && <Lobby state={state} />}
        {state?.now && phase === 'upnext' && <UpNext state={state} now={state.now} />}
        {state?.now && singing && (main ? <Singing state={state} now={state.now} total={total} /> : <Mirror state={state} now={state.now} />)}
        {state?.now && phase === 'applause' && <Applause now={state.now} total={total} />}
        {state && phase === 'finale' && <Finale state={state} />}
        {(phase === 'applause' || phase === 'finale') && <Confetti />}
        {state && !singing && <Ticker state={state} />}
        <div className={`floats ${singing ? 'side' : ''}`} aria-hidden>
          {floats.map((f) => <span key={f.id} style={{ left: `calc(${singing ? 34 : 50}px + ${f.x} * (100% - ${singing ? 80 : 130}px))`, '--r': `${f.r}deg` } as CSSProperties}>{f.e}</span>)}
        </div>
        {!started && (
          <div className="splash">
            <Logo className="splash-logo" />
            <p>Click or press OK to start the display</p>
          </div>
        )}
        {speaking && <div className="speaking" aria-hidden><i /><i /><i /><i /></div>}
        {!online && <div className="offline" title="Reconnecting" />}
      </div>
    </div>
  );
}

/** Shrinks big text so long names and titles still fit. */
const fit = (text: string, size: number, chars: number) => ({ fontSize: Math.max(size * 0.42, Math.min(size, (size * chars) / Math.max(1, text.length))) });

function JoinCard({ state, big }: { state: PublicState; big?: boolean }) {
  return (
    <div className={`join ${big ? 'join-big' : ''}`}>
      <div className="join-head">Scan to sing</div>
      <QR text={state.joinUrl} />
      <div className="join-url">{shortUrl(state.joinUrl)}</div>
    </div>
  );
}

function Lobby({ state }: { state: PublicState }) {
  const { queue } = state;
  return (
    <div className="lobby">
      <div className="lobby-left">
        <Logo className="logo-xl" />
        {state.title.trim().toLowerCase() !== 'christmas karaoke' && <h1 className="lobby-title">{state.title}</h1>}
        {state.signupsOpen ? (
          <div className="lobby-join">
            <JoinCard state={state} big />
            <div className="steps">
              <div className="step"><b>1</b><span>Scan it with your phone</span></div>
              <div className="step"><b>2</b><span>Find your song</span></div>
              <div className="step"><b>3</b><span>Go solo or grab a partner</span></div>
            </div>
          </div>
        ) : <div className="lobby-closed">Sign-ups are closed. Time to sing what we've got!</div>}
      </div>
      <div className="roster">
        <div className="roster-head"><span>Up next</span><strong className="mono">{queue.length}<small> {queue.length === 1 ? 'song' : 'songs'}</small></strong></div>
        {!queue.length && <div className="roster-empty">Who's brave<br />enough to go first?</div>}
        {queue.length > 0 && <div className="roster-list">
          {queue.slice(0, 8).map((e, i) => (
            <div className="roster-row" key={e.id} style={{ '--i': i } as CSSProperties}>
              <b className="mono">{i + 1}</b>
              <Art song={e.song} size={66} />
              <span><strong>{names(e.singers)}</strong><em>{e.song.title}</em></span>
              {e.kind === 'duo' && <i className="tag">Duo</i>}
            </div>
          ))}
        </div>}
        {queue.length > 8 && <div className="roster-more">+ {queue.length - 8} more</div>}
      </div>
    </div>
  );
}

/** One line each, so both halves of a duo get their name in lights. */
function BigNames({ singers }: { singers: string[] }) {
  const duo = singers.length > 1;
  const longest = singers.reduce((a, s) => (s.length > a.length ? s : a), '');
  return <h1 style={duo ? fit(longest, 170, 14) : fit(longest, 230, 10)}>{singers.map((s, i) => <span key={s}>{i > 0 && <i>&amp; </i>}{s}</span>)}</h1>;
}

function UpNext({ state, now }: { state: PublicState; now: NowSinging }) {
  return (
    <div className="upnext">
      <div className="upnext-main">
        <div className="status-tag tag-live"><i className="pulse" />{now.kind === 'duo' ? 'Next up, a duo' : 'Next up'}</div>
        <BigNames singers={now.singers} />
        <div className="upnext-song">
          <Art song={now.song} size={190} />
          <div><span>singing</span><strong style={fit(now.song.title, 84, 20)}>{now.song.title}</strong><em>{now.song.artist}</em></div>
        </div>
        <div className="upnext-call">Come on up! Grab the mic!</div>
      </div>
      <div className="upnext-side">
        {state.signupsOpen && <JoinCard state={state} />}
        {state.queue.length > 0 && (
          <div className="after">
            <div className="after-head">After that</div>
            {state.queue.slice(0, state.signupsOpen ? 3 : 7).map((e) => <div className="after-row" key={e.id}><strong>{names(e.singers)}</strong><em>{e.song.title}</em></div>)}
          </div>
        )}
      </div>
    </div>
  );
}

/** Round the edge of the video: never over it, so the words are always clear. */
function Singing({ state, now, total }: { state: PublicState; now: NowSinging; total: number }) {
  if (state.player.fullVideo) return null;
  const next = state.queue[0];
  const who = names(now.singers);
  return (
    <>
      <aside className="side">
        <Logo className="side-logo" />
        {state.signupsOpen && <JoinCard state={state} />}
        <div className="side-cheers"><strong className="mono" key={total}>{total}</strong><span>cheers from<br />your phones</span></div>
      </aside>
      <footer className="bar">
        <div className="bar-now">
          <span className="bar-label">On stage</span>
          <strong style={fit(who, 78, 15)}>{who}</strong>
        </div>
        <div className="bar-song"><Art song={now.song} size={108} /><div><strong>{now.song.title}</strong><em>{now.song.artist}</em></div></div>
        {next && <div className="bar-next"><span className="bar-label">Get ready</span><strong>{names(next.singers)}</strong><em>{next.song.title}</em></div>}
      </footer>
    </>
  );
}

/** A second screen: everything but the video, so there is never an echo. */
function Mirror({ state, now }: { state: PublicState; now: NowSinging }) {
  return (
    <div className="upnext mirror">
      <div className="upnext-main">
        <div className="status-tag tag-live"><i className="pulse" />On stage now</div>
        <BigNames singers={now.singers} />
        <div className="upnext-song"><Art song={now.song} size={190} /><div><span>singing</span><strong style={fit(now.song.title, 84, 20)}>{now.song.title}</strong><em>{now.song.artist}</em></div></div>
        <p className="mirror-note">The video is playing on the main screen. To use this one instead, press "Change TV" in the admin.</p>
      </div>
      <div className="upnext-side"><JoinCard state={state} /></div>
    </div>
  );
}

const PRAISE = ['Give it up for', 'Make some noise for', 'What a performance from', 'The one and only', 'A star is born'];
function Applause({ now, total }: { now: NowSinging; total: number }) {
  const praise = PRAISE[[...now.id].reduce((a, c) => a + c.charCodeAt(0), 0) % PRAISE.length];
  return (
    <div className="applause">
      <div className="applause-praise">{praise}</div>
      <div className="applause-names">{now.singers.map((s, i) => <span key={s} style={{ '--i': i, ...fit(s, now.singers.length > 1 ? 170 : 240, now.singers.length > 1 ? 9 : 12) } as CSSProperties}>{s}</span>)}</div>
      <div className="applause-song">{now.song.title}</div>
      <div className="applause-meter"><strong className="mono" key={total}>{total}</strong><span>{total === 1 ? 'cheer' : 'cheers'} so far<br />Tap your phones!</span></div>
    </div>
  );
}

function Finale({ state }: { state: PublicState }) {
  const { sung } = state;
  const best = sung.reduce<(typeof sung)[number] | null>((a, s) => (s.cheers > (a?.cheers ?? 0) ? s : a), null);
  const many = sung.length > 14;
  const show = sung.slice(-(many ? 24 : 14));
  return (
    <div className="finale">
      <div className="finale-head"><Logo className="logo-md" /><h1>Merry Christmas!</h1></div>
      {best && <div className="finale-best"><span>🏆 Crowd favourite</span><strong>{names(best.singers)}</strong><em>{best.song.title} · {best.cheers} cheers</em></div>}
      <div className={`finale-list ${many ? 'many' : ''}`}>
        {show.map((s, i) => <div className="finale-row" key={s.id} style={{ '--i': i } as CSSProperties}><strong>{names(s.singers)}</strong><em>{s.song.title}</em></div>)}
      </div>
      <div className="finale-foot">{sung.length} {sung.length === 1 ? 'song' : 'songs'} · {new Set(sung.flatMap((s) => s.singers.map((x) => x.toLowerCase()))).size} stars</div>
    </div>
  );
}

function Ticker({ state }: { state: PublicState }) {
  const items: string[] = [];
  const next = state.queue[0];
  if (state.phase === 'finale') items.push('Thanks for singing', "That's all, folks");
  else {
    if (state.signupsOpen) items.push(`Pick your song at ${shortUrl(state.joinUrl)}`, 'Solo or duo, all abilities, no judging');
    if (next && state.phase !== 'upnext') items.push(`Next: ${names(next.singers)} with ${next.song.title}`);
    if (state.queue.length > 2) items.push(`Join now and you're on in ${waitWords(state.queue[state.queue.length - 1].waitSec).replace('any minute', 'no time')}`);
    if (state.phase === 'applause') items.push('Tap your phone to cheer');
  }
  items.push('Merry Christmas');
  const line = `${items.join('  ★  ')}  ★  `;
  return <div className="ticker" aria-hidden><div className="ticker-track"><span>{line.repeat(4)}</span><span>{line.repeat(4)}</span></div></div>;
}
