// Is this video a karaoke version of that song? Says how good a match it is, and what a person should check.
import type { Song, Video } from '../shared/types.ts';
import { plain } from '../shared/songbook.ts';

export interface Verdict {
  score: number;
  /** Reasons to have a look before it goes on the TV. None = as good as certain. */
  doubts: string[];
  /** Never pick this one without being asked. */
  reject: boolean;
}

/** Proper karaoke makers: words on the screen, nobody singing over it. */
const TRUSTED = /^(zoom karaoke( official)?|karafun( karaoke)?|stingray karaoke|sunfly karaoke|party tyme karaoke( channel)?|mr ?entertainer ?karaoke|karaokeonvevo|easy karaoke|atomic karaoke|cc karaoke|lets sing karaoke|sing king( karaoke)?)$/;
/** YouTube makes "Someone - Topic" channels by itself from albums: the music over a still picture, no words. */
const TOPIC = / - topic$/i;

const SOFT = new Set(['the', 'a', 'an', 'and']);
const NOISE = new Set(('karaoke version versions instrumental backing track tracks lyrics lyric words hd hq 4k uhd official video audio sing along singalong with without no lead vocal vocals only '
  + 'from by in style of as made famous popular originally performed original key premium remaster remastered radio edit single mix full song music on screen for to your '
  + 'zoom karafun stingray sunfly party tyme mr entertainer easy atomic cc uvr sam mdx singking king duet solo feat ft featuring stereo minus one new best quality high studio videoke hit').split(' '));
const PERSON = /\b(covers?|covered|sings?|singing|sung|performs|performing|performance|live|audition|reacts?|reaction|tutorial|lesson|vlog|contest|competition|drunk|pub|bar|club|wedding|birthday|attempt|challenge|practice|me|my|im|our|dad|mum|mom|husband|wife)\b/;
const MANY = /\b(medley|megamix|mashup|playlist|non ?stop|compilation|collection|hours?|top \d+|songs|mini|shorts?)\b/;
const OTHER_SOUND = /\b(piano|acoustic|guitar|ukulele|violin|orchestral|remix|rock version|reggae)\b/;
const NEW_KEY = /\b(semitones?|(higher|lower|female|male) (key|version)|key (of )?[+-]?\d|slowed|sped up|nightcore|8d)\b/;
const VOCALS_ON = /\b(vocal version|vocals version|guide vocals?|(with|w) (lead )?vocals?|lead vocals?|demo)\b/;
const VOCALS_OFF = /\b(no|without|minus|w o) (lead |guide |main )?vocals?\b/;

const word = (w: string) => (w === 'xmas' ? 'christmas' : w.length > 4 && w.endsWith('in') ? `${w}g` : w);
/** Words for comparing: "Rockin' Around the Xmas Tree" and "Rocking Around Christmas Tree" come out the same. */
export function words(s: string): string[] {
  const all = plain(s.replace(/\bp!nk\b/gi, 'pink')).split(' ').filter(Boolean).map(word);
  const strong = all.filter((w) => !SOFT.has(w));
  return strong.length ? strong : all;
}

/** How many letters have to change to turn one into the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Ways the song's own title gets written: with and without the part in brackets. */
function titles(song: Song): string[][] {
  const t = song.title.replace(/[([](feat|ft|featuring|with|from)\b.*?[)\]]/gi, ' ');
  const out = [words(t)];
  const short = words(t.replace(/[([].*?[)\]]/g, ' '));
  if (short.length && short.length < out[0].length) out.push(short);
  return out.filter((x) => x.length);
}
const acts = (artist: string) => artist.split(/\s*(?:&|,|\/|\+|\band\b|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\bx\b)\s*/i).map(words).filter((a) => a.length);

interface Token { w: string; part: number }
interface Spot { from: number; to: number; near: boolean; extra: string[]; byOther: boolean }

