import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { FileStore } from './store/file.ts';
import type { Store } from './store/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const prefix = process.env.FIRESTORE_PREFIX;
let store: Store;
if (prefix) {
  const { FirestoreStore } = await import('./store/gcp.ts');
  store = new FirestoreStore(prefix, process.env.FIRESTORE_DATABASE);
  console.log(`Using Firestore (${prefix}*)`);
} else {
  const dataDir = process.env.DATA_DIR ?? path.join(root, '.data');
  store = new FileStore(dataDir);
  console.log(`Using local storage in ${dataDir}`);
}

const password = process.env.ADMIN_PASSWORD ?? (process.env.NODE_ENV === 'production' ? '' : 'karaoke');
if (!password) console.warn('ADMIN_PASSWORD is not set: admin login is disabled.');
const secret = process.env.SESSION_SECRET ?? (password ? `ck:${password}` : randomBytes(32).toString('hex'));

const { app, close } = await createApp({
  store, password, secret, webDir: path.join(root, 'dist'),
  publicUrl: process.env.PUBLIC_URL ?? '', youtubeKey: process.env.YOUTUBE_API_KEY?.trim() || null,
});
const port = Number(process.env.PORT ?? 8080);
const server = app.listen(port, () => console.log(`Christmas Karaoke listening on :${port}`));
process.on('SIGTERM', () => { void close().finally(() => { server.close(); setTimeout(() => process.exit(0), 500).unref(); }); });
