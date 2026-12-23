// The announcer: calls singers up and asks for applause, in an ElevenLabs voice through the TV's speakers.
// The lines are recorded before the night. Each singer's name is recorded as they get near the front of the
// queue and joined on the end, so nobody waits for it.
import { createHash } from 'node:crypto';
import type { Router } from 'express';
import type { Announcement, Announcer, AnnouncerLine, AnnouncerView, Entry, LineKind } from '../shared/types.ts';
import { current, queued, RuleError, type DB } from './engine.ts';
import { CAMP, LINES, MODELS } from './lines.ts';
import type { Store } from './store/types.ts';
import type { Fetch } from './youtube.ts';

/** Chosen by itself when the API key is saved, if that account has it. Any other voice can be picked instead. */
const HOUSE_VOICE = '5LypMZyASh3aoCWkAyrE';
/** How far down the queue names are recorded in advance. Songs come and go, so doing everybody would waste credit. */
const NAMES_AHEAD = 3;
const MAX_LINE = 400;
const MAX_LINES = 60;
/** A stored clip has to fit in one Firestore document. */
const MAX_AUDIO = 1_000_000;
/** v3 and v4 act out [audio tags]; older models would read them aloud. */
const spoken = (modelId: string, text: string) => (/v3|v4/.test(modelId) ? text : text.replace(/\[[^\]]*\]\s*/g, '').replace(/\s{2,}/g, ' ').trim());
/** What is said for the singers of one song. Guests type their own names, so they cannot add stage directions. */
export function nameText(singers: string[]): string {
  return `[shouting] ${CAMP} ${singers.map((s) => s.replace(/[[\]]/g, ' ').replace(/\s+/g, ' ').trim()).join('... and ')}!`;
}
/** Clips are made at a constant 128 kbit/s, so their size gives their length. */
const secondsOf = (mp3: Buffer) => Math.round((mp3.length / 16_000) * 10) / 10;

export function lineStatus(l: AnnouncerLine, a: Announcer): 'ready' | 'stale' | 'missing' {
  if (!l.audio) return 'missing';
  return l.audio.text === l.text && l.audio.voiceId === a.voiceId && l.audio.modelId === a.modelId ? 'ready' : 'stale';
}

interface ElVoice { voice_id: string; name: string; category?: string }

export class AnnouncerService {
  private o: { db: DB; store: Store; now: () => number; fetch: Fetch; newId: () => string; broadcast: () => void };
  cue: Announcement | null = null;
  error: string | null = null;
  private busy = false;
  private again = false;
  private retryAt = 0;
  /** Singers called up before their name was ready: announced as soon as it is. */
  private waiting: string | null = null;
  private bags: Partial<Record<LineKind, string[]>> = {};
  private cache = new Map<string, Buffer>();

  constructor(o: AnnouncerService['o']) { this.o = o; }
  private get a() { return this.o.db.announcer; }
  private get key() { return this.o.db.secrets.elevenKey; }
  private save() { return this.o.store.saveAnnouncer(this.a); }
  private ready(kind: LineKind) { return this.a.lines.filter((l) => l.kind === kind && lineStatus(l, this.a) === 'ready'); }
  /** Switched on, with something to say. */
  get on() { return this.a.enabled && (this.ready('callup').length > 0 || this.ready('applause').length > 0); }