export function judge(song: Song, v: Video): Verdict {
  const channel = plain(v.channel);
  const topic = TOPIC.test(v.channel);
  const trusted = !topic && TRUSTED.test(channel);
  // "Artist - Title (Karaoke Version) | Channel": the parts matter, because "I Wish" is not "I Wish It Could Be...".
  const toks: Token[] = v.title.split(/\s+[-–—~]+\s*|\s*[-–—~]+\s+|[|•:()[\]"“”]+/).flatMap((p, part) => (plain(p) ? words(p).map((w) => ({ w, part })) : []));

  const own = titles(song);
  const artist = words(song.artist);
  const split = acts(song.artist);
  const names = split.length || !artist.length ? split : [artist];
  const ignore = new Set([...own[0] ?? [], ...artist]);
  const spots: Spot[] = [];
  const add = (from: number, to: number, near: boolean) => {
    const parts = new Set(toks.slice(from, to).map((t) => t.part));
    const spare = (t: Token) => parts.has(t.part) && !ignore.has(t.w) && !NOISE.has(t.w);
    const after = toks.slice(to);
    // "Title by Somebody" and "Title in the style of Somebody" name an act, not a longer title.
    const by = after.findIndex((t) => parts.has(t.part) && (t.w === 'by' || t.w === 'style'));
    const extra = [...toks.slice(0, from), ...(by >= 0 ? after.slice(0, by) : after)].filter(spare).map((t) => t.w);
    spots.push({ from, to, near, extra, byOther: by >= 0 && after.slice(by).some(spare) });
  };
  for (const t of own) {
    const joined = t.join('');
    for (let i = 0; i < toks.length; i++) {
      if (t.every((w, k) => toks[i + k]?.w === w)) { add(i, i + t.length, false); continue; }
      for (let n = Math.max(1, t.length - 1); n <= t.length + 1 && i + n <= toks.length; n++) {
        const here = toks.slice(i, i + n).map((x) => x.w).join('');
        if (Math.abs(here.length - joined.length) > joined.length * 0.2) continue;
        const d = distance(here, joined);
        if (d === 0 || (joined.length >= 6 && d <= joined.length * 0.2)) add(i, i + n, d > 0);
      }
    }
  }
  spots.sort((a, b) => a.extra.length - b.extra.length || Number(a.near) - Number(b.near) || (b.to - b.from) - (a.to - a.from));
  const spot = spots[0];
  if (!spot || spot.extra.length) return { score: -100, doubts: ['Looks like a different song'], reject: true };

  let score = 100;
  let reject = false;
  const doubts: string[] = [];
  const doubt = (cost: number, why: string) => { score -= cost; doubts.push(why); };
  if (spot.near) doubt(15, 'The title is not quite the same');

  const rest = toks.filter((_, i) => i < spot.from || i >= spot.to);
  const has = (w: string) => rest.some((t) => t.w === w);
  const named = names.some((a) => a.every(has) || (a.length > 1 && a[a.length - 1].length > 3 && has(a[a.length - 1])));
  const others = rest.filter((t) => !ignore.has(t.w) && !NOISE.has(t.w)).map((t) => t.w);
  if (named) score += 30;
  else if (names.length && !/^(traditional|various|unknown)/i.test(song.artist)) {
    if (others.length || spot.byOther) doubt(30, `Might not be the ${song.artist} version`);
    else doubt(10, 'Does not say whose version it is');
  }

  // What is left once the song and the artist are taken away says what kind of video it is.
  const about = rest.filter((t) => !artist.includes(t.w)).map((t) => t.w).join(' ');
  if (MANY.test(about)) { doubt(80, 'Not the whole song, or several songs'); reject = true; }
  if (!trusted && PERSON.test(about.replace(/\bsing along\b|\bsing king\b/g, ''))) { doubt(80, 'Looks like somebody singing it'); reject = true; }
  if (VOCALS_ON.test(about) && !VOCALS_OFF.test(about)) doubt(40, 'Has a singer on it already');
  if (NEW_KEY.test(about)) doubt(25, 'In a different key or speed');
  if (OTHER_SOUND.test(about)) doubt(20, 'A piano, acoustic or remixed version');

  const says = `${about} ${channel}`;
  if (trusted) score += 25;
  else if (topic) doubt(50, 'Music only: probably no words on the screen');
  else if (!/\bkaraoke\b/.test(about) && !/instrumental|backing track|sing ?along|karaoke/.test(says)) { doubt(80, 'Does not say karaoke'); reject = true; }
  else if (!/\bkaraoke\b/.test(about) && !/karaoke/.test(channel)) doubt(25, 'May not show the words');
  else if (!/karaoke|sing ?along|backing/.test(channel) && (v.views ?? 0) < 250_000) doubt(20, 'Not a karaoke channel: could be somebody singing');

  if (v.seconds !== null && (v.seconds < 75 || v.seconds > 600)) { doubt(60, v.seconds < 75 ? 'Too short' : 'Very long'); reject = true; }
  if (v.views) score += Math.min(8, Math.log10(v.views));
  return { score, doubts, reject };
}

/** Best first: the certain ones, then the doubtful, then the ones never to pick unasked. */
export function rank<T extends Video>(song: Song, videos: T[]): (T & { verdict: Verdict })[] {
  const tier = (x: Verdict) => (x.reject ? 2 : x.doubts.length ? 1 : 0);
  return videos.map((v, i) => { const j = judge(song, v); return { ...v, verdict: { ...j, score: j.score - i * 0.3 } }; })
    .sort((a, b) => tier(a.verdict) - tier(b.verdict) || b.verdict.score - a.verdict.score);
}
