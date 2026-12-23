// The rules of the night: who is in the queue, in what order, and what happens next.
import type { Announcement, Announcer, Config, Entry, Kind, Meta, PublicEntry, PublicState, Song, Video } from '../shared/types.ts';
import { plain } from '../shared/songbook.ts';
import { emptyAnnouncer } from './lines.ts';

export class RuleError extends Error {
  status: number;
  constructor(message: string, status = 409) { super(message); this.status = status; }
}

export interface Secrets { youtubeKey: string | null; elevenKey: string | null }

export interface DB {
  config: Config;
  meta: Meta;
  entries: Entry[];
  secrets: Secrets;
  /** Videos YouTube would not play inside the app. Never offered again. */
  blocked: string[];
  announcer: Announcer;
}

export function emptyMeta(): Meta {
  return { phase: 'lobby', phaseAt: 0, currentId: null, signupsOpen: true, paused: false, seek: { n: 0, to: 0 }, volume: 100 };
}
export function emptyDB(): DB {
  return {
    config: { title: 'Christmas Karaoke', maxWaiting: 2, fairOrder: true, applauseSec: 12, autoNext: true, fullVideo: false, publicUrl: '' },
    meta: emptyMeta(),
    entries: [],
    secrets: { youtubeKey: null, elevenKey: null },
    blocked: [],
    announcer: emptyAnnouncer(),
  };
}

const MAX_QUEUE = 120;
/** Time to swap singers, find the microphone and take a bow. */
const CHANGEOVER = 45;
const TYPICAL_SONG = 225;

