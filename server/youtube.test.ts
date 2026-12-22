import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tidyTitle } from './songs.ts';
import { isoSeconds, karaokeScore, videoIdFrom } from './youtube.ts';
import type { Video } from '../shared/types.ts';

describe('youtube helpers', () => {
  it('reads every kind of link', () => {
    const id = 'dQw4w9WgXcQ';
    for (const l of [id, `https://www.youtube.com/watch?v=${id}&t=3s`, `youtu.be/${id}?si=x`, `https://m.youtube.com/watch?v=${id}`,
      `https://www.youtube.com/shorts/${id}`, `https://www.youtube.com/embed/${id}`, `https://music.youtube.com/watch?v=${id}&list=1`]) assert.equal(videoIdFrom(l), id, l);
    for (const l of ['', 'hello', 'https://vimeo.com/123', `https://evil.example/watch?v=${id}`, 'https://youtube.com/watch?v=short']) assert.equal(videoIdFrom(l), null, l);
  });
  it('reads durations', () => {
    assert.equal(isoSeconds('PT4M13S'), 253);
    assert.equal(isoSeconds('PT1H2S'), 3602);
    assert.equal(isoSeconds('P0D'), null);
    assert.equal(isoSeconds(undefined), null);
  });
  it('prefers a real karaoke version', () => {
    const song = { title: 'Last Christmas', artist: 'Wham!', art: null };
    const v = (title: string, channel = 'Someone', seconds = 260): Video => ({ id: 'x', title, channel, seconds, thumb: '' });
    const good = karaokeScore(song, v('Wham! - Last Christmas (Karaoke Version)', 'Sing King'));
    assert.ok(good > 80);
    assert.ok(good > karaokeScore(song, v('Last Christmas Karaoke with lead vocals')));
    assert.ok(karaokeScore(song, v('Wham! - Last Christmas (Official Video)')) < 0);
    assert.ok(karaokeScore(song, v('All I Want For Christmas Karaoke', 'Sing King')) < good - 60);
    assert.ok(karaokeScore(song, v('Last Christmas Karaoke 1 hour', 'x', 3600)) < 0);
  });
  it('tidies song titles', () => {
    assert.equal(tidyTitle('Mr. Brightside (Remastered 2013)'), 'Mr. Brightside');
    assert.equal(tidyTitle('Wonderwall - Remastered'), 'Wonderwall');
    assert.equal(tidyTitle("I'm Gonna Be (500 Miles)"), "I'm Gonna Be (500 Miles)");
    assert.equal(tidyTitle('(I Can\'t Get No) Satisfaction - Mono Version'), "(I Can't Get No) Satisfaction");
  });
});