  // ---- what to say ---------------------------------------------------------------------------------
  /** A random recorded line, without repeats until every one has had a turn. */
  private pick(kind: LineKind): AnnouncerLine | null {
    const ready = this.ready(kind);
    if (!ready.length) return null;
    let bag = (this.bags[kind] ?? []).filter((id) => ready.some((l) => l.id === id));
    if (!bag.length) bag = ready.map((l) => l.id).sort(() => Math.random() - 0.5);
    const id = bag.pop();
    this.bags[kind] = bag;
    return ready.find((l) => l.id === id) ?? null;
  }
  private setCue(clips: ({ id: string; seconds: number; gap: number } | null)[]) {
    const parts = clips.filter((c) => c !== null);
    this.cue = {
      id: this.o.newId(), at: this.o.now(), seconds: parts.reduce((t, p) => t + p.gap + p.seconds, 0),
      parts: parts.map((p) => ({ url: `/api/public/audio/${p.id}`, gap: p.gap })),
    };
  }
  private nameKey(e: Entry) {
    return createHash('sha256').update(`${nameText(e.singers)}|${this.a.voiceId}|${this.a.modelId}`).digest('hex').slice(0, 24);
  }
  private callUp(e: Entry): boolean {
    const name = this.a.names[this.nameKey(e)];
    if (!name) { this.waiting = e.id; return false; }
    this.waiting = null;
    const line = this.pick('callup')?.audio;
    if (!line) return false;
    const once = [{ ...line, gap: 0 }, { ...name, gap: 0.1 }];
    const again = this.a.callUpTwice ? this.pick('again')?.audio : null;
    this.setCue([...once, ...(this.a.callUpTwice ? [again ? { ...again, gap: 0.6 } : null, { ...line, gap: again ? 0.3 : 0.8 }, once[1]] : [])]);
    return true;
  }
  private applause(): boolean {
    const line = this.pick('applause')?.audio;
    if (!line) return false;
    this.setCue([{ ...line, gap: 0 }, this.a.applauseTwice ? { ...line, gap: 0.6 } : null]);
    return true;
  }
  /** The night has moved on: say the right thing for where it is now (or stop talking). */
  moved(from: string) {
    this.cue = null;
    this.waiting = null;
    if (!this.a.enabled) return;
    const e = current(this.o.db);
    const { phase } = this.o.db.meta;
    if (e && phase === 'upnext') this.callUp(e);
    else if (e && phase === 'applause' && from === 'singing') this.applause();
  }
  silence() { this.cue = null; this.waiting = null; }
  replay() {
    const e = current(this.o.db);
    const { phase } = this.o.db.meta;
    if (!this.a.enabled) throw new RuleError('The announcer is switched off.');
    if (!e || (phase !== 'upnext' && phase !== 'applause')) throw new RuleError('There is nothing to announce right now.');
    if (!(phase === 'upnext' ? this.callUp(e) : this.applause())) {
      throw new RuleError(this.waiting && this.key && !this.error ? 'Still recording their name. It plays as soon as it is ready.' : 'There is no recording for this yet. See the Announcer tab.');
    }
  }

  // ---- names -----------------------------------------------------------------------------------------
  private wanted(): Entry[] {
    const c = this.o.db.meta.phase === 'upnext' ? current(this.o.db) : null;
    return [...(c ? [c] : []), ...queued(this.o.db).slice(0, NAMES_AHEAD)];
  }
  /** Records the names of whoever is on soon. Called whenever anything changes; does nothing if they are all there. */
  async fillNames(): Promise<void> {
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try {
      do {
        this.again = false;
        for (;;) {
          const { voiceId, modelId, enabled } = this.a;
          if (!enabled || !this.key || !voiceId || !this.ready('callup').length || this.o.now() < this.retryAt) return;
          const e = this.wanted().find((x) => !this.a.names[this.nameKey(x)]);
          if (!e) break;
          const id = this.nameKey(e);
          const clip = await this.record(nameText(e.singers), voiceId, modelId);
          this.a.names[id] = clip;
          await this.save();
          this.error = null;
          const c = current(this.o.db);
          if (c && c.id === this.waiting && this.o.db.meta.phase === 'upnext' && this.a.enabled && this.callUp(c)) this.o.broadcast();
        }
      } while (this.again);
    } catch (e) {
      this.error = (e as Error).message;
      this.retryAt = this.o.now() + 20_000;
      console.error('announcer names', this.error);
    } finally { this.busy = false; }
  }
  /** Tries again after a failure. */
  tick() { if (this.retryAt && this.o.now() >= this.retryAt) { this.retryAt = 0; void this.fillNames(); } }
  /** The names belong to one night; the recorded lines are kept. */
  async forgetNames() {
    this.silence();
    const ids = Object.values(this.a.names).map((n) => n.id);
    this.a.names = {};
    await this.save();
    await this.remove(ids);
  }

