// Local development store: one JSON file.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Config, Entry, Meta } from '../../shared/types.ts';
import { emptyDB, type DB, type Secrets } from '../engine.ts';
import type { SavedSearch, Store, Usage } from './types.ts';

type Saved = DB & { searches: Record<string, SavedSearch>; usage: Usage };
const empty = (): Saved => ({ ...emptyDB(), searches: {}, usage: { day: '', searches: 0 } });

export class FileStore implements Store {
  private db: Saved = empty();
  private file: string;
  private pending: Promise<void> = Promise.resolve();

  constructor(dir: string) { this.file = path.join(dir, 'karaoke.json'); }

  async load(): Promise<DB> {
    const base = empty();
    try {
      const saved = JSON.parse(await readFile(this.file, 'utf8')) as Saved;
      this.db = { ...base, ...saved, config: { ...base.config, ...saved.config }, meta: { ...base.meta, ...saved.meta } };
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
  async getUsage() { return { ...this.db.usage }; }
  async saveUsage(u: Usage) { this.db.usage = { ...u }; await this.flush(); }
}
