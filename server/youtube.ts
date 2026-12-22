// Finding karaoke videos with the YouTube Data API.
// The app's own library (library.ts) answers most songs. YouTube allows 100 searches a day (reset at midnight
// Pacific time), so they are for the rest: every search is remembered, and the app's own leave some for the host.
import type { Song, Video } from '../shared/types.ts';
import { plain } from '../shared/songbook.ts';
import { RuleError } from './engine.ts';
import { Library } from './library.ts';
import { rank, type Verdict } from './match.ts';
import type { SavedSearch, Store, Usage } from './store/types.ts';

export const SEARCH_LIMIT = 100;
const HOST_RESERVE = 25;
const REMEMBER_MS = 25 * 24 * 60 * 60 * 1000;
const REGION = 'GB';
const API = 'https://www.googleapis.com/youtube/v3';

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The video id from a link in any of the shapes YouTube shares them in, or a bare id. */
export function videoIdFrom(input: string): string | null {
  const s = input.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.split('/')[1] ?? null;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = u.searchParams.get('v') ?? u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/)?.[1] ?? null;
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

/** "PT4M13S" -> 253 */
export function isoSeconds(d: string | undefined): number | null {
  const m = d?.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return null;
  const [, dd, h, mi, s] = m.map((x) => Number(x ?? 0));
  return dd * 86400 + h * 3600 + mi * 60 + s || null;
}

interface ApiVideo {
  id: string;
  snippet?: { title?: string; channelTitle?: string; thumbnails?: Record<string, { url: string }> };
  contentDetails?: { duration?: string; regionRestriction?: { allowed?: string[]; blocked?: string[] } };
  status?: { embeddable?: boolean; privacyStatus?: string };
  statistics?: { viewCount?: string };
}
const playable = (v: ApiVideo) => {
  const r = v.contentDetails?.regionRestriction;
  return v.status?.embeddable !== false && v.status?.privacyStatus !== 'private'
    && !r?.blocked?.includes(REGION) && (!r?.allowed || r.allowed.includes(REGION));
};
const toVideo = (v: ApiVideo): Video => ({
  id: v.id, title: v.snippet?.title ?? 'Untitled', channel: v.snippet?.channelTitle ?? '',
  seconds: isoSeconds(v.contentDetails?.duration), thumb: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
  ...(v.statistics?.viewCount && { views: Number(v.statistics.viewCount) || 0 }),
});

const pacificDay = (now: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);

export class YouTube {
  /** The last thing that went wrong, for the host to see. */
  error: string | null = null;
  readonly library: Library;
  private store: Store;
  private key: () => string | null;
  private now: () => number;
  private fetch: Fetch;
  private usage: Usage = { day: '', searches: 0 };
  private memory = new Map<string, SavedSearch>();
  private exhaustedDay = '';

  constructor(o: { store: Store; key: () => string | null; now: () => number; fetch: Fetch; changed?: () => void }) {
    this.store = o.store; this.key = o.key; this.now = o.now; this.fetch = o.fetch;
    this.library = new Library({
      store: o.store, now: o.now, hasKey: () => !!o.key(), changed: o.changed ?? (() => undefined), page: (params) => this.get('playlistItems', params, true),
    });
  }
  async init() { this.usage = await this.store.getUsage(); this.library.init(); }

  get searchesToday() {
    const day = pacificDay(this.now());
    return this.exhaustedDay === day ? SEARCH_LIMIT : this.usage.day === day ? this.usage.searches : 0;
  }

  /** `quiet` = work in the background: a failure is not worth telling the host about. */
  private async get<T>(path: string, params: Record<string, string>, quiet = false): Promise<T> {
    const key = this.key();
    if (!key) throw new RuleError('YouTube search is not set up yet. Add the API key in Settings, or paste a YouTube link.');
    let res: Response;
    try {
      // The key goes in a header, so it never ends up in a logged address.
      res = await this.fetch(`${API}/${path}?${new URLSearchParams(params)}`, { headers: { 'X-Goog-Api-Key': key }, signal: AbortSignal.timeout(8000) });
    } catch { throw this.fail('Could not reach YouTube. Try again, or paste a YouTube link.', quiet); }
    if (res.ok) {
      if (this.searchesToday < SEARCH_LIMIT) this.error = null;
      return await res.json() as T;
    }
    const body = await res.json().catch(() => ({})) as { error?: { message?: string; status?: string; errors?: { reason?: string }[] } };
    const reason = body.error?.errors?.[0]?.reason ?? '';
    console.error('youtube', path, res.status, reason, body.error?.message);
    if (res.status === 429 || /quota|rateLimit/i.test(reason) || body.error?.status === 'RESOURCE_EXHAUSTED') {
      if (path !== 'search') throw this.fail('YouTube is not answering any more questions today. Paste a YouTube link instead.', quiet);
      this.exhaustedDay = pacificDay(this.now());
      throw this.fail("Today's YouTube searches are used up (they come back at 8am UK time). Songs in the karaoke library still work, or paste a YouTube link.");
    }
    if (res.status === 400 || res.status === 403) throw this.fail('YouTube refused the API key. Check it in Settings.', quiet);
    throw this.fail('YouTube had a problem. Try again, or paste a YouTube link.', quiet);
  }
  private fail(message: string, quiet = false) { if (!quiet) this.error = message; return new RuleError(message, 502); }

