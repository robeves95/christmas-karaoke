import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { AnnouncerView, Overview, PublicState } from '../shared/types.ts';
import { nameText } from './announcer.ts';
import { createApp } from './app.ts';
import { FileStore } from './store/file.ts';

let dir = '', base = '', token = '';
let clock = 1_800_000_000_000;
let app: Awaited<ReturnType<typeof createApp>>;
let server: ReturnType<typeof app.app.listen>;
/** Everything the pretend ElevenLabs was asked to say. */
let said: string[] = [];
let down = false;
let hold: Promise<void> | null = null;
const HOUSE = '5LypMZyASh3aoCWkAyrE';
const fakeFetch = async (url: string, init?: RequestInit): Promise<Response> => {
  const u = new URL(url);
  if (u.host !== 'api.elevenlabs.io') return new Response('{}', { status: 404 });
  if (new Headers(init?.headers).get('xi-api-key') !== 'good') return new Response(JSON.stringify({ detail: { message: 'nope' } }), { status: 401 });
  if (u.pathname === '/v2/voices') return new Response(JSON.stringify({ voices: [{ voice_id: 'otherVoice12345', name: 'Aaron', category: 'premade' }, { voice_id: HOUSE, name: 'House', category: 'cloned' }] }));
  if (hold) await hold;
  if (down) return new Response(JSON.stringify({ detail: 'busy' }), { status: 500 });
  said.push((JSON.parse(String(init!.body)) as { text: string }).text);
  return new Response(new Uint8Array(32_000)); // two seconds
};
async function call<T = Record<string, unknown>>(method: string, url: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})) as T };
}
const state = async () => (await call<PublicState>('GET', '/api/public/state')).body;
const view = async () => (await call<AnnouncerView>('GET', '/api/admin/announcer')).body;
const until = async (ok: () => Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 20)); } assert.fail('timed out'); };
const add = async (singers: string[], title: string) => {
  const { id } = (await call<{ id: string }>('POST', '/api/admin/entries', { kind: singers.length > 1 ? 'duo' : 'solo', singers, song: { title, artist: 'X' } })).body;
  await call('PUT', `/api/admin/entries/${id}/video`, { video: { id: 'karaokeAAAA', title: 't', channel: 'c', seconds: 200 } });
  return id;
};
const namesDone = () => until(async () => { const v = await view(); return v.names.ready === v.names.total; });

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'karaoke-say-'));
  app = await createApp({ store: new FileStore(dir), password: 'pw', secret: 's', publicUrl: 'https://karaoke.example.test', now: () => clock, fetch: fakeFetch });
  server = app.app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  token = (await call<{ token: string }>('POST', '/api/auth/login', { password: 'pw' })).body.token;
});
after(async () => { await app.close(); server.close(); await rm(dir, { recursive: true, force: true }); });