  // ---- clips -------------------------------------------------------------------------------------------
  private async record(text: string, voiceId: string, modelId: string): Promise<{ id: string; seconds: number }> {
    const res = await this.el(`/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text: spoken(modelId, text), model_id: modelId }),
    });
    const mp3 = Buffer.from(await res.arrayBuffer());
    if (!mp3.length || mp3.length > MAX_AUDIO) throw new RuleError('That recording came out too long. Shorten the line and try again.', 502);
    const id = this.o.newId();
    await this.o.store.saveAudio(id, mp3);
    return { id, seconds: secondsOf(mp3) };
  }
  private async remove(ids: string[]) {
    for (const id of ids) this.cache.delete(id);
    await Promise.all(ids.map((id) => this.o.store.deleteAudio(id).catch((e) => console.error('delete audio', e))));
  }
  async audio(id: string): Promise<Buffer | null> {
    if (!/^[a-f0-9]{16}$/.test(id)) return null;
    const hit = this.cache.get(id) ?? await this.o.store.getAudio(id);
    if (!hit) return null;
    this.cache.delete(id);
    this.cache.set(id, hit);
    if (this.cache.size > 40) this.cache.delete(this.cache.keys().next().value!);
    return hit;
  }

  // ---- ElevenLabs ----------------------------------------------------------------------------------------
  private async el(path: string, init: RequestInit = {}, key = this.key): Promise<Response> {
    if (!key) throw new RuleError('Add the ElevenLabs API key first.', 400);
    let res: Response;
    try {
      res = await this.o.fetch(`https://api.elevenlabs.io${path}`, { ...init, headers: { ...init.headers, 'xi-api-key': key }, signal: AbortSignal.timeout(60_000) });
    } catch { throw new RuleError('Could not reach ElevenLabs. Try again in a moment.', 502); }
    if (res.ok) return res;
    const j = await res.json().catch(() => ({})) as { detail?: { message?: string } | string };
    const detail = typeof j.detail === 'string' ? j.detail : j.detail?.message ?? '';
    if (res.status === 401) throw new RuleError(`ElevenLabs rejected the API key.${detail ? ` (${detail})` : ''}`, 400);
    throw new RuleError(`ElevenLabs error ${res.status}${detail ? `: ${detail}` : ''}`, 502);
  }
  private async voices(key = this.key) {
    const out: ElVoice[] = [];
    let next = '';
    for (let page = 0; page < 5; page++) {
      const j = await (await this.el(`/v2/voices?page_size=100${next ? `&next_page_token=${encodeURIComponent(next)}` : ''}`, {}, key)).json() as { voices?: ElVoice[]; has_more?: boolean; next_page_token?: string };
      out.push(...(j.voices ?? []));
      if (!j.has_more || !j.next_page_token) break;
      next = j.next_page_token;
    }
    // Your own voices first: that is almost always what is wanted.
    const own = (v: ElVoice) => (v.category === 'premade' ? 1 : 0);
    return out.sort((a, b) => own(a) - own(b) || a.name.localeCompare(b.name)).map((v) => ({ voiceId: v.voice_id, name: v.name, category: v.category ?? '' }));
  }