  private async details(ids: string[]): Promise<ApiVideo[]> {
    if (!ids.length) return [];
    const r = await this.get<{ items?: ApiVideo[] }>('videos', { part: 'snippet,contentDetails,status,statistics', id: ids.join(','), maxResults: '50' });
    const by = new Map((r.items ?? []).map((v) => [v.id, v]));
    return ids.map((i) => by.get(i)).filter((v): v is ApiVideo => !!v);
  }

  private async remembered(q: string): Promise<SavedSearch | null> {
    const saved = this.memory.get(q) ?? await this.store.getSearch(q).catch(() => null);
    if (!saved || this.now() - saved.at >= REMEMBER_MS) return null;
    this.memory.set(q, saved);
    return saved;
  }

  /** `auto` = the app is guessing for itself, so it stops while the host still has searches left. */
  async search(query: string, auto = false): Promise<Video[]> {
    const q = plain(query).slice(0, 150);
    if (!q) return [];
    const saved = await this.remembered(q);
    if (saved) return saved.results;
    if (auto && this.searchesToday >= SEARCH_LIMIT - HOST_RESERVE) throw new RuleError('Leaving the last YouTube searches for the host.');
    const day = pacificDay(this.now());
    this.usage = { day, searches: (this.usage.day === day ? this.usage.searches : 0) + 1 };
    void this.store.saveUsage(this.usage).catch((e) => console.error('save usage', e));
    const r = await this.get<{ items?: { id?: { videoId?: string } }[] }>('search', {
      part: 'id', type: 'video', q, maxResults: '25', videoEmbeddable: 'true', videoSyndicated: 'true', regionCode: REGION, safeSearch: 'moderate',
    });
    const ids = (r.items ?? []).map((i) => i.id?.videoId).filter((x): x is string => !!x);
    const results = (await this.details([...new Set(ids)])).filter(playable).map(toVideo);
    const entry = { at: this.now(), results };
    this.memory.set(q, entry);
    void this.store.saveSearch(q, entry).catch((e) => console.error('save search', e));
    return results;
  }

  /** Details of one video from a pasted link. Works without an API key, just with less detail. */
  async lookup(link: string): Promise<Video> {
    const id = videoIdFrom(link);
    if (!id) throw new RuleError('That does not look like a YouTube link.', 400);
    if (this.key()) {
      try {
        const [v] = await this.details([id]);
        if (!v) throw new RuleError('YouTube has no video at that link.', 404);
        if (!playable(v)) throw new RuleError('The owner of that video does not let it play outside YouTube. Pick another.');
        return toVideo(v);
      } catch (e) { if (!(e instanceof RuleError) || e.status !== 502) throw e; } // the API is unwell: try without it
    }
    const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`;
    const res = await this.fetch(url, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (res?.status === 401 || res?.status === 403) throw new RuleError('The owner of that video does not let it play outside YouTube. Pick another.');
    if (res?.status === 400 || res?.status === 404) throw new RuleError('YouTube has no video at that link.', 404);
    const b = (res?.ok ? await res.json().catch(() => ({})) : {}) as { title?: string; author_name?: string };
    return { id, title: b.title ?? 'YouTube video', channel: b.author_name ?? '', seconds: null, thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` };
  }

  /** Versions of a song from the library, checked to be playable here. Costs no searches. */
  private async fromLibrary(song: Song): Promise<Video[]> {
    const hits = await this.library.find(song);
    if (!hits.length) return [];
    try { return (await this.details(hits.map((h) => h.id))).filter(playable).map(toVideo); }
    catch { return hits; } // YouTube is unwell: these channels' videos nearly always play
  }

  /** The best karaoke version of a song, or null when nothing looks right. */
  async best(song: Song, blocked: string[], auto = true): Promise<Video | null> {
    const pick = (list: Video[]) => {
      const top = rank(song, list.filter((v, i) => !blocked.includes(v.id) && list.findIndex((x) => x.id === v.id) === i)).find((v) => !v.verdict.reject);
      return top ?? null;
    };
    const bare = (v: (Video & { verdict: Verdict }) | null) => { if (!v) return null; const { verdict: _, ...rest } = v; return rest; };
    const own = await this.fromLibrary(song);
    const first = pick(own);
    if (first && !first.verdict.doubts.length) return bare(first);
    let found: Video[];
    try { found = await this.search(karaokeQuery(song), auto); }
    catch (e) { if (first) return bare(first); throw e; }
    return bare(pick([...own, ...found]));
  }

  /** What to show the host first, without spending a search. */
  async suggest(song: Song): Promise<Video[]> {
    const saved = await this.remembered(plain(karaokeQuery(song)).slice(0, 150));
    return [...await this.fromLibrary(song), ...saved?.results ?? []];
  }
}
export const karaokeQuery = (s: Song) => `${s.title} ${s.artist} karaoke`.replace(/\s+/g, ' ').trim();
