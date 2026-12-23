import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Overview, PublicState } from '../shared/types.ts';
import { createApp } from './app.ts';
import { FileStore } from './store/file.ts';

let dir = '', base = '', token = '';
let clock = 1_800_000_000_000;
let app: Awaited<ReturnType<typeof createApp>>;
let server: ReturnType<typeof app.app.listen>;
let searches = 0;
let quota = false;
let lists = 0;
let lastSearch = '';
const LIBRARY: Record<string, string> = { libraryAAAA: 'The Killers - Human (Karaoke Version)', libraryBBBB: 'The Killers - Somebody Told Me (Karaoke Version)', libraryNOPE: 'The Killers - Bones (Karaoke Version)' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

/** Pretend YouTube and Deezer. Every search finds two karaoke versions and one that is not. */
const fakeFetch = async (url: string): Promise<Response> => {
  const u = new URL(url);
  if (u.host === 'api.deezer.com') return json({ data: [
    { title: 'Mr. Brightside', title_short: 'Mr. Brightside', artist: { name: 'The Killers' }, album: { title: 'Hot Fuss', cover_medium: 'https://e-cdns-images.dzcdn.net/a.jpg' } },
    { title: 'Mr. Brightside (Karaoke Version)', artist: { name: 'Sing Along Co' }, album: { title: 'x' } },
    { title: 'Mr. Brightside (Remastered)', artist: { name: 'The Killers' }, album: { title: 'x' } }] });
  if (u.pathname.endsWith('/search')) {
    if (quota) return json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, 403);
    searches++;
    lastSearch = u.searchParams.get('q')!;
    return json({ items: ['karaokeAAAA', 'officialAAA', 'karaokeBBBB', 'notembedded'].map((videoId) => ({ id: { videoId } })) });
  }
  if (u.pathname.endsWith('/playlistItems')) {
    // Two pages from one channel; the others are not answering.
    if (u.searchParams.get('playlistId') !== 'UUrk8mp-ugqtAbjif6JARjlw') return json({}, 500);
    lists++;
    const item = (videoId: string, title: string) => ({ snippet: { title, resourceId: { videoId } } });
    return u.searchParams.get('pageToken') ? json({ items: [item('libraryBBBB', 'The Killers - Somebody Told Me (Karaoke Version)')] })
      : json({ nextPageToken: 'p2', items: [item('libraryAAAA', 'The Killers - Human (Karaoke Version)'), item('libraryNOPE', 'The Killers - Bones (Karaoke Version)'), item('libraryCLIP', 'Human Karaoke #shorts')] });
  }
  if (u.pathname.endsWith('/videos')) return json({ items: u.searchParams.get('id')!.split(',').map((id) => ({
    id, status: { embeddable: id !== 'notembedded' && id !== 'libraryNOPE', privacyStatus: 'public' }, contentDetails: { duration: 'PT3M30S' },
    snippet: LIBRARY[id] ? { title: LIBRARY[id], channelTitle: 'Zoom Karaoke Official' }
      : { title: id.startsWith('karaoke') ? `${lastSearch.replace(/ the killers karaoke$/, '')} - The Killers karaoke version` : 'Official video', channelTitle: 'Chan Karaoke' },
  })) });
  return json({}, 404);
};

async function call<T = Record<string, unknown>>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: T }> {
  const res = await fetch(base + url, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) as T };
}
const overview = async () => (await call<Overview>('GET', '/api/admin/overview')).body;
const state = async () => (await call<PublicState>('GET', '/api/public/state')).body;
const until = async (ok: () => Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 20)); } assert.fail('timed out'); };
const phone = (n: number) => `device-number-000${n}`;
const signup = (n: number, title: string, singers = ['Sue'], kind = 'solo') =>
  call<{ id: string; error?: string }>('POST', '/api/public/signup', { device: phone(n), kind, singers, song: { title, artist: 'The Killers', art: 'https://evil.example/x.png' } });
const beat = (extra: object, id = 'tv-1') => call<{ main: boolean }>('POST', '/api/public/tv', { id, player: 'playing', ...extra });

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'karaoke-'));
  app = await createApp({ store: new FileStore(dir), password: 'pw', secret: 's', youtubeKey: 'k', publicUrl: 'https://karaoke.example.test', now: () => clock, fetch: fakeFetch });
  server = app.app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  token = (await call<{ token: string }>('POST', '/api/auth/login', { password: 'pw' })).body.token;
});
after(async () => { await app.close(); server.close(); await rm(dir, { recursive: true, force: true }); });

