import type { Config, Entry, Meta } from '../../shared/types.ts';
import type { DB, Secrets } from '../engine.ts';

/** Persistence. The server keeps the whole night in memory and writes through. */
export interface Store {
  load(): Promise<DB>;
  saveConfig(c: Config): Promise<void>;
  saveMeta(m: Meta): Promise<void>;
  saveSecrets(s: Secrets): Promise<void>;
  saveBlocked(ids: string[]): Promise<void>;
  saveEntries(entries: Entry[]): Promise<void>;
  deleteAllEntries(): Promise<void>;
  /** Remembered YouTube searches (each one costs a slice of the daily allowance). */
  getSearch(key: string): Promise<SavedSearch | null>;
  saveSearch(key: string, s: SavedSearch): Promise<void>;
  /** Searches made on one Pacific-time day (YouTube's allowance resets at midnight there). */
  getUsage(): Promise<Usage>;
  saveUsage(u: Usage): Promise<void>;
}
export interface SavedSearch { at: number; results: import('../../shared/types.ts').Video[] }
export interface Usage { day: string; searches: number }