  // ---- admin ------------------------------------------------------------------------------------------------
  view(): AnnouncerView {
    const { lines, names, ...rest } = this.a;
    const soon = this.wanted();
    return {
      ...rest, hasKey: !!this.key, models: MODELS, error: this.error,
      lines: lines.map((l) => ({ id: l.id, kind: l.kind, text: l.text, status: lineStatus(l, this.a), url: l.audio ? `/api/public/audio/${l.audio.id}` : null })),
      names: { ready: soon.filter((e) => names[this.nameKey(e)]).length, total: soon.length },
    };
  }
  routes(api: Router, mutate: <T>(fn: () => Promise<T> | T) => Promise<T>) {
    const find = (id: unknown) => {
      const l = this.a.lines.find((x) => x.id === id);
      if (!l) throw new RuleError('That line is not there any more.', 404);
      return l;
    };
    const clean = (v: unknown) => {
      const t = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_LINE);
      if (!t) throw new RuleError('Write something for the announcer to say.', 400);
      return t;
    };
    api.get('/admin/announcer', (_req, res) => { res.set('Cache-Control', 'no-store').json(this.view()); });
    api.get('/admin/announcer/voices', async (_req, res) => { res.json(await this.voices()); });
    api.put('/admin/announcer', async (req, res) => {
      const b = req.body ?? {};
      const key = typeof b.apiKey === 'string' ? b.apiKey.trim() : '';
      // Checks the key before keeping it.
      const voices = key ? await this.voices(key) : null;
      await mutate(async () => {
        if (voices) {
          this.o.db.secrets.elevenKey = key;
          await this.o.store.saveSecrets(this.o.db.secrets);
          const house = voices.find((v) => v.voiceId === HOUSE_VOICE);
          if (!this.a.voiceId && house) { this.a.voiceId = house.voiceId; this.a.voiceName = house.name; }
        }
        for (const k of ['enabled', 'callUpTwice', 'applauseTwice'] as const) if (typeof b[k] === 'boolean') this.a[k] = b[k];
        if (typeof b.voiceId === 'string' && /^\w{10,40}$/.test(b.voiceId)) { this.a.voiceId = b.voiceId; this.a.voiceName = String(b.voiceName ?? '').slice(0, 80) || null; }
        if (MODELS.some((m) => m.id === b.modelId)) this.a.modelId = b.modelId;
        if (!this.a.enabled) this.silence();
        this.error = null;
        this.retryAt = 0;
        await this.save();
      });
      res.json(this.view());
    });
    api.post('/admin/announcer/lines', async (req, res) => {
      const { kind } = req.body ?? {};
      if (!Object.hasOwn(LINES, kind)) throw new RuleError('What sort of line is it?', 400);
      if (this.a.lines.length >= MAX_LINES) throw new RuleError('That is plenty of lines. Remove one first.');
      const text = clean(req.body?.text);
      await mutate(async () => { this.a.lines.push({ id: this.o.newId(), kind, text, audio: null }); await this.save(); });
      res.status(201).json(this.view());
    });
    api.put('/admin/announcer/lines/:id', async (req, res) => {
      const text = clean(req.body?.text);
      await mutate(async () => { find(req.params.id).text = text; await this.save(); });
      res.json(this.view());
    });
    api.delete('/admin/announcer/lines/:id', async (req, res) => {
      const old = await mutate(async () => {
        const l = find(req.params.id);
        this.a.lines = this.a.lines.filter((x) => x !== l);
        await this.save();
        return l;
      });
      if (old.audio) await this.remove([old.audio.id]);
      res.json(this.view());
    });
    api.post('/admin/announcer/lines/:id/record', async (req, res) => {
      const { voiceId, modelId } = this.a;
      if (!voiceId) throw new RuleError('Choose a voice first.', 400);
      const { text } = find(req.params.id);
      const clip = await this.record(text, voiceId, modelId);
      const old = await mutate(async () => {
        const l = this.a.lines.find((x) => x.id === req.params.id);
        if (!l) return clip.id; // removed while it was being recorded
        const was = l.audio?.id;
        l.audio = { ...clip, text, voiceId, modelId };
        await this.save();
        return was;
      });
      if (old) await this.remove([old]);
      res.json(this.view());
    });
  }
}
