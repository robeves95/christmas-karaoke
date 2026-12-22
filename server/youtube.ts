// Finding karaoke videos with the YouTube Data API.
// YouTube allows 100 searches a day (reset at midnight Pacific time), so every search is remembered,
// and the app's own guesses leave some of the allowance for the host.
import type { Song, Video } from '../shared/types.ts';
import { plain } from '../shared/songbook.ts';
import { RuleError } from './engine.ts';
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

const GOOD_CHANNELS = /sing king|karafun|zoom karaoke|party tyme|stingray|sunfly|mr entertainer|singalong|karaoke/i;
/** How likely a video is to be a proper karaoke version of this song. Below zero = do not pick it unasked. */
export function karaokeScore(song: Song, v: Video): number {
  const t = ` ${plain(v.title)} `;
  let score = 0;
  if (/ karaoke /.test(t)) score += 40;
  else if (/ (instrumental|backing track|sing along) /.test(t)) score += 10;
  else score -= 60;
  const words = plain(song.title.replace(/\(.*?\)/g, '')).split(' ').filter(Boolean);
  const hit = words.filter((w) => t.includes(` ${w} `)).length / Math.max(1, words.length);
  score += hit === 1 ? 40 : hit >= 0.6 ? 10 : -60;
  const artist = plain(song.artist).split(' ').filter((w) => w.length > 2 && w !== 'and' && w !== 'the');
  if (artist.some((w) => t.includes(` ${w} `))) score += 15;
  if (GOOD_CHANNELS.test(v.channel)) score += 12;
  if (/ (with (lead )?vocals?|lead vocals?|vocal version|reaction|tutorial|lesson|cover by|live at|medley|megamix|1 hour|8d) /.test(t)) score -= 35;
  if (/ (higher|lower|female|male) key | (piano|acoustic|slowed|sped up|nightcore) /.test(t)) score -= 12;
  if (v.seconds !== null && (v.seconds < 75 || v.seconds > 600)) score -= 60;
  return score;
}

interface ApiVideo {
  id: string;
  snippet?: { title?: string; channelTitle?: string; thumbnails?: Record<string, { url: string }> };
  contentDetails?: { duration?: string; regionRestriction?: { allowed?: string[]; blocked?: string[] } };
  status?: { embeddable?: boolean; privacyStatus?: string };
}
const playable = (v: ApiVideo) => {
  const r = v.contentDetails?.regionRestriction;
  return v.status?.embeddable !== false && v.status?.privacyStatus !== 'private'
    && !r?.blocked?.includes(REGION) && (!r?.allowed || r.allowed.includes(REGION));
};
const toVideo = (v: ApiVideo): Video => ({
  id: v.id, title: v.snippet?.title ?? 'Untitled', channel: v.snippet?.channelTitle ?? '',
  seconds: isoSeconds(v.contentDetails?.duration), thumb: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
});

const pacificDay = (now: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);

export class YouTube {
  /** The last thing that went wrong, for the host to see. */
  error: string | null = null;
  private store: Store;
  private key: () => string | null;
  private now: () => number;
  private fetch: Fetch;
  private usage: Usage = { day: '', searches: 0 };
  private memory = new Map<string, SavedSearch>();
  private exhaustedDay = '';

  constructor(o: { store: Store; key: () => string | null; now: () => number; fetch: Fetch }) {
    this.store = o.store; this.key = o.key; this.now = o.now; this.fetch = o.fetch;
  }
  async init() { this.usage = await this.store.getUsage(); }

  get searchesToday() {
    const day = pacificDay(this.now());
    return this.exhaustedDay === day ? SEARCH_LIMIT : this.usage.day === day ? this.usage.searches : 0;
  }

  private async get<T>(path: string, params: Record<string, string>): Promise<T> {
    const key = this.key();
    if (!key) throw new RuleError('YouTube search is not set up yet. Add the API key in Settings, or paste a YouTube link.');
    let res: Response;
    try {
      // The key goes in a header, so it never ends up in a logged address.
      res = await this.fetch(`${API}/${path}?${new URLSearchParams(params)}`, { headers: { 'X-Goog-Api-Key': key }, signal: AbortSignal.timeout(8000) });
    } catch { throw this.fail('Could not reach YouTube. Try again, or paste a YouTube link.'); }
    if (res.ok) { this.error = null; return await res.json() as T; }
    const body = await res.json().catch(() => ({})) as { error?: { message?: string; status?: string; errors?: { reason?: string }[] } };
    const reason = body.error?.errors?.[0]?.reason ?? '';
    console.error('youtube', path, res.status, reason, body.error?.message);
    if (res.status === 429 || /quota|rateLimit/i.test(reason) || body.error?.status === 'RESOURCE_EXHAUSTED') {
      if (path === 'search') this.exhaustedDay = pacificDay(this.now());
      throw this.fail("Today's YouTube searches are used up (they come back at 8am UK time). Paste a YouTube link instead.");
    }
    if (res.status === 400 || res.status === 403) throw this.fail('YouTube refused the API key. Check it in Settings.');
    throw this.fail('YouTube had a problem. Try again, or paste a YouTube link.');
  }
  private fail(message: string) { this.error = message; return new RuleError(message, 502); }

  private async details(ids: string[]): Promise<ApiVideo[]> {
    if (!ids.length) return [];
    const r = await this.get<{ items?: ApiVideo[] }>('videos', { part: 'snippet,contentDetails,status', id: ids.join(','), maxResults: '50' });
    const by = new Map((r.items ?? []).map((v) => [v.id, v]));
    return ids.map((i) => by.get(i)).filter((v): v is ApiVideo => !!v);
  }

  /** `auto` = the app is guessing for itself, so it stops while the host still has searches left. */
  async search(query: string, auto = false): Promise<Video[]> {
    const q = plain(query).slice(0, 150);
    if (!q) return [];
    const saved = this.memory.get(q) ?? await this.store.getSearch(q).catch(() => null);
    if (saved && this.now() - saved.at < REMEMBER_MS) { this.memory.set(q, saved); return saved.results; }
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

  /** The best karaoke version of a song, or null when nothing looks right. */
  async best(song: Song, blocked: string[], auto = true): Promise<Video | null> {
    const results = await this.search(karaokeQuery(song), auto);
    const ranked = results.filter((v) => !blocked.includes(v.id))
      .map((v, i) => ({ v, s: karaokeScore(song, v) - i })).sort((a, b) => b.s - a.s);
    return ranked[0] && ranked[0].s > 0 ? ranked[0].v : null;
  }
}
export const karaokeQuery = (s: Song) => `${s.title} ${s.artist} karaoke`.replace(/\s+/g, ' ').trim();
