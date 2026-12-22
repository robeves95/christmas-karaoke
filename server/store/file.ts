// Local development store: one JSON file.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Announcer, Config, Entry, Meta } from '../../shared/types.ts';
import { emptyDB, type DB, type Secrets } from '../engine.ts';
import type { SavedChannel } from '../library.ts';
import type { SavedSearch, Store, Usage } from './types.ts';

type Saved = DB & { searches: Record<string, SavedSearch>; usage: Usage };
const empty = (): Saved => ({ ...emptyDB(), searches: {}, usage: { day: '', searches: 0 } });

export class FileStore implements Store {
  private db: Saved = empty();
  private file: string;
  private pending: Promise<void> = Promise.resolve();
  private audio: string;
  private library: string;

  constructor(dir: string) { this.file = path.join(dir, 'karaoke.json'); this.audio = path.join(dir, 'audio'); this.library = path.join(dir, 'library'); }

  async load(): Promise<DB> {
    const base = empty();
    try {
      const saved = JSON.parse(await readFile(this.file, 'utf8')) as Saved;
      this.db = { ...base, ...saved, config: { ...base.config, ...saved.config }, meta: { ...base.meta, ...saved.meta }, secrets: { ...base.secrets, ...saved.secrets } };
    } catch { this.db = base; }
    // Hand out a deep copy: the server owns its in-memory DB, we keep our own for writing.
    const { searches: _s, usage: _u, ...db } = structuredClone(this.db);
    return db;
  }

  private flush(): Promise<void> {
    const snapshot = JSON.stringify(this.db, null, 2);
    this.pending = this.pending.catch(() => undefined).then(async () => {
      await mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, snapshot);
      await rename(tmp, this.file);
    });
    return this.pending;
  }

  async saveConfig(c: Config) { this.db.config = structuredClone(c); await this.flush(); }
  async saveMeta(m: Meta) { this.db.meta = structuredClone(m); await this.flush(); }
  async saveSecrets(s: Secrets) { this.db.secrets = structuredClone(s); await this.flush(); }
  async saveAnnouncer(a: Announcer) { this.db.announcer = structuredClone(a); await this.flush(); }
  private clip(id: string) { return path.join(this.audio, `${path.basename(id)}.mp3`); }
  async saveAudio(id: string, mp3: Buffer) { await mkdir(this.audio, { recursive: true }); await writeFile(this.clip(id), mp3); }
  async getAudio(id: string) { return readFile(this.clip(id)).catch(() => null); }
  async deleteAudio(id: string) { await rm(this.clip(id), { force: true }); }
  async saveBlocked(ids: string[]) { this.db.blocked = [...ids]; await this.flush(); }
  async saveEntries(entries: Entry[]) {
    for (const e of entries) {
      const i = this.db.entries.findIndex((x) => x.id === e.id);
      if (i >= 0) this.db.entries[i] = structuredClone(e); else this.db.entries.push(structuredClone(e));
    }
    await this.flush();
  }
  async deleteAllEntries() { this.db.entries = []; await this.flush(); }
  async getSearch(key: string) { return structuredClone(this.db.searches[key] ?? null); }
  async saveSearch(key: string, s: SavedSearch) { this.db.searches[key] = structuredClone(s); await this.flush(); }
  async getLibrary() {
    const out: Record<string, SavedChannel> = {};
    for (const f of await readdir(this.library).catch(() => [])) {
      if (f.endsWith('.json')) out[f.slice(0, -5)] = JSON.parse(await readFile(path.join(this.library, f), 'utf8')) as SavedChannel;
    }
    return out;
  }
  async saveLibrary(channel: string, s: SavedChannel) {
    await mkdir(this.library, { recursive: true });
    await writeFile(path.join(this.library, `${path.basename(channel)}.json`), JSON.stringify(s));
  }
  async getUsage() { return { ...this.db.usage }; }
  async saveUsage(u: Usage) { this.db.usage = { ...u }; await this.flush(); }
}