export function cleanName(v: unknown): string {
  return String(v ?? '').replace(/[\p{C}<>]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 24).trim();
}
const cleanText = (v: unknown, max: number) => String(v ?? '').replace(/\p{C}/gu, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
export function cleanSong(v: unknown): Song {
  const b = (v ?? {}) as Record<string, unknown>;
  const title = cleanText(b.title, 100);
  if (!title) throw new RuleError('Pick a song first.', 400);
  const art = typeof b.art === 'string' && /^https:\/\/[a-z0-9.-]+\.(dzcdn\.net|mzstatic\.com)\//i.test(b.art) ? b.art.slice(0, 400) : null;
  return { title, artist: cleanText(b.artist, 100), art };
}
export function cleanSingers(kindIn: unknown, singersIn: unknown): { kind: Kind; singers: string[] } {
  const kind: Kind = kindIn === 'duo' ? 'duo' : 'solo';
  const singers = (Array.isArray(singersIn) ? singersIn : []).map(cleanName).slice(0, kind === 'duo' ? 2 : 1);
  if ((singers[0] ?? '').length < 2) throw new RuleError('Type your name (two letters or more).', 400);
  if (kind === 'duo' && (singers[1] ?? '').length < 2) throw new RuleError("Type your duet partner's name too.", 400);
  if (kind === 'duo' && plain(singers[0]) === plain(singers[1])) throw new RuleError('A duo needs two different people!', 400);
  return { kind, singers };
}

export const queued = (db: DB) => db.entries.filter((e) => e.status === 'queued').sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
export const current = (db: DB) => db.entries.find((e) => e.id === db.meta.currentId) ?? null;
export const find = (db: DB, entryId: string) => {
  const e = db.entries.find((x) => x.id === entryId);
  if (!e) throw new RuleError('That song is not in the list any more.', 404);
  return e;
};

/** How many goes these singers have had or are waiting for. A duo counts as its less greedy half. */
export function goes(entries: Entry[], singers: string[]): number {
  return Math.min(...singers.map((s) => entries.filter((e) => e.status !== 'skipped' && e.singers.some((x) => plain(x) === plain(s))).length));
}

/** Where a new song joins. With fair turns on, a first go is placed ahead of other people's second goes. */
function placeFor(db: DB, singers: string[]): number {
  const q = queued(db);
  if (!q.length) return 1;
  if (!db.config.fairOrder) return q[q.length - 1].order + 1;
  const mine = goes(db.entries, singers);
  // Which go each waiting song is for its singers: everything sung or waiting ahead of it.
  const before = db.entries.filter((e) => e.status === 'done' || e.status === 'current');
  let after = -1;
  q.forEach((e, i) => {
    if (goes(before, e.singers) <= mine) after = i;
    before.push(e);
  });
  // Whoever is first in the queue has probably been told they are next: never bump them.
  after = Math.max(after, 0);
  const lo = q[after].order;
  const hi = q[after + 1]?.order;
  return hi === undefined ? lo + 1 : (lo + hi) / 2;
}

export function addEntry(db: DB, input: { id: string; kind: unknown; singers: unknown; song: unknown; device: string | null; now: number }): Entry {
  const { kind, singers } = cleanSingers(input.kind, input.singers);
  const song = cleanSong(input.song);
  const q = queued(db);
  if (q.length >= MAX_QUEUE) throw new RuleError('The queue is full! Try again in a bit.');
  if (input.device !== null) {
    if (!db.meta.signupsOpen || db.meta.phase === 'finale') throw new RuleError('Sign-ups are closed. Ask the host nicely.');
    const mine = q.filter((e) => e.device === input.device);
    if (mine.length >= db.config.maxWaiting) {
      throw new RuleError(`You already have ${mine.length} song${mine.length === 1 ? '' : 's'} waiting. Sing ${mine.length === 1 ? 'it' : 'one'} first!`);
    }
    const same = q.find((e) => plain(e.song.title) === plain(song.title) && plain(e.song.artist) === plain(song.artist));
    if (same) throw new RuleError(`${same.singers.join(' & ')} already bagged that one. Pick another!`);
  }
  const e: Entry = {
    id: input.id, kind, singers, song, video: null, videoBy: null, status: 'queued', order: placeFor(db, singers),
    device: input.device, createdAt: input.now, startedAt: null, endedAt: null, cheers: 0,
  };
  db.entries.push(e);
  return e;
}

/** Puts a waiting song at a position (0 = next). Returns every song whose order changed. */
export function moveEntry(db: DB, entryId: string, to: number): Entry[] {
  const e = find(db, entryId);
  if (e.status !== 'queued') throw new RuleError('Only waiting songs can be moved.');
  const q = queued(db).filter((x) => x.id !== entryId);
  q.splice(Math.max(0, Math.min(q.length, Math.floor(to))), 0, e);
  const changed: Entry[] = [];
  q.forEach((x, i) => { if (x.order !== i + 1) { x.order = i + 1; changed.push(x); } });
  return changed;
}

function setPhase(db: DB, phase: Meta['phase'], now: number) {
  db.meta.phase = phase;
  db.meta.phaseAt = now;
}
/** Puts whoever is on stage back where they came from (first in the queue) or marks them finished. */
function clearStage(db: DB, how: 'done' | 'queued' | 'skipped', now: number): Entry[] {
  const c = current(db);
  db.meta.currentId = null;
  db.meta.paused = false;
  if (!c) return [];
  if (how === 'queued') {
    c.order = (queued(db)[0]?.order ?? 1) - 1;
    c.startedAt = null;
  } else c.endedAt ??= now;
  c.status = how;
  return [c];
}

/** Calls singers up to the front (the "Next up" screen). Without an id: whoever is first in the queue. */
export function callUp(db: DB, now: number, entryId?: string): Entry[] {
  const e = entryId ? find(db, entryId) : queued(db)[0];
  if (!e) throw new RuleError('Nobody is waiting to sing.');
  if (e.status !== 'queued') throw new RuleError('They are not in the queue.');
  // A song that was started counts as sung; one that was only announced goes back in the queue.
  const was = clearStage(db, db.meta.phase === 'upnext' ? 'queued' : 'done', now);
  e.status = 'current';
  db.meta.currentId = e.id;
  setPhase(db, 'upnext', now);
  return [...was, e];
}

export function startSong(db: DB, now: number): Entry[] {
  const e = current(db);
  if (!e || (db.meta.phase !== 'upnext' && db.meta.phase !== 'applause')) throw new RuleError('Call some singers up first.');
  if (!e.video) throw new RuleError('Choose a karaoke video for this song first.');
  e.startedAt = now;
  e.endedAt = null;
  db.meta.paused = false;
  db.meta.seek = { n: db.meta.seek.n + 1, to: 0 };
  setPhase(db, 'singing', now);
  return [e];
}

export function finishSong(db: DB, now: number): Entry[] {
  const e = current(db);
  if (!e || db.meta.phase !== 'singing') throw new RuleError('Nobody is singing.');
  e.endedAt = now;
  db.meta.paused = false;
  setPhase(db, 'applause', now);
  return [e];
}

/** Back to the QR code screen. Singers who were only called up keep their place at the front. */
export function toLobby(db: DB, now: number): Entry[] {
  const was = clearStage(db, db.meta.phase === 'upnext' ? 'queued' : 'done', now);
  setPhase(db, 'lobby', now);
  return was;
}

/** Singers who have vanished: off the stage, out of the queue, on with the show. */
export function skipCurrent(db: DB, now: number): Entry[] {
  if (!current(db)) throw new RuleError('Nobody is on stage.');
  const was = clearStage(db, 'skipped', now);
  setPhase(db, 'lobby', now);
  return was;
}

export function finale(db: DB, now: number): Entry[] {
  const was = clearStage(db, db.meta.phase === 'upnext' ? 'queued' : 'done', now);
  setPhase(db, 'finale', now);
  return was;
}

export const lengthOf = (v: Video | null) => v?.seconds ?? TYPICAL_SONG;

export function publicState(db: DB, now: number, joinUrl: string, playedSec: number, announce: Announcement | null = null): PublicState {
  const c = current(db);
  const { phase } = db.meta;
  let wait = 0;
  if (c && phase === 'upnext') wait = lengthOf(c.video) + CHANGEOVER;
  else if (c && phase === 'singing') wait = Math.max(0, lengthOf(c.video) - playedSec) + CHANGEOVER;
  const view = (e: Entry): PublicEntry => ({ id: e.id, kind: e.kind, singers: e.singers, song: e.song, waitSec: null });
  const queue = queued(db).map((e) => {
    const v = { ...view(e), waitSec: Math.round(wait) };
    wait += lengthOf(e.video) + CHANGEOVER;
    return v;
  });
  return {
    serverTime: now,
    title: db.config.title,
    joinUrl,
    phase,
    phaseAt: db.meta.phaseAt,
    signupsOpen: db.meta.signupsOpen && phase !== 'finale',
    maxWaiting: db.config.maxWaiting,
    now: c ? { ...view(c), videoId: c.video?.id ?? null, seconds: c.video?.seconds ?? null, cheers: c.cheers } : null,
    queue,
    sung: db.entries.filter((e) => e.status === 'done').sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0))
      .map((e) => ({ id: e.id, singers: e.singers, song: e.song, cheers: e.cheers })),
    applauseSec: db.config.applauseSec,
    announce,
    player: { fullVideo: db.config.fullVideo, paused: db.meta.paused, seek: db.meta.seek, volume: db.meta.volume, resumeAt: Math.max(0, playedSec) },
  };
}