describe('API', () => {
  let one = '';
  it('keeps the admin behind the password', async () => {
    for (const [m, u] of [['GET', '/api/admin/overview'], ['POST', '/api/control/start'], ['GET', '/api/admin/youtube/search?q=x']]) {
      assert.equal((await fetch(base + u, { method: m })).status, 401, u);
    }
    assert.equal((await call('POST', '/api/auth/login', { password: 'nope' })).status, 401);
  });
  it('searches songs without karaoke covers or repeats', async () => {
    const r = await call<{ songs: { title: string }[] }>('GET', '/api/public/songs?q=brightside');
    assert.deepEqual(r.body.songs.map((s) => s.title), ['Mr. Brightside']);
  });
  it('signs up a solo and a duo and finds videos for them', async () => {
    one = (await signup(1, 'Mr Brightside')).body.id;
    assert.equal((await signup(2, 'One', ['Ann', 'Bob'], 'duo')).status, 201);
    assert.equal((await signup(3, 'Two', ['Ann'], 'duo')).status, 400);
    await until(async () => (await overview()).entries.every((e) => e.video));
    const o = await overview();
    assert.equal(o.entries[0].video!.id, 'karaokeAAAA');
    assert.equal(o.entries[0].song.art, null); // only cover art from the song services
    const s = await state();
    assert.equal(s.joinUrl, 'https://karaoke.example.test');
    assert.deepEqual(s.queue.map((q) => q.singers), [['Sue'], ['Ann', 'Bob']]);
    assert.ok(!JSON.stringify([s, o]).includes(phone(1)));
  });
  it('remembers searches', async () => {
    const was = searches;
    await call('GET', '/api/admin/youtube/search?q=hello%20karaoke');
    const r = await call<{ videos: { id: string }[] }>('GET', '/api/admin/youtube/search?q=Hello%20Karaoke!');
    assert.equal(searches, was + 1);
    assert.ok(!r.body.videos.some((v) => v.id === 'notembedded'));
  });
  it('only lets a phone cancel its own song', async () => {
    const id = (await signup(4, 'Three', ['Tim'])).body.id;
    assert.equal((await call('DELETE', `/api/public/signup/${id}`, undefined, { 'X-Device': phone(5) })).status, 403);
    assert.equal((await call('DELETE', `/api/public/signup/${id}`, undefined, { 'X-Device': phone(4) })).status, 200);
    assert.equal((await state()).queue.length, 2);
  });
  it('plays a song through, following the TV', async () => {
    assert.equal((await call('POST', '/api/control/callup', { expect: 'lobby' })).status, 200);
    assert.equal((await call('POST', '/api/control/callup', { expect: 'lobby' })).status, 409); // double tap
    assert.equal((await call('POST', '/api/control/start')).status, 200);
    let s = await state();
    assert.equal(s.phase, 'singing');
    assert.equal(s.now!.videoId, 'karaokeAAAA');
    const at = { entryId: one, seek: s.player.seek.n, videoId: 'karaokeAAAA' };
    assert.equal((await beat({ ...at, time: 42, duration: 210 })).body.main, true);
    assert.equal((await beat({ ...at, time: 1, player: 'ended' }, 'tv-2')).body.main, false); // a second screen has no say
    assert.equal((await state()).player.resumeAt, 42);
    // An accidental finish can be undone, and carries on where it was.
    await call('POST', '/api/control/finish');
    assert.equal((await state()).phase, 'applause');
    await call('POST', '/api/control/undo');
    s = await state();
    assert.equal(s.phase, 'singing');
    assert.equal(s.player.seek.to, 42);
    await beat({ ...at, player: 'ended' }); // from before the jump: ignored
    assert.equal((await state()).phase, 'singing');
  });
  it('swaps a video that will not play for the next best', async () => {
    const s = await state();
    await beat({ entryId: one, seek: s.player.seek.n, videoId: 'karaokeAAAA', player: 'error', error: 150 });
    const t = await state();
    assert.equal(t.phase, 'singing');
    assert.equal(t.now!.videoId, 'karaokeBBBB');
    // And if that fails too, the host is asked to pick.
    await beat({ entryId: one, seek: t.player.seek.n, videoId: 'karaokeBBBB', player: 'error', error: 101 });
    assert.equal((await state()).phase, 'upnext');
    assert.equal((await call('POST', '/api/control/start')).status, 409);
    assert.equal((await call('PUT', `/api/admin/entries/${one}/video`, { link: 'https://youtu.be/karaokeCCCC' })).status, 200);
    assert.equal((await call('POST', '/api/control/start')).status, 200);
  });
  it('counts cheers, then calls the next singers after the applause', async () => {
    assert.equal((await call('POST', '/api/public/cheer', { device: phone(2), emoji: '👏' })).body.ok, true);
    assert.equal((await call('POST', '/api/public/cheer', { device: phone(2), emoji: 'rude' })).status, 400);
    const s = await state();
    await beat({ entryId: one, seek: s.player.seek.n, videoId: 'karaokeCCCC', player: 'ended', time: 200 });
    assert.equal((await state()).phase, 'applause');
    assert.equal((await state()).now!.cheers, 1);
    clock += 13_000;
    await app.tick();
    const t = await state();
    assert.equal(t.phase, 'upnext');
    assert.deepEqual(t.now!.singers, ['Ann', 'Bob']);
    assert.equal(t.sung.length, 1);
  });
  it('finds songs in the library without searching, and says when it is unsure', async () => {
    const add = async (title: string, artist = 'The Killers') => {
      const id = (await call<{ id: string }>('POST', '/api/admin/entries', { kind: 'solo', singers: ['Liv'], song: { title, artist } })).body.id;
      await until(async () => !(await overview()).entries.find((e) => e.id === id)!.matching);
      return (await overview()).entries.find((e) => e.id === id)!;
    };
    assert.equal((await overview()).youtube.library.songs, 3);
    assert.equal((await overview()).youtube.error, null);
    const was = searches;
    const a = await add('Human');
    assert.deepEqual([a.video!.id, a.videoBy, a.doubts], ['libraryAAAA', 'auto', []]);
    assert.equal(searches, was);
    // The library's copy will not play here, so it searches.
    assert.notEqual((await add('Bones')).video?.id, 'libraryNOPE');
    assert.equal(searches, was + 1);
    // Nothing better anywhere, so it takes the other artist's version and says so.
    quota = true;
    const c = await add('Somebody Told Me', 'Somebody Else Entirely');
    assert.equal(c.video!.id, 'libraryBBBB');
    assert.match(c.doubts[0], /Might not be/);
    const list = await call<{ videos: { id: string; doubts: string[] }[] }>('GET', `/api/admin/entries/${c.id}/videos`);
    assert.equal(list.body.videos[0].id, 'libraryBBBB');
    const typed = await call<{ videos: { id: string }[]; error: string }>('GET', `/api/admin/youtube/search?q=somebody%20told&entry=${c.id}`);
    assert.equal(typed.body.videos[0].id, 'libraryBBBB');
    assert.match(typed.body.error, /used up/);
    quota = false;
    assert.equal((await call('PUT', `/api/admin/entries/${c.id}/video`, {})).status, 200);
    assert.deepEqual((await overview()).entries.find((e) => e.id === c.id)!.doubts, []);
    for (const e of (await overview()).entries.filter((x) => x.singers[0] === 'Liv')) await call('DELETE', `/api/admin/entries/${e.id}`);
    const read = lists;
    const again = await createApp({ store: new FileStore(dir), password: 'pw', secret: 's', youtubeKey: 'k', now: () => clock, fetch: fakeFetch });
    await again.library.ready;
    assert.deepEqual([again.library.size, lists], [3, read], 'the library is kept, not fetched again');
    await again.close();
  });
  it('still takes songs when the searches run out', async () => {
    quota = true;
    const id = (await signup(6, 'Brand New Song', ['Zed'])).body.id;
    await until(async () => !(await overview()).entries.find((e) => e.id === id)!.matching);
    const o = await overview();
    assert.equal(o.entries.find((e) => e.id === id)!.video, null);
    assert.match(o.youtube.error!, /used up/);
    assert.equal((await call('PUT', `/api/admin/entries/${id}/video`, { link: 'youtu.be/karaokeDDDD' })).status, 200);
    quota = false;
  });
  it('survives a restart', async () => {
    const again = await new FileStore(dir).load();
    assert.equal(again.meta.phase, 'upnext');
    assert.equal(again.entries.filter((e) => e.status === 'queued').length, 1);
    assert.deepEqual(again.blocked.sort(), ['karaokeAAAA', 'karaokeBBBB']);
  });
  it('starts a new night', async () => {
    assert.equal((await call('POST', '/api/admin/reset', { confirm: 'no' })).status, 400);
    assert.equal((await call('POST', '/api/admin/reset', { confirm: 'RESET' })).status, 200);
    const s = await state();
    assert.equal(s.phase, 'lobby');
    assert.equal(s.queue.length + s.sung.length, 0);
  });
});
