// Small synthesised sound effects (no audio files): a pop, a fanfare and a round of applause.
let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch { return null; }
}
/** Call from a click so the browser lets us make sound later. */
export function unlockSound() { audio(); }

function note(freq: number, at: number, len: number, type: OscillatorType = 'square', vol = 0.12) {
  const c = audio();
  if (!c) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  const t = c.currentTime + at;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + len);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + len + 0.05);
}

export function playPop() { note(880, 0, 0.08, 'sine', 0.15); note(1320, 0.05, 0.1, 'sine', 0.1); }
export function playFanfare() {
  const seq: [number, number, number][] = [[523, 0, 0.14], [659, 0.14, 0.14], [784, 0.28, 0.14], [1047, 0.42, 0.5], [784, 0.62, 0.12], [1047, 0.74, 0.7]];
  for (const [f, at, len] of seq) { note(f, at, len, 'square', 0.12); note(f / 2, at, len, 'triangle', 0.12); }
}

/** A roomful of people clapping: hundreds of tiny bursts of noise that swell and die away. */
export function playApplause(sec = 6) {
  const c = audio();
  if (!c) return;
  const rate = c.sampleRate;
  const buf = c.createBuffer(2, rate * sec, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < 90 * sec; i++) {
      const at = Math.random() * (sec - 0.1);
      const swell = Math.min(1, at / 0.5) * Math.min(1, (sec - at) / (sec * 0.6));
      const start = Math.floor(at * rate);
      const len = Math.floor(rate * (0.008 + Math.random() * 0.014));
      const vol = (0.12 + Math.random() * 0.3) * swell;
      for (let j = 0; j < len; j++) d[start + j] += (Math.random() * 2 - 1) * vol * (1 - j / len) ** 2;
    }
  }
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 0.5;
  const g = c.createGain();
  g.gain.value = 0.9;
  src.connect(f).connect(g).connect(c.destination);
  src.start();
}

/** Clips joined end to end with the silence trimmed off and the loudness evened out, so a name recorded tonight
 *  follows on from a line recorded last week. `wait` leaves room for the fanfare. */
export function sayClips(parts: { url: string; gap: number }[], wait: number): { stop(): void; done: Promise<'said' | 'failed' | 'stopped'> } {
  const c = audio();
  const playing: AudioBufferSourceNode[] = [];
  let stopped = false;
  let finish: (v: 'said' | 'failed' | 'stopped') => void = () => undefined;
  const done = new Promise<'said' | 'failed' | 'stopped'>((r) => { finish = r; });
  const run = async () => {
    if (!c) return finish('failed');
    const start = c.currentTime + wait;
    const clips = new Map<string, Promise<Clip>>();
    for (const p of parts) if (!clips.has(p.url)) clips.set(p.url, loadClip(c, p.url));
    const ready = await Promise.all(parts.map((p) => clips.get(p.url)!));
    if (stopped) return;
    const loud = c.createDynamicsCompressor();
    loud.threshold.value = -14; loud.ratio.value = 6; loud.attack.value = 0.003; loud.release.value = 0.2;
    loud.connect(c.destination);
    let at = Math.max(start, c.currentTime + 0.05);
    ready.forEach((clip, i) => {
      const src = c.createBufferSource();
      const g = c.createGain();
      src.buffer = clip.buffer;
      g.gain.value = clip.gain;
      src.connect(g).connect(loud);
      at += parts[i].gap;
      src.start(at, clip.from, clip.length);
      at += clip.length;
      playing.push(src);
    });
    setTimeout(() => finish('said'), (at - c.currentTime) * 1000);
  };
  run().catch((e) => { console.error('announcer', e); finish('failed'); });
  return { stop() { stopped = true; for (const s of playing) { try { s.stop(); } catch { /* not started */ } } finish('stopped'); }, done };
}
interface Clip { buffer: AudioBuffer; from: number; length: number; gain: number }
async function loadClip(c: AudioContext, url: string): Promise<Clip> {
  const get = async () => { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); };
  const buffer = await c.decodeAudioData(await get().catch(get));
  const d = buffer.getChannelData(0);
  const QUIET = 0.012;
  let a = 0;
  let b = d.length - 1;
  while (a < b && Math.abs(d[a]) < QUIET) a++;
  while (b > a && Math.abs(d[b]) < QUIET) b--;
  let sum = 0;
  let n = 0;
  for (let i = a; i <= b; i++) if (Math.abs(d[i]) >= QUIET) { sum += d[i] * d[i]; n++; }
  const from = Math.max(0, a / buffer.sampleRate - 0.03);
  const to = Math.min(buffer.duration, b / buffer.sampleRate + 0.08);
  return { buffer, from, length: Math.max(0.05, to - from), gain: n ? Math.min(5, 0.24 / Math.sqrt(sum / n)) : 1 };
}
