// The song lists of the big karaoke channels, kept by the app so most songs never need a YouTube search.
// YouTube only allows 100 searches a day, but reading a channel's list of uploads comes out of a separate
// allowance of 10,000, at one per 50 videos. The whole library costs about 1,600.
import type { Song } from '../shared/types.ts';
import { rank, words } from './match.ts';
import type { Store } from './store/types.ts';

/** Every one of these lets its videos play outside YouTube. (Sing King, the biggest, does not.) */
export const CHANNELS: { id: string; name: string }[] = [
  { id: 'UCrk8mp-ugqtAbjif6JARjlw', name: 'Zoom Karaoke Official' },
  { id: 'UCbqcG1rdt9LMwOJN4PyGTKg', name: 'KaraFun Karaoke' },
  { id: 'UCWLqO9ztz16a_Ko4YB9PnFQ', name: 'PARTY TYME KARAOKE CHANNEL' },
  { id: 'UC8saA2uSz4hIUAo31Y5cM2w', name: 'MrEntertainerKaraoke' },
  { id: 'UCYi9TC1HC_U2kaRAK6I4FSQ', name: 'Stingray Karaoke' },
  { id: 'UC-tDkOgdiO7FPav2sF5nkUg', name: 'Easy Karaoke' },
  { id: 'UCcKX_cqJR4RwW5dxeqHbseQ', name: 'Sunfly Karaoke' },
  { id: 'UC3SOaldVjzrk9wkN2-gXCQw', name: "Let's Sing Karaoke" },
  { id: 'UCutZyApGOjqhOS-pp7yAj4Q', name: 'Atomic Karaoke' },
  { id: 'UCQHthJbbEt6osR39NsST13g', name: 'KaraokeOnVEVO' },
];
/** YouTube asks for stored details to be refreshed within 30 days. */
const REFRESH_MS = 20 * 24 * 60 * 60 * 1000;
const MAX_PAGES = 420;
const RETRY_MS = 10 * 60 * 1000;
/** Clips, adverts and compilations. */
const SKIP = /#shorts?\b|\bmini karaoke\b|^(private|deleted) video$/i;

export type Track = [id: string, title: string];
export interface SavedChannel { at: number; tracks: Track[] }
interface Loaded { at: number; name: string; tracks: Track[]; plain: string[] }
interface Page { nextPageToken?: string; items?: { snippet?: { title?: string; resourceId?: { videoId?: string } } }[] }
export interface Hit { id: string; title: string; channel: string; seconds: null; thumb: string }

const breathe = () => new Promise<void>((r) => { setImmediate(r); });

export class Library {
  building = false;
  ready: Promise<void> = Promise.resolve();
  private channels = new Map<string, Loaded>();
  private store: Store;
  private now: () => number;
  private page: (params: Record<string, string>) => Promise<unknown>;
  private hasKey: () => boolean;
  private changed: () => void;
  private retry: ReturnType<typeof setTimeout> | null = null;

  constructor(o: { store: Store; now: () => number; page: (params: Record<string, string>) => Promise<unknown>; hasKey: () => boolean; changed: () => void }) {
    this.store = o.store; this.now = o.now; this.page = o.page; this.hasKey = o.hasKey; this.changed = o.changed;
  }

  get size() { let n = 0; for (const c of this.channels.values()) n += c.tracks.length; return n; }
  get complete() { return this.channels.size === CHANNELS.length; }

  /** Reads what is saved, then fetches whatever is missing or old in the background. */
  init() {
    this.ready = (async () => {
      const saved = await this.store.getLibrary();
      for (const c of CHANNELS) if (saved[c.id]) await this.use(c, saved[c.id]);
    })().catch((e) => { console.error('library load', e); });
    void this.ready.then(() => this.build());
  }
  close() { if (this.retry) clearTimeout(this.retry); }

  private async use(c: { id: string; name: string }, s: SavedChannel) {
    const plain: string[] = [];
    for (let i = 0; i < s.tracks.length; i++) {
      plain.push(` ${words(s.tracks[i][1]).join(' ')} `);
      if (i % 2000 === 1999) await breathe(); // the phones and the TV come first
    }
    this.channels.set(c.id, { at: s.at, name: c.name, tracks: s.tracks, plain });
  }

  async build(force = false): Promise<void> {
    if (this.building || !this.hasKey()) return;
    const due = CHANNELS.filter((c) => { const have = this.channels.get(c.id); return force || !have || this.now() - have.at > REFRESH_MS; });
    if (!due.length) return;
    this.building = true;
    this.close();
    this.changed();
    const done = await Promise.all(due.map(async (c) => {
      try {
        const s = { at: this.now(), tracks: await this.fetchAll(c.id) };
        await this.use(c, s);
        await this.store.saveLibrary(c.id, s);
        return true;
      } catch (e) { console.error('library', c.name, (e as Error).message); return false; }
      finally { this.changed(); }
    }));
    this.building = false;
    this.changed();
    console.log(`library: ${this.size} videos from ${this.channels.size} channels`);
    if (done.includes(false)) { this.retry = setTimeout(() => { void this.build(); }, RETRY_MS); this.retry.unref(); }
  }

  private async fetchAll(channel: string): Promise<Track[]> {
    const out = new Map<string, string>();
    let pageToken = '';
    for (let n = 0; n < MAX_PAGES; n++) {
      const params = {
        part: 'snippet', playlistId: `UU${channel.slice(2)}`, maxResults: '50', fields: 'nextPageToken,items/snippet(title,resourceId/videoId)', ...(pageToken && { pageToken }),
      };
      const r = await this.page(params).catch(() => this.page(params)) as Page;
      for (const { snippet: s } of r.items ?? []) if (s?.title && s.resourceId?.videoId && !SKIP.test(s.title)) out.set(s.resourceId.videoId, s.title.slice(0, 200));
      if (!r.nextPageToken) break;
      pageToken = r.nextPageToken;
    }
    if (!out.size) throw new Error('no videos found');
    return [...out];
  }

  private *filter(ok: (plain: string) => boolean): Generator<Hit> {
    for (const c of this.channels.values()) {
      for (let i = 0; i < c.tracks.length; i++) {
        if (ok(c.plain[i])) yield { id: c.tracks[i][0], title: c.tracks[i][1], channel: c.name, seconds: null, thumb: `https://i.ytimg.com/vi/${c.tracks[i][0]}/mqdefault.jpg` };
      }
    }
  }

  /** The likeliest versions of a song, best first. */
  async find(song: Song, limit = 8): Promise<Hit[]> {
    await this.ready;
    const longest = (w: string[]) => w.reduce((a, b) => (b.length > a.length ? b : a), '');
    const title = longest(words(song.title.replace(/[([].*?[)\]]/g, ' ')));
    const artist = longest(words(song.artist));
    if (!title) return [];
    // Either the main word of the title, or the artist (which finds titles that are spelt differently).
    const hits = [...this.filter((p) => p.includes(` ${title} `) || (artist.length > 3 && p.includes(` ${artist} `)))];
    return rank(song, hits).filter((h) => !h.verdict.reject).slice(0, limit);
  }

  /** Plain word search, for the host typing in the picker. */
  async search(text: string, limit = 12): Promise<Hit[]> {
    await this.ready;
    const want = words(text).filter((w) => w !== 'karaoke' && w !== 'version');
    if (!want.length) return [];
    const out: Hit[] = [];
    for (const h of this.filter((p) => want.every((w) => p.includes(` ${w}`)))) if (out.push(h) >= limit) break;
    return out;
  }
}
