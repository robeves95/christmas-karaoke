import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Song, Video } from '../shared/types.ts';
import { judge, rank } from './match.ts';

const song = (title: string, artist: string): Song => ({ title, artist, art: null });
const v = (title: string, channel = 'Zoom Karaoke Official', o: Partial<Video> = {}): Video => ({ id: 'x', title, channel, seconds: 220, thumb: '', ...o });
const sure = (s: Song, x: Video) => { const j = judge(s, x); assert.deepEqual([j.reject, j.doubts], [false, []], x.title); };
const flagged = (s: Song, x: Video, why: RegExp) => { const j = judge(s, x); assert.equal(j.reject, false, x.title); assert.match(j.doubts.join('; '), why, x.title); };
const never = (s: Song, x: Video, why: RegExp) => { const j = judge(s, x); assert.equal(j.reject, true, x.title); assert.match(j.doubts.join('; '), why, x.title); };

// Titles as the real channels write them.
describe('matching videos to songs', () => {
  it('is sure of the right song from a karaoke channel, however it is written', () => {
    const wish = song('I Wish', 'Stevie Wonder');
    sure(wish, v('Stevie Wonder - I Wish (Karaoke Version)', 'PARTY TYME KARAOKE CHANNEL'));
    sure(song('Sweet Freedom', 'Michael McDonald'), v('Michael McDonald - Sweet Freedom - Karaoke Version from Zoom Karaoke'));
    sure(song('Mad World', 'Tears for Fears'), v('Mad World - Tears for Fears | Karaoke Version | KaraFun', 'KaraFun Karaoke'));
    sure(song('Living For The City', 'Stevie Wonder'), v('Wonder, Stevie - Living For The City (Karaoke & Lyrics)', "Let's Sing Karaoke"));
    sure(song('Stop The Cavalry', 'Jona Lewie'), v('Stop The Cavalry - Jona Lewie (KARAOKE)', 'MrEntertainerKaraoke'));
    sure(song('Shout', 'Lulu And The Luvvers'), v('Lulu - Shout (Easy Karaoke Version)', 'Easy Karaoke'));
    sure(song("Baby, It's Cold Outside", 'Tom Jones & Cerys Matthews'), v("Baby It's Cold Outside - Tom Jones & Cerys (Catatonia) (Karaoke Version)", 'Easy Karaoke'));
    sure(song('Photograph', 'Ed Sheeran'), v('PHOTOGRAPH - Ed Sheeran (HD Karaoke)', 'Atomic Karaoke...'));
    sure(song("Rockin' Around the Christmas Tree", 'Brenda Lee'), v('Brenda Lee - Rocking Around The Christmas Tree - Karaoke', 'Sunfly Karaoke'));
    sure(song("(I've Had) The Time of My Life", 'Bill Medley & Jennifer Warnes'), v("Bill Medley & Jennifer Warnes - I've Had The Time Of My Life (Karaoke Version)"));
    sure(song("I'm Gonna Be (500 Miles)", 'The Proclaimers'), v("The Proclaimers - I'm Gonna Be (500 Miles) (Karaoke Version)"));
    sure(song("I'm Gonna Be (500 Miles)", 'The Proclaimers'), v("The Proclaimers - I'm Gonna Be (Karaoke Version)"));
    sure(song('Run Away With Me', 'Carly Rae Jepsen'), v('Carly Rae Jepsen - Run Away With Me (Without Backing Vocals) (Karaoke Version)'));
    sure(song('Stand by Me', 'Ben E. King'), v('Ben E. King - Stand By Me (Karaoke Version)'));
    sure(song('My Way', 'Frank Sinatra'), v('My Way - Frank Sinatra (Karaoke Version)', 'Some Karaoke Club'));
    sure(song('Old Town Road', 'Lil Nas X'), v('Lil Nas X Old Town Road Karaoke'));
    sure(song('Radio Ga Ga', 'Queen'), v('Queen - Radio Ga Ga (Karaoke Version)'));
  });
  it('never picks a different song', () => {
    const wish = song('I Wish', 'Stevie Wonder');
    never(wish, v("Stevie Wonder - Isn't She Lovely (Karaoke Version)"), /different song/);
    never(wish, v('I Wish It Could Be Christmas Everyday - Wizzard (Karaoke Version)'), /different song/);
    never(wish, v('Stevie Wonder I Wish You Well Karaoke'), /different song/);
    never(song('Last Christmas', 'Wham!'), v('Wham! - This Christmas (Karaoke Version)'), /different song/);
    never(song('Money, Money, Money', 'ABBA'), v('ABBA - Gimme Gimme Gimme (Karaoke Version)'), /different song/);
    never(song('Hello', 'Adele'), v('Lionel Richie - Hello Hello Again (Karaoke Version)'), /different song/);
  });
  it('never picks somebody singing it, bits of it, or lots of songs', () => {
    const lady = song("She's A Lady", 'Tom Jones');
    never(lady, v("Dave singing She's A Lady - Tom Jones karaoke", 'Dave Smith'), /different song|somebody singing/);
    never(lady, v("She's A Lady - Tom Jones - karaoke cover by Seth", 'Seth'), /somebody singing/);
    never(lady, v("Tom Jones - She's A Lady (Official Video)", 'TomJonesVEVO'), /Does not say karaoke/);
    never(song('Last Christmas', 'Wham!'), v('Wham! - Last Christmas (Mini Karaoke) 🎤', 'Sing King'), /whole song/);
    never(lady, v("Tom Jones - She's A Lady (Karaoke Version)", 'Zoom Karaoke Official', { seconds: 30 }), /short/);
  });
  it('flags what a person should check', () => {
    const city = song('Living For The City', 'Michael McDonald');
    flagged(city, v('Stevie Wonder - Living For The City (Karaoke Version)', 'PARTY TYME KARAOKE CHANNEL'), /Might not be the Michael McDonald version/);
    flagged(song("She's A Lady", 'Tom Jones'), v("She's a Lady (Originally Performed By Tom Jones) (Karaoke Version)", 'Zoom Karaoke - Topic'), /no words/);
    flagged(song('I Wish', 'Stevie Wonder'), v('I Wish - Stevie Wonder karaoke', 'Dave Smith', { views: 212 }), /could be somebody singing/);
    flagged(song("It's Raining", "Shakin' Stevens"), v("Shakin' Stevens - It's Raining (Three Semitones Down) (Karaoke Version)"), /key/);
    flagged(song('Yah Mo B There', 'James Ingram'), v('James Ingram & Michael McDonald - Ya Mo Be There (Karaoke Version)'), /not quite/);
    flagged(song('Living For The City', 'Stevie Wonder'), v('Living For The City (Made Popular By Stevie Wonder) (Vocal Version)', 'Party Tyme Karaoke'), /singer on it/);
    flagged(song('Winter Wonderland', 'Tony Bennett'), v('Winter Wonderland (Karaoke Version)', 'Stingray Karaoke'), /whose version/);
  });
  it('puts the certain one first', () => {
    const r = rank(song('I Wish', 'Stevie Wonder'), [
      v('I Wish [In the Style of Stevie Wonder] (Karaoke Version)', 'The Karaoke Channel - Topic'), v('Stevie Wonder "I Wish" cover', 'Bob', { views: 9e6 }),
      v('I WISH (Stevie Wonder) - KARAOKE Piano LOWER KEY', 'singahit'), v('Stevie Wonder - I Wish (Karaoke Version)', 'PARTY TYME KARAOKE CHANNEL', { views: 900 })]);
    assert.equal(r[0].channel, 'PARTY TYME KARAOKE CHANNEL');
    assert.equal(r[3].channel, 'Bob');
  });
});
