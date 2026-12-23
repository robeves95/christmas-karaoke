import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addEntry, callUp, cleanName, emptyDB, finishSong, moveEntry, publicState, queued, startSong, toLobby, type DB } from './engine.ts';
import type { Video } from '../shared/types.ts';
import { searchSongbook } from '../shared/songbook.ts';

const video: Video = { id: 'aaaaaaaaaaa', title: 't', channel: 'c', seconds: 200, thumb: '' };
let n = 0;
const add = (db: DB, singers: string[], title = `Song ${++n}`, device: string | null = null) => {
  const e = addEntry(db, { id: `e${++n}`, kind: singers.length > 1 ? 'duo' : 'solo', singers, song: { title, artist: 'A' }, device, now: n });
  e.video = video;
  return e;
};
const order = (db: DB) => queued(db).map((e) => e.singers.join('+'));
const singAll = (db: DB) => { callUp(db, 1); startSong(db, 2); finishSong(db, 3); };

describe('queue', () => {
  it('puts a first go ahead of second goes, but never ahead of whoever is next', () => {
    const db = emptyDB();
    add(db, ['Sue']); add(db, ['Sue']); add(db, ['Bob']);
    assert.deepEqual(order(db), ['Sue', 'Bob', 'Sue']);
    add(db, ['Ann']);
    assert.deepEqual(order(db), ['Sue', 'Bob', 'Ann', 'Sue']);
    singAll(db); // Sue has sung: her second song is still behind the first-timers
    add(db, ['Tim']);
    assert.deepEqual(order(db), ['Bob', 'Ann', 'Tim', 'Sue']);
  });
  it('does not bump the person who is next', () => {
    const db = emptyDB();
    add(db, ['Sue']); singAll(db); toLobby(db, 4);
    add(db, ['Sue']); add(db, ['Bob']);
    assert.deepEqual(order(db), ['Sue', 'Bob']);
  });
  it('keeps plain order with fair turns off', () => {
    const db = emptyDB(); db.config.fairOrder = false;
    add(db, ['Sue']); add(db, ['Sue']); add(db, ['Bob']);
    assert.deepEqual(order(db), ['Sue', 'Sue', 'Bob']);
  });
  it('counts a duo as its less greedy half, whatever the capitals', () => {
    const db = emptyDB();
    add(db, ['Sue']); add(db, ['SUE ']); add(db, ['sue', 'Dave']);
    assert.deepEqual(order(db), ['Sue', 'sue+Dave', 'SUE']);
  });
  it('moves songs and renumbers', () => {
    const db = emptyDB();
    add(db, ['A1']); add(db, ['B1']); const c = add(db, ['C1']);
    moveEntry(db, c.id, 0);
    assert.deepEqual(order(db), ['C1', 'A1', 'B1']);
    moveEntry(db, c.id, 99);
    assert.deepEqual(order(db), ['A1', 'B1', 'C1']);
  });
  it('checks names, duos, limits and repeats', () => {
    const db = emptyDB();
    assert.throws(() => add(db, ['']), /name/);
    assert.throws(() => add(db, ['Sue', '']), /partner/);
    assert.throws(() => add(db, ['Sue', 'sue']), /two different/);
    add(db, ['Sue'], 'One', 'phone'); add(db, ['Sue'], 'Two', 'phone');
    assert.throws(() => add(db, ['Sue'], 'Three', 'phone'), /already have 2/);
    assert.throws(() => add(db, ['Bob'], 'one', 'other'), /bagged/);
    db.meta.signupsOpen = false;
    assert.throws(() => add(db, ['Bob'], 'Four', 'other'), /closed/);
    add(db, ['Gran'], 'One'); // the host can do as they please
  });
  it('cleans names', () => { assert.equal(cleanName('  <b>Aunt\u0000ie   Sue '), 'bAuntie Sue'); });
});

describe('stage', () => {
  it('runs a song from call to applause', () => {
    const db = emptyDB();
    const a = add(db, ['A1']); const b = add(db, ['B1']);
    assert.throws(() => startSong(db, 1), /Call/);
    callUp(db, 1);
    assert.equal(db.meta.phase, 'upnext');
    // Calling somebody else puts the first one back at the front.
    callUp(db, 1, b.id);
    assert.deepEqual(order(db), ['A1']);
    callUp(db, 1, a.id);
    assert.deepEqual(order(db), ['B1']);
    startSong(db, 2); finishSong(db, 3);
    assert.equal(db.meta.phase, 'applause');
    callUp(db, 4);
    assert.equal(a.status, 'done');
    assert.equal(b.status, 'current');
  });
  it('will not start without a video', () => {
    const db = emptyDB(); const a = add(db, ['A1']); a.video = null;
    callUp(db, 1);
    assert.throws(() => startSong(db, 2), /video/);
  });
  it('guesses waits and hides phone secrets', () => {
    const db = emptyDB();
    add(db, ['A1'], 'x', 'secret-device'); add(db, ['B1']); add(db, ['C1']);
    callUp(db, 1); startSong(db, 2);
    const s = publicState(db, 100, 'https://x', 50);
    assert.deepEqual(s.queue.map((q) => q.waitSec), [150 + 45, 150 + 45 + 245]);
    assert.ok(!JSON.stringify(s).includes('secret-device'));
  });
});

it('finds songs in the songbook', () => {
  assert.equal(searchSongbook('fairytale new')[0].title, 'Fairytale of New York');
  assert.equal(searchSongbook('celine')[0].artist, 'Céline Dion');
  assert.deepEqual(searchSongbook('zzzz'), []);
});
