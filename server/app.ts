import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { AdminEntry, Entry, Overview, PublicState, Song, TvPlayerState, TvStatus, Video, VideoResult } from '../shared/types.ts';
import { CHEERS } from '../shared/types.ts';
import { AnnouncerService } from './announcer.ts';
import { Auth } from './auth.ts';
import {
  addEntry, callUp, cleanSingers, cleanSong, current, emptyMeta, finale, find, finishSong, moveEntry, publicState, queued, RuleError,
  skipCurrent, startSong, toLobby, type DB,
} from './engine.ts';
import { SongSearch } from './songs.ts';
import type { Store } from './store/types.ts';
import { judge, rank } from './match.ts';
import { SEARCH_LIMIT, YouTube, type Fetch } from './youtube.ts';

export interface AppOptions {
  store: Store;
  password: string;
  secret: string;
  webDir?: string;
  /** Where phones reach the app, e.g. https://karaoke.fordycechristmas.app (the QR code). */
  publicUrl?: string;
  youtubeKey?: string | null;
  now?: () => number;
  fetch?: Fetch;
}

const newId = () => randomUUID().replace(/-/g, '').slice(0, 16);
const PLAYER_STATES: TvPlayerState[] = ['idle', 'loading', 'playing', 'paused', 'ended', 'error'];
/** YouTube player errors that mean "this video will never play here", so it is worth trying another. */
const DEAD_VIDEO = new Set([2, 100, 101, 150]);