describe('Announcer', () => {
  it('keeps quiet until it is set up', async () => {
    await add(['Early'], 'Zero');
    await call('POST', '/api/control/callup');
    assert.equal((await state()).announce, null);
    assert.equal((await call('POST', '/api/control/announce')).status, 409);
    await call('POST', '/api/control/skip');
    assert.equal(said.length, 0);
  });
  it('checks the key, finds the house voice and never shows the key again', async () => {
    assert.equal((await call('PUT', '/api/admin/announcer', { apiKey: 'bad' })).status, 400);
    assert.equal((await view()).hasKey, false);
    const v = (await call<AnnouncerView>('PUT', '/api/admin/announcer', { apiKey: 'good' })).body;
    assert.equal(v.voiceId, HOUSE);
    assert.ok(v.hasKey && !JSON.stringify([v, (await call('GET', '/api/admin/overview')).body]).includes('good'));
    assert.equal((await fetch(`${base}/api/admin/announcer`)).status, 401);
  });
  it('records lines, and knows when an edit needs a new recording', async () => {
    let v = await view();
    // One of each is enough to follow what plays.
    for (const l of v.lines) if (!l.id.endsWith('-1')) await call('DELETE', `/api/admin/announcer/lines/${l.id}`);
    for (const kind of ['callup', 'again', 'applause']) v = (await call<AnnouncerView>('POST', `/api/admin/announcer/lines/${kind}-1/record`)).body;
    assert.deepEqual(v.lines.map((l) => l.status), ['ready', 'ready', 'ready']);
    const old = v.lines[2].url!;
    const audio = await fetch(base + old);
    assert.equal(audio.headers.get('content-type'), 'audio/mpeg');
    assert.equal((await audio.arrayBuffer()).byteLength, 32_000);
    v = (await call<AnnouncerView>('PUT', '/api/admin/announcer/lines/applause-1', { text: '[shouting] Clap!' })).body;
    assert.equal(v.lines[2].status, 'stale');
    await call('POST', '/api/admin/announcer/lines/applause-1/record');
    assert.equal(said.at(-1), '[shouting] Clap!');
    assert.equal((await fetch(base + old)).status, 404); // the old take is gone
  });
  it('records names before they are needed, and calls singers up twice', async () => {
    said = [];
    await add(['Sue', 'Dave [laughs]'], 'One');
    await namesDone();
    assert.equal(said.length, 1);
    assert.match(said[0], /Sue\.\.\. and Dave laughs!$/); // a guest cannot direct him
    await call('POST', '/api/control/callup');
    const [lines, s] = [(await view()).lines, await state()];
    const urls = s.announce!.parts.map((p) => p.url);
    const url = (k: string) => lines.find((l) => l.kind === k)!.url;
    assert.equal(urls.length, 5);
    assert.deepEqual([urls[0], urls[2], urls[3]], [url('callup'), url('again'), url('callup')]);
    assert.equal(urls[1], urls[4]);
    assert.equal((await fetch(base + urls[1])).status, 200);
    assert.equal(said.length, 1); // nothing new to record
  });
  it('stops for the song, then asks for applause twice and is not cut off', async () => {
    await call('POST', '/api/control/start');
    assert.equal((await state()).announce, null);
    await call('PUT', '/api/admin/config', { applauseSec: 5 });
    await add(['Tim'], 'Two');
    await namesDone();
    await call('POST', '/api/control/finish');
    const a = (await state()).announce!;
    assert.equal(a.parts.length, 2);
    assert.equal(a.parts[0].url, a.parts[1].url);
    clock += 6000; // applause time is up, but he has only just finished
    await app.tick();
    assert.equal((await state()).phase, 'applause');
    clock += 6000;
    await app.tick();
    const s = await state();
    assert.equal(s.phase, 'upnext');
    assert.equal(s.announce!.parts.length, 5);
  });
  it('can say it again, or just once', async () => {
    const was = (await state()).announce!.id;
    await call('PUT', '/api/admin/announcer', { callUpTwice: false });
    assert.equal((await call('POST', '/api/control/announce')).status, 200);
    const a = (await state()).announce!;
    assert.notEqual(a.id, was);
    assert.equal(a.parts.length, 2);
    await call('PUT', '/api/admin/announcer', { callUpTwice: true });
  });
  it('announces late if the name was not ready, and recovers when ElevenLabs is down', async () => {
    let go = () => {};
    hold = new Promise((r) => { go = r; });
    const id = await add(['Walk Up'], 'Three');
    await call('POST', '/api/control/callup', { id });
    assert.equal((await state()).announce, null);
    down = true; go(); hold = null;
    await until(async () => (await call<Overview>('GET', '/api/admin/overview')).body.announcer.error !== null);
    assert.equal((await state()).announce, null);
    down = false;
    clock += 21_000;
    await app.tick();
    await until(async () => (await state()).announce !== null);
    assert.equal((await call<Overview>('GET', '/api/admin/overview')).body.announcer.error, null);
  });
  it('says nothing after undo, or when switched off', async () => {
    await call('POST', '/api/control/start');
    await call('POST', '/api/control/undo');
    assert.equal((await state()).phase, 'upnext');
    assert.equal((await state()).announce, null);
    await call('PUT', '/api/admin/announcer', { enabled: false });
    await call('POST', '/api/control/start');
    await call('POST', '/api/control/finish');
    assert.equal((await state()).announce, null);
    await call('PUT', '/api/admin/announcer', { enabled: true });
  });
  it('keeps the recordings, but not the names, for a new night', async () => {
    const names = Object.values(app.db.announcer.names).map((n) => n.id);
    assert.ok(names.length >= 3);
    await call('POST', '/api/admin/reset', { confirm: 'RESET' });
    for (const n of names) assert.equal((await fetch(`${base}/api/public/audio/${n}`)).status, 404);
    const again = await new FileStore(dir).load();
    assert.deepEqual(again.announcer.names, {});
    assert.ok(again.announcer.lines.every((l) => l.audio));
    assert.equal(again.secrets.elevenKey, 'good');
  });
  it('reads names out like a double act', () => { assert.match(nameText(['Ann', 'Bob']), /Ann\.\.\. and Bob!$/); });
});
