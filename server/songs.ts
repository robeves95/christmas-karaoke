// The song search on people's phones: real titles and artists from Deezer (or iTunes if Deezer is down).
// Neither needs a key, and neither uses up any YouTube searches.
import type { Song } from '../shared/types.ts';
import { plain, searchSongbook } from '../shared/songbook.ts';
import type { Fetch } from './youtube.ts';

const NOT_THE_SONG = /karaoke|tribute|made famous|in the style of|originally performed|instrumental|backing track|cover version|8-bit|lullaby|ringtone|workout/i;
export function tidyTitle(t: string): string {
  return t
    .replace(/\s*[([](?=[^)\]]*\b(remaster(ed)?|live|version|edit|mix|remix|mono|stereo|feat\.?|ft\.?|with|from|explicit|bonus|deluxe|radio|single|soundtrack|\d{4})\b)[^)\]]*[)\]]/gi, '')
    .replace(/\s+-\s+.*\b(remaster(ed)?|live|version|edit|mix|remix|mono|stereo|single|radio|from)\b.*$/i, '')
    .trim() || t.trim();
}

export class SongSearch {
  private fetch: Fetch;
  private cache = new Map<string, Promise<Song[]>>();
  constructor(f: Fetch) { this.fetch = f; }

  async search(query: string): Promise<Song[]> {
    const q = plain(query).slice(0, 80);
    if (q.length < 2) return [];
    let hit = this.cache.get(q);
    if (!hit) {
      hit = this.lookup(q);
      this.cache.set(q, hit);
      if (this.cache.size > 800) this.cache.delete(this.cache.keys().next().value!);
      hit.then((r) => { if (!r.length) this.cache.delete(q); }, () => this.cache.delete(q));
    }
    const online = await hit.catch(() => [] as Song[]);
    const out: Song[] = [];
    const seen = new Set<string>();
    for (const s of [...online, ...searchSongbook(q).map((x) => ({ ...x, art: null }))]) {
      // One row per song and lead artist: "X" and "X (Remastered)" are the same to a singer.
      const key = `${plain(s.title)}|${plain(s.artist).split(' ')[0]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
    }
    return out.slice(0, 12);
  }

  private async lookup(q: string): Promise<Song[]> {
    try {
      const r = await this.json<{ data?: { title: string; title_short?: string; artist?: { name?: string }; album?: { title?: string; cover_medium?: string } }[]; error?: unknown }>(
        `https://api.deezer.com/search?limit=40&q=${encodeURIComponent(q)}`);
      if (r.error || !r.data) throw new Error('deezer error');
      return tidy(r.data.map((d) => ({ title: d.title_short || d.title, artist: d.artist?.name ?? '', art: d.album?.cover_medium ?? null, album: d.album?.title ?? '' })));
    } catch (e) {
      console.error('deezer', (e as Error).message);
      const r = await this.json<{ results?: { trackName?: string; artistName?: string; collectionName?: string; artworkUrl100?: string }[] }>(
        `https://itunes.apple.com/search?media=music&entity=song&country=GB&limit=40&term=${encodeURIComponent(q)}`);
      return tidy((r.results ?? []).map((d) => ({ title: d.trackName ?? '', artist: d.artistName ?? '', art: d.artworkUrl100 ?? null, album: d.collectionName ?? '' })));
    }
  }
  private async json<T>(url: string): Promise<T> {
    const res = await this.fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json() as T;
  }
}
const tidy = (list: (Song & { album: string })[]): Song[] => list
  .filter((s) => s.title && !NOT_THE_SONG.test(`${s.title} ${s.artist} ${s.album}`))
  .map(({ title, artist, art }) => ({ title: tidyTitle(title), artist, art }));