export async function createApp(opts: AppOptions) {
  const { store } = opts;
  const now = opts.now ?? Date.now;
  const doFetch: Fetch = opts.fetch ?? ((u, i) => fetch(u, i));
  const auth = new Auth(opts.password, opts.secret);
  const db: DB = await store.load();
  const youtube = new YouTube({ store, now, fetch: doFetch, key: () => db.secrets.youtubeKey || opts.youtubeKey || null, changed: () => broadcast() });
  const songs = new SongSearch(doFetch);

  // ---- serialised changes + broadcast ---------------------------------------------------------
  let queue: Promise<unknown> = Promise.resolve();
  function mutate<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = queue.then(fn);
    queue = run.catch(() => undefined);
    return run.then((v) => { broadcast(); void announcer.fillNames(); return v; });
  }

  const announcer = new AnnouncerService({ db, store, now, fetch: doFetch, newId, broadcast: () => broadcast() });

  // ---- undo: the last few positions of the night ------------------------------------------------
  type Mark = Pick<Entry, 'id' | 'status' | 'order' | 'startedAt' | 'endedAt'>;
  const history: { meta: DB['meta']; marks: Mark[]; time: number }[] = [];
  const snapshot = () => {
    history.push(structuredClone({ time: played.entryId === db.meta.currentId ? played.time : 0, meta: db.meta, marks: db.entries.map(({ id, status, order, startedAt, endedAt }) => ({ id, status, order, startedAt, endedAt })) }));
    if (history.length > 20) history.shift();
  };
  /** A step of the night: remembered for undo, saved, and shown everywhere. */
  function step(fn: () => Entry[]): Promise<void> {
    return mutate(async () => {
      snapshot();
      const { phase, currentId } = db.meta;
      let changed: Entry[];
      try { changed = fn(); } catch (e) { history.pop(); throw e; }
      if (db.meta.phase !== phase || db.meta.currentId !== currentId) announcer.moved(phase);
      await Promise.all([store.saveMeta(db.meta), store.saveEntries(changed)]);
    });
  }

  // ---- the TV -------------------------------------------------------------------------------------
  // One screen plays the video. Any other page showing /display is a silent mirror.
  const tv = { id: null as string | null, seen: 0, player: 'idle' as TvPlayerState, time: 0, duration: 0, error: null as string | null };
  /** How far into the current song the TV is. */
  const played = { entryId: null as string | null, time: 0 };
  const tvStatus = (): TvStatus => ({
    connected: !!tv.id && now() - tv.seen < 15_000, player: tv.player, at: tv.seen, time: tv.time, duration: tv.duration, error: tv.error,
  });
  const resetPlayed = () => { played.entryId = db.meta.currentId; played.time = 0; tv.error = null; tv.time = 0; };

  const joinBase = (req?: Request) =>
    (db.config.publicUrl || opts.publicUrl || (req ? `${req.protocol}://${req.get('host')}` : lastBase)).replace(/\/+$/, '');
  let lastBase = '';
  const state = (): PublicState => publicState(db, now(), joinBase(), played.entryId === db.meta.currentId ? played.time : 0, announcer.cue);

  const clients = new Map<Response, { tv: boolean }>();
  function broadcast() {
    if (!clients.size) return;
    const msg = `event: state\ndata: ${JSON.stringify(state())}\n\n`;
    for (const res of clients.keys()) res.write(msg);
  }

  // ---- finding videos --------------------------------------------------------------------------------
  const matching = new Set<string>();
  let matchQueue: Promise<unknown> = Promise.resolve();
  /** Picks a karaoke video for a new song in the background. The host can always change it. */
  function autoMatch(entryId: string) {
    matching.add(entryId);
    matchQueue = matchQueue.then(async () => {
      const e = db.entries.find((x) => x.id === entryId);
      if (!e || e.video) return;
      const song = e.song;
      const v = await youtube.best(song, db.blocked);
      if (!v) return;
      const cur = db.entries.find((x) => x.id === entryId);
      if (!cur || cur.video || cur.song !== song) return;
      cur.video = v;
      cur.videoBy = 'auto';
      await store.saveEntries([cur]);
    }).catch((e) => { if (!(e instanceof RuleError)) console.error('match', e); })
      .finally(() => { matching.delete(entryId); broadcast(); });
  }

  /** The TV says a video will not play: never use it again, and swap in the next best one. */
  async function videoFailed(videoId: string) {
    if (!db.blocked.includes(videoId)) { db.blocked.push(videoId); await store.saveBlocked(db.blocked); }
    const e = current(db);
    if (!e || e.video?.id !== videoId) return;
    const next = await youtube.best(e.song, db.blocked, false).catch(() => null);
    await mutate(async () => {
      if (db.meta.currentId !== e.id || e.video?.id !== videoId) return;
      e.video = next;
      e.videoBy = next ? 'auto' : null;
      if (db.meta.phase === 'singing') {
        db.meta.phase = 'upnext';
        db.meta.phaseAt = now();
        resetPlayed();
        if (next) startSong(db, now());
      }
      await Promise.all([store.saveMeta(db.meta), store.saveEntries([e])]);
    });
  }

  // ---- cheers from the phones ---------------------------------------------------------------------------
  let pending: string[] = [];
  let cheerTimer: ReturnType<typeof setTimeout> | null = null;
  const cheerLog = new Map<string, number[]>();
  function cheer(device: string, emoji: string): boolean {
    const e = current(db);
    if (!e || (db.meta.phase !== 'singing' && db.meta.phase !== 'applause')) return false;
    const t = now();
    const recent = (cheerLog.get(device) ?? []).filter((x) => t - x < 3000);
    if (recent.length >= 12) return false;
    if (cheerLog.size > 500) cheerLog.clear();
    cheerLog.set(device, [...recent, t]);
    e.cheers++;
    if (pending.length < 30) pending.push(emoji);
    cheerTimer ??= setTimeout(() => {
      cheerTimer = null;
      const msg = `event: cheer\ndata: ${JSON.stringify({ emojis: pending, total: current(db)?.cheers ?? 0 })}\n\n`;
      pending = [];
      for (const [res, c] of clients) if (c.tv) res.write(msg);
      const cur = current(db);
      if (cur) void store.saveEntries([cur]).catch((err) => console.error('save cheers', err));
    }, 300);
    return true;
  }

  // After the applause: call the next singers, or go back to the QR code.
  const ticker = setInterval(() => { void tick(); }, 500);
  ticker.unref();
  async function tick() {
    announcer.tick();
    // The announcer always gets to finish, and the room gets a moment to clap.
    const wait = Math.max(db.config.applauseSec, announcer.cue ? announcer.cue.seconds + (announcer.cue.at - db.meta.phaseAt) / 1000 + 6 : 0);
    if (db.meta.phase !== 'applause' || now() < db.meta.phaseAt + wait * 1000) return;
    const at = db.meta.phaseAt;
    if (!db.config.autoNext && queued(db).length) return;
    await step(() => {
      if (db.meta.phase !== 'applause' || db.meta.phaseAt !== at) throw new RuleError('Too late.');
      return db.config.autoNext && queued(db).length ? callUp(db, now()) : toLobby(db, now());
    }).then(resetPlayed, () => undefined);
  }

  // ---- app ------------------------------------------------------------------------------------------------
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use((req, res, next) => {
    // YouTube's player refuses to run (error 153) on pages that hide where they are embedded.
    res.set({ 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Content-Type-Options': 'nosniff' });
    if (req.host) lastBase ||= `${req.protocol}://${req.get('host')}`;
    next();
  });
  // Live streams are left alone (they must not buffer).
  app.use(compression({ filter: (req, res) => !req.path.endsWith('/stream') && compression.filter(req, res) }));
  app.use(express.json({ limit: '50kb' }));

  function requireAuth(req: Request, res: Response, next: NextFunction) {
    if (auth.verify((req.get('authorization') ?? '').replace(/^Bearer\s+/i, ''))) return next();
    res.status(401).json({ error: 'Please log in again.' });
  }
  const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');

  app.get('/api/health', (_req, res) => { res.json({ ok: true }); });
  app.post('/api/auth/login', (req, res) => {
    if (!auth.check(req.body?.password)) {
      setTimeout(() => res.status(401).json({ error: 'Wrong password.' }), 600);
      return;
    }
    res.json({ token: auth.issue() });
  });

  // ---- public: TV and phones -------------------------------------------------------------------------------
  app.get('/api/public/state', (_req, res) => { res.set('Cache-Control', 'no-store').json(state()); });
  app.get('/api/public/stream', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 2000\nevent: state\ndata: ${JSON.stringify(state())}\n\n`);
    clients.set(res, { tv: req.query.tv === '1' });
    const ping = setInterval(() => res.write(`event: ping\ndata: ${now()}\n\n`), 15_000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
  });

  app.get('/api/public/songs', async (req, res) => { res.json({ songs: await songs.search(str(req.query.q, 100)) }); });

  /** The announcer's recordings, for the TV. A new recording always gets a new address. */
  app.get('/api/public/audio/:id', async (req, res) => {
    const mp3 = await announcer.audio(String(req.params.id));
    if (!mp3) { res.status(404).json({ error: 'Not found.' }); return; }
    res.set({ 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=31536000, immutable' }).send(mp3);
  });

  const deviceOf = (req: Request) => {
    const d = str(req.body?.device ?? req.get('x-device'), 64);
    if (!/^[\w-]{16,64}$/.test(d)) throw new RuleError('Please refresh the page and try again.', 400);
    return d;
  };
  app.post('/api/public/signup', async (req, res) => {
    const device = deviceOf(req);
    const e = await mutate(async () => {
      const x = addEntry(db, { id: newId(), kind: req.body?.kind, singers: req.body?.singers, song: req.body?.song, device, now: now() });
      await store.saveEntries([x]);
      return x;
    });
    autoMatch(e.id);
    res.status(201).json({ id: e.id });
  });
  app.delete('/api/public/signup/:id', async (req, res) => {
    const device = deviceOf(req);
    await mutate(async () => {
      const e = find(db, String(req.params.id));
      if (e.device !== device) throw new RuleError('That is not your song!', 403);
      if (e.status !== 'queued') throw new RuleError('Too late, you are on!');
      e.status = 'skipped';
      await store.saveEntries([e]);
    });
    res.json({ ok: true });
  });
  app.post('/api/public/cheer', (req, res) => {
    const emoji = str(req.body?.emoji, 8);
    if (!(CHEERS as readonly string[]).includes(emoji)) throw new RuleError('Unknown cheer.', 400);
    res.json({ ok: cheer(deviceOf(req), emoji) });
  });

  /** The TV's heartbeat: which song it is on, how far through, and whether anything went wrong. */
  app.post('/api/public/tv', async (req, res) => {
    const b = req.body ?? {};
    const id = str(b.id, 64);
    if (!id) throw new RuleError('Missing screen id.', 400);
    if (tv.id !== id) {
      if (tv.id && now() - tv.seen < 15_000) { res.json({ main: false }); return; }
      tv.id = id;
    }
    tv.seen = now();
    tv.player = PLAYER_STATES.includes(b.player) ? b.player : 'idle';
    tv.duration = Number(b.duration) || 0;
    const e = current(db);
    // Reports about an earlier song, or from before a restart, are old news.
    const fresh = !!e && db.meta.phase === 'singing' && b.entryId === e.id && b.seek === db.meta.seek.n && b.videoId === e.video?.id;
    if (fresh) {
      tv.time = Math.max(0, Number(b.time) || 0);
      played.entryId = e.id;
      played.time = tv.time;
      const code = Number(b.error) || 0;
      tv.error = code ? `YouTube error ${code}` : null;
      if (code && DEAD_VIDEO.has(code)) await videoFailed(str(b.videoId, 20));
      else if (b.player === 'ended') await step(() => finishSong(db, now())).catch(() => undefined);
    }
    res.json({ main: true });
  });
  // Closing the TV page frees its place at once, so a refresh does not wait to be the main screen again.
  app.post('/api/public/tv/bye', express.text({ type: '*/*', limit: '1kb' }), (req, res) => {
    const id = typeof req.body === 'string' ? req.body : '';
    if (id && tv.id === id) tv.seen = 0;
    res.json({ ok: true });
  });

  // ---- admin ---------------------------------------------------------------------------------------------------
  const api = express.Router();
  api.use(requireAuth);

  const adminEntry = (e: Entry): AdminEntry => ({ ...e, device: e.device ? 'phone' : null, blocked: !!e.video && db.blocked.includes(e.video.id), matching: matching.has(e.id),
    doubts: e.video && e.videoBy === 'auto' ? judge(e.song, e.video).doubts : [],
  });
  api.get('/admin/overview', (req, res) => {
    const o: Overview = {
      config: db.config,
      meta: db.meta,
      joinBase: joinBase(req),
      entries: db.entries.map(adminEntry),
      tv: tvStatus(),
      youtube: { hasKey: !!(db.secrets.youtubeKey || opts.youtubeKey), searchesToday: youtube.searchesToday, searchLimit: SEARCH_LIMIT, error: youtube.error, library: { songs: youtube.library.size, building: youtube.library.building } },
      announcer: { on: announcer.on, error: announcer.error },
      canUndo: history.length > 0,
      state: state(),
    };
    res.set('Cache-Control', 'no-store').json(o);
  });
  api.get('/admin/tv', (_req, res) => { res.set('Cache-Control', 'no-store').json(tvStatus()); });
  /** Forget which screen is the TV: the next one to report in becomes it. */
  api.post('/admin/tv/release', (_req, res) => { tv.id = null; tv.seen = 0; res.json({ ok: true }); });

  // The queue
  api.post('/admin/entries', async (req, res) => {
    const e = await mutate(async () => {
      const x = addEntry(db, { id: newId(), kind: req.body?.kind, singers: req.body?.singers, song: req.body?.song, device: null, now: now() });
      await store.saveEntries([x]);
      return x;
    });
    autoMatch(e.id);
    res.status(201).json({ id: e.id });
  });
  api.put('/admin/entries/:id', async (req, res) => {
    let rematch = false;
    const e = await mutate(async () => {
      const x = find(db, String(req.params.id));
      const b = req.body ?? {};
      const who = b.singers === undefined ? null : cleanSingers(b.kind ?? x.kind, b.singers);
      const song = b.song === undefined ? null : cleanSong(b.song);
      if (who) Object.assign(x, who);
      if (song && (song.title !== x.song.title || song.artist !== x.song.artist)) {
        x.song = song;
        if (x.status === 'queued') { x.video = null; x.videoBy = null; rematch = true; }
      }
      await store.saveEntries([x]);
      return x;
    });
    if (rematch) autoMatch(e.id);
    res.json({ ok: true });
  });
  api.delete('/admin/entries/:id', async (req, res) => {
    await step(() => {
      const e = find(db, String(req.params.id));
      if (e.status !== 'queued') throw new RuleError('Only waiting songs can be removed.');
      e.status = 'skipped';
      return [e];
    });
    res.json({ ok: true });
  });
  api.post('/admin/entries/:id/move', async (req, res) => {
    const to = Number(req.body?.to);
    if (!Number.isFinite(to)) throw new RuleError('Move it where?', 400);
    await step(() => moveEntry(db, String(req.params.id), to));
    res.json({ ok: true });
  });
  /** Back in the queue: an encore, or somebody who had gone missing. */
  api.post('/admin/entries/:id/again', async (req, res) => {
    const e = await mutate(async () => {
      const old = find(db, String(req.params.id));
      const x = addEntry(db, { id: newId(), kind: old.kind, singers: old.singers, song: old.song, device: null, now: now() });
      x.video = old.video;
      x.videoBy = old.videoBy;
      await store.saveEntries([x]);
      return x;
    });
    if (!e.video) autoMatch(e.id);
    res.status(201).json({ id: e.id });
  });
  api.post('/admin/entries/:id/match', (req, res) => {
    const e = find(db, String(req.params.id));
    if (!e.video) autoMatch(e.id);
    res.json({ ok: true });
  });
  /** Choose the video: `approve` keeps the app's guess, `video` is a search result, `link` a pasted address. */
  api.put('/admin/entries/:id/video', async (req, res) => {
    const id = String(req.params.id);
    const b = req.body ?? {};
    find(db, id);
    let v: Video | null = null;
    if (b.link !== undefined) v = await youtube.lookup(str(b.link, 300));
    else if (b.video) {
      const x = b.video as Partial<Video>;
      if (!/^[\w-]{11}$/.test(str(x.id))) throw new RuleError('That is not a YouTube video.', 400);
      v = {
        id: x.id!, title: str(x.title), channel: str(x.channel, 100), seconds: typeof x.seconds === 'number' && x.seconds > 0 ? x.seconds : null,
        thumb: `https://i.ytimg.com/vi/${x.id}/mqdefault.jpg`,
      };
    }
    await mutate(async () => {
      const e = find(db, id);
      if (v) {
        // Chosen by hand: give it another chance even if it failed before.
        if (db.blocked.includes(v.id)) { db.blocked = db.blocked.filter((x) => x !== v.id); await store.saveBlocked(db.blocked); }
        const changed = e.video?.id !== v.id;
        e.video = v;
        if (changed && db.meta.currentId === e.id && db.meta.phase === 'singing') {
          resetPlayed();
          db.meta.seek = { n: db.meta.seek.n + 1, to: 0 };
          await store.saveMeta(db.meta);
        }
      }
      if (!e.video) throw new RuleError('There is no video to keep yet.');
      e.videoBy = 'host';
      await store.saveEntries([e]);
    });
    res.json({ ok: true });
  });

  /** Best match first, each with whatever there is to be careful about. */
  const results = (list: Video[], song?: Song): VideoResult[] => {
    const once = list.filter((v, i) => list.findIndex((x) => x.id === v.id) === i);
    return (song ? rank(song, once) : once.map((v) => ({ ...v, verdict: { doubts: [] as string[] } })))
      .map(({ verdict, ...v }) => ({ ...v, blocked: db.blocked.includes(v.id), doubts: verdict.doubts }));
  };
  api.get('/admin/youtube/search', async (req, res) => {
    const q = str(req.query.q);
    const e = db.entries.find((x) => x.id === req.query.entry);
    const own = await youtube.library.search(q);
    // Out of searches? The library can still help.
    let error: string | null = null;
    const list = await youtube.search(q).catch((err: unknown) => { if (!own.length || !(err instanceof RuleError)) throw err; error = err.message; return []; });
    res.json({ videos: results([...own, ...list], e?.song), error });
  });
  /** What the app would suggest for this song. Free: nothing here uses up a search. */
  api.get('/admin/entries/:id/videos', async (req, res) => {
    const { song } = find(db, String(req.params.id));
    res.json({ videos: results(await youtube.suggest(song), song) });
  });
  api.post('/admin/youtube/library', (_req, res) => { void youtube.library.build(true); res.json({ ok: true }); });
  api.post('/admin/youtube/lookup', async (req, res) => {
    const v = await youtube.lookup(str(req.body?.link, 300));
    res.json({ video: { ...v, blocked: db.blocked.includes(v.id), doubts: [] } satisfies VideoResult });
  });
  /** A preview in the admin hit "cannot be played here", so the TV would too. */
  api.post('/admin/youtube/blocked', async (req, res) => {
    const id = str(req.body?.id, 20);
    if (!/^[\w-]{11}$/.test(id)) throw new RuleError('That is not a YouTube video.', 400);
    await mutate(async () => { if (!db.blocked.includes(id)) { db.blocked.push(id); await store.saveBlocked(db.blocked); } });
    res.json({ ok: true });
  });

  // Running the night
  const control = (name: string, fn: (req: Request) => Entry[]) => api.post(`/control/${name}`, async (req, res) => {
    // Two quick taps, or two hosts, must not move the night on twice.
    const expect = req.body?.expect;
    await step(() => {
      if (typeof expect === 'string' && expect !== db.meta.phase) throw new RuleError('The night has already moved on.');
      return fn(req);
    });
    resetPlayed();
    res.json({ phase: db.meta.phase });
  });
  control('callup', (req) => callUp(db, now(), typeof req.body?.id === 'string' ? req.body.id : undefined));
  control('start', () => startSong(db, now()));
  control('finish', () => finishSong(db, now()));
  control('lobby', () => toLobby(db, now()));
  control('skip', () => skipCurrent(db, now()));
  control('finale', () => finale(db, now()));
  api.post('/control/announce', async (_req, res) => { await mutate(() => announcer.replay()); res.json({ ok: true }); });

  const player = (name: string, fn: (req: Request) => void) => api.post(`/control/${name}`, async (req, res) => {
    await mutate(async () => { fn(req); await store.saveMeta(db.meta); });
    res.json({ ok: true });
  });
  const singing = () => { if (db.meta.phase !== 'singing') throw new RuleError('No song is playing.'); };
  player('pause', (req) => { singing(); db.meta.paused = req.body?.on === true; });
  player('seek', (req) => {
    singing();
    const to = Number(req.body?.to);
    if (!(to >= 0 && to < 36_000)) throw new RuleError('Jump to where?', 400);
    played.time = to;
    tv.time = to;
    db.meta.seek = { n: db.meta.seek.n + 1, to };
    db.meta.paused = false;
  });
  player('volume', (req) => {
    const v = Math.round(Number(req.body?.to));
    if (!(v >= 0 && v <= 100)) throw new RuleError('Volume is 0 to 100.', 400);
    db.meta.volume = v;
  });
  player('signups', (req) => { db.meta.signupsOpen = req.body?.open === true; });

  api.post('/control/undo', async (_req, res) => {
    await mutate(async () => {
      const last = history.pop();
      if (!last) throw new RuleError('Nothing to undo.');
      // Songs added since stay; only the running order and who is on stage go back.
      const { seek, volume, signupsOpen } = db.meta;
      // An accidental "end song" picks up where it was; a song that had finished starts again.
      const length = db.entries.find((e) => e.id === last.meta.currentId)?.video?.seconds ?? Infinity;
      const to = last.meta.phase === 'singing' && last.time < length - 10 ? last.time : 0;
      db.meta = { ...last.meta, volume, signupsOpen, paused: false, phaseAt: now(), seek: { n: seek.n + 1, to } };
      const changed: Entry[] = [];
      for (const m of last.marks) {
        const e = db.entries.find((x) => x.id === m.id);
        if (e) { Object.assign(e, m); changed.push(e); }
      }
      resetPlayed();
      announcer.silence();
      played.time = to;
      await Promise.all([store.saveMeta(db.meta), store.saveEntries(changed)]);
    });
    res.json({ phase: db.meta.phase });
  });

  // Setup
  announcer.routes(api, mutate);
  api.put('/admin/config', async (req, res) => {
    const b = req.body ?? {};
    await mutate(async () => {
      const c = { ...db.config };
      const int = (v: unknown, lo: number, hi: number, what: string) => {
        const n = Math.round(Number(v));
        if (!(n >= lo && n <= hi)) throw new RuleError(`${what} must be ${lo} to ${hi}.`, 400);
        return n;
      };
      if (typeof b.title === 'string') c.title = b.title.trim().slice(0, 40) || 'Christmas Karaoke';
      if (b.maxWaiting !== undefined) c.maxWaiting = int(b.maxWaiting, 1, 10, 'Songs waiting per phone');
      if (b.applauseSec !== undefined) c.applauseSec = int(b.applauseSec, 5, 60, 'Applause seconds');
      for (const k of ['fairOrder', 'autoNext', 'fullVideo'] as const) if (typeof b[k] === 'boolean') c[k] = b[k];
      if (typeof b.publicUrl === 'string') {
        const u = b.publicUrl.trim().replace(/\/+$/, '');
        if (u && !/^https?:\/\/[^\s/]+$/i.test(u)) throw new RuleError('The address should look like https://karaoke.example.com', 400);
        c.publicUrl = u;
      }
      db.config = c;
      await store.saveConfig(c);
    });
    res.json(db.config);
  });
  api.put('/admin/youtube-key', async (req, res) => {
    const key = str(req.body?.key, 200).trim();
    if (key && !/^[\w-]{20,}$/.test(key)) throw new RuleError('That does not look like an API key.', 400);
    await mutate(async () => { db.secrets.youtubeKey = key || null; await store.saveSecrets(db.secrets); });
    youtube.error = null;
    void youtube.library.build();
    res.json({ ok: true });
  });
  api.post('/admin/reset', async (req, res) => {
    if (req.body?.confirm !== 'RESET') throw new RuleError('Type RESET to confirm.', 400);
    await mutate(async () => {
      db.entries = [];
      db.meta = { ...emptyMeta(), volume: db.meta.volume, seek: { n: db.meta.seek.n + 1, to: 0 }, phaseAt: now() };
      history.length = 0;
      resetPlayed();
      await store.deleteAllEntries();
      await announcer.forgetNames();
      await store.saveMeta(db.meta);
    });
    res.json({ ok: true });
  });

  app.use('/api', api);
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Not found.' }); });

  // ---- web app ---------------------------------------------------------------------------------------------------
  if (opts.webDir && existsSync(opts.webDir)) {
    const web = opts.webDir;
    app.use(express.static(web, { index: false, maxAge: '1h', setHeaders(res, p) {
      if (p.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } }));
    const page = (name: string) => (_req: Request, res: Response) => { res.set('Cache-Control', 'no-cache').sendFile(path.join(web, name, 'index.html')); };
    app.get('/', page('.'));
    for (const name of ['display', 'admin', 'poster']) app.get([`/${name}`, `/${name}/`], page(name));
    app.get('/robots.txt', (_req, res) => { res.type('text').send('User-agent: *\nDisallow: /\n'); });
    app.get('/{*any}', (_req, res) => { res.redirect('/'); });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof RuleError) { res.status(err.status).json({ error: err.message }); return; }
    const status = (err as { status?: number })?.status;
    if (status && status >= 400 && status < 500) { res.status(status).json({ error: 'That request did not make sense.' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Try again.' });
  });

  await youtube.init();

  return {
    app, db, tick, library: youtube.library,
    close: async () => {
      clearInterval(ticker);
      youtube.library.close();
      if (cheerTimer) clearTimeout(cheerTimer);
      await queue;
      for (const c of clients.keys()) c.end();
    },
  };
}
