// Production store: Firestore, in collections of its own (prefix ck_).
import { createHash } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import type { Announcer, Config, Entry, Meta } from '../../shared/types.ts';
import { emptyDB, type DB, type Secrets } from '../engine.ts';
import type { SavedChannel, Track } from '../library.ts';
import type { SavedSearch, Store, Usage } from './types.ts';

export class FirestoreStore implements Store {
  private fs: Firestore;
  private prefix: string;
  constructor(prefix: string, databaseId?: string) {
    this.prefix = prefix;
    this.fs = new Firestore({ databaseId: databaseId || undefined, ignoreUndefinedProperties: true });
  }
  private settings() { return this.fs.collection(`${this.prefix}settings`); }
  private entries() { return this.fs.collection(`${this.prefix}entries`); }
  /** One document per recording: they are a few hundred KB at most, so no storage bucket is needed. */
  private clips() { return this.fs.collection(`${this.prefix}audio`); }
  private searches() { return this.fs.collection(`${this.prefix}searches`); }
  /** A channel can have 20,000 videos: too many for one document, so each holds a few thousand (as JSON). */
  private library() { return this.fs.collection(`${this.prefix}library`); }
  private searchDoc(key: string) { return this.searches().doc(createHash('sha256').update(key).digest('hex').slice(0, 32)); }

  async load(): Promise<DB> {
    const db = emptyDB();
    const [cfg, meta, secrets, blocked, announcer, entries] = await Promise.all([
      this.settings().doc('config').get(),
      this.settings().doc('meta').get(),
      this.settings().doc('secrets').get(),
      this.settings().doc('blocked').get(),
      this.settings().doc('announcer').get(),
      this.entries().get(),
    ]);
    if (cfg.exists) db.config = { ...db.config, ...(cfg.data() as Config) };
    if (meta.exists) db.meta = { ...db.meta, ...(meta.data() as Meta) };
    if (secrets.exists) db.secrets = { ...db.secrets, ...(secrets.data() as Secrets) };
    if (blocked.exists) db.blocked = (blocked.data() as { ids: string[] }).ids ?? [];
    if (announcer.exists) db.announcer = { ...db.announcer, ...(announcer.data() as Announcer) };
    db.entries = entries.docs.map((d) => d.data() as Entry);
    return db;
  }
  async saveConfig(c: Config) { await this.settings().doc('config').set(c); }
  async saveMeta(m: Meta) { await this.settings().doc('meta').set(m); }
  async saveSecrets(s: Secrets) { await this.settings().doc('secrets').set(s); }
  async saveAnnouncer(a: Announcer) { await this.settings().doc('announcer').set(a); }
  async saveAudio(id: string, mp3: Buffer) { await this.clips().doc(id).set({ mp3 }); }
  async getAudio(id: string) {
    const d = await this.clips().doc(id).get();
    return d.exists ? Buffer.from((d.data() as { mp3: Uint8Array }).mp3) : null;
  }
  async deleteAudio(id: string) { await this.clips().doc(id).delete(); }
  async saveBlocked(ids: string[]) { await this.settings().doc('blocked').set({ ids }); }
  async saveEntries(entries: Entry[]) {
    if (!entries.length) return;
    const batch = this.fs.batch();
    for (const e of entries) batch.set(this.entries().doc(e.id), e);
    await batch.commit();
  }
  async deleteAllEntries() {
    const w = this.fs.bulkWriter();
    (await this.entries().get()).docs.forEach((d) => { void w.delete(d.ref); });
    await w.close();
  }
  async getSearch(key: string) {
    const d = await this.searchDoc(key).get();
    return d.exists ? (d.data() as SavedSearch) : null;
  }
  async saveSearch(key: string, s: SavedSearch) { await this.searchDoc(key).set({ ...s, key }); }
  async getLibrary() {
    const parts = (await this.library().get()).docs.map((d) => d.data() as { channel: string; at: number; n: number; of: number; json: string }).sort((a, b) => a.n - b.n);
    const out: Record<string, SavedChannel> = {};
    for (const channel of new Set(parts.map((p) => p.channel))) {
      // Only a full set from the same visit counts; anything else gets fetched again.
      const at = Math.max(...parts.filter((p) => p.channel === channel).map((p) => p.at));
      const mine = parts.filter((p) => p.channel === channel && p.at === at);
      if (mine.length === mine[0].of) out[channel] = { at, tracks: mine.flatMap((p) => JSON.parse(p.json) as Track[]) };
    }
    return out;
  }
  async saveLibrary(channel: string, s: SavedChannel) {
    const size = 3000;
    const of = Math.max(1, Math.ceil(s.tracks.length / size));
    for (let n = 0; n < of; n++) await this.library().doc(`${channel}_${n}`).set({ channel, at: s.at, n, of, json: JSON.stringify(s.tracks.slice(n * size, (n + 1) * size)) });
    const old = (await this.library().where('channel', '==', channel).get()).docs.filter((d) => (d.data() as { n: number }).n >= of);
    await Promise.all(old.map((d) => d.ref.delete()));
  }
  async getUsage() {
    const d = await this.settings().doc('usage').get();
    return d.exists ? (d.data() as Usage) : { day: '', searches: 0 };
  }
  async saveUsage(u: Usage) { await this.settings().doc('usage').set(u); }
}
