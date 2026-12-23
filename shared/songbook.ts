// Ideas for people who do not know what to sing. Also what song search falls back on if the internet lookup fails.
export interface SongbookSection { key: string; name: string; songs: [title: string, artist: string][] }

export const SONGBOOK: SongbookSection[] = [
  { key: 'xmas', name: '🎄 Christmas', songs: [
    ['All I Want for Christmas Is You', 'Mariah Carey'], ['Last Christmas', 'Wham!'], ['Fairytale of New York', 'The Pogues & Kirsty MacColl'],
    ['Merry Xmas Everybody', 'Slade'], ['I Wish It Could Be Christmas Everyday', 'Wizzard'], ["Rockin' Around the Christmas Tree", 'Brenda Lee'],
    ['Driving Home for Christmas', 'Chris Rea'], ["Baby, It's Cold Outside", 'Tom Jones & Cerys Matthews'], ['Merry Christmas Everyone', "Shakin' Stevens"],
    ['Stay Another Day', 'East 17'], ['Step into Christmas', 'Elton John'], ['White Christmas', 'Bing Crosby'], ['Jingle Bell Rock', 'Bobby Helms'],
    ["Santa Tell Me", 'Ariana Grande'], ['Underneath the Tree', 'Kelly Clarkson'], ['Lonely This Christmas', 'Mud'], ['Mistletoe and Wine', 'Cliff Richard'],
    ["It's Beginning to Look a Lot Like Christmas", 'Michael Bublé'],
  ] },
  { key: 'duets', name: '👯 Duets', songs: [
    ['Islands in the Stream', 'Dolly Parton & Kenny Rogers'], ["Don't Go Breaking My Heart", 'Elton John & Kiki Dee'], ["(I've Had) The Time of My Life", 'Bill Medley & Jennifer Warnes'],
    ["You're the One That I Want", 'John Travolta & Olivia Newton-John'], ['Summer Nights', 'John Travolta & Olivia Newton-John'], ['Shallow', 'Lady Gaga & Bradley Cooper'],
    ["Ain't No Mountain High Enough", 'Marvin Gaye & Tammi Terrell'], ['Under Pressure', 'Queen & David Bowie'], ['I Got You Babe', 'Sonny & Cher'],
    ['Endless Love', 'Diana Ross & Lionel Richie'], ["Don't You Want Me", 'The Human League'], ['A Whole New World', 'Peabo Bryson & Regina Belle'],
    ['Up Where We Belong', 'Joe Cocker & Jennifer Warnes'], ['Especially for You', 'Kylie Minogue & Jason Donovan'],
  ] },
  { key: 'big', name: '🕺 Sing-alongs', songs: [
    ['Sweet Caroline', 'Neil Diamond'], ['Mr. Brightside', 'The Killers'], ['Bohemian Rhapsody', 'Queen'], ["Don't Stop Believin'", 'Journey'],
    ["Livin' on a Prayer", 'Bon Jovi'], ['Wonderwall', 'Oasis'], ["Don't Look Back in Anger", 'Oasis'], ['Dancing Queen', 'ABBA'], ['Angels', 'Robbie Williams'],
    ["I'm Gonna Be (500 Miles)", 'The Proclaimers'], ['Delilah', 'Tom Jones'], ["It's Not Unusual", 'Tom Jones'], ['Come On Eileen', 'Dexys Midnight Runners'],
    ['Chelsea Dagger', 'The Fratellis'], ['Sit Down', 'James'], ['Parklife', 'Blur'], ['Mamma Mia', 'ABBA'], ['Take On Me', 'a-ha'],
  ] },
  { key: 'divas', name: '💃 Divas', songs: [
    ['I Will Survive', 'Gloria Gaynor'], ['I Wanna Dance with Somebody', 'Whitney Houston'], ['Man! I Feel Like a Woman!', 'Shania Twain'], ['9 to 5', 'Dolly Parton'],
    ['Jolene', 'Dolly Parton'], ['Valerie', 'Mark Ronson & Amy Winehouse'], ['Girls Just Want to Have Fun', 'Cyndi Lauper'], ['Believe', 'Cher'],
    ['Total Eclipse of the Heart', 'Bonnie Tyler'], ['My Heart Will Go On', 'Céline Dion'], ['Wannabe', 'Spice Girls'], ['Simply the Best', 'Tina Turner'],
    ["Since U Been Gone", 'Kelly Clarkson'], ['Rolling in the Deep', 'Adele'], ['Someone Like You', 'Adele'], ['Pink Pony Club', 'Chappell Roan'],
  ] },
  { key: 'kids', name: '🧒 Little ones', songs: [
    ['Let It Go', 'Idina Menzel'], ["How Far I'll Go", "Auli'i Cravalho"], ["You've Got a Friend in Me", 'Randy Newman'], ['Hakuna Matata', 'The Lion King'],
    ["We Don't Talk About Bruno", 'Encanto Cast'], ['Do You Want to Build a Snowman?', 'Kristen Bell'], ['Golden', 'HUNTR/X'], ['Shake It Off', 'Taylor Swift'],
    ['Rudolph the Red-Nosed Reindeer', 'Gene Autry'], ['Frosty the Snowman', 'Gene Autry'], ['Jingle Bells', 'Traditional'], ['Happy', 'Pharrell Williams'],
  ] },
  { key: 'easy', name: '😌 Easy ones', songs: [
    ['Ring of Fire', 'Johnny Cash'], ['Stand by Me', 'Ben E. King'], ['Hey Jude', 'The Beatles'], ['Three Little Birds', 'Bob Marley'], ['Brown Eyed Girl', 'Van Morrison'],
    ['Country Roads', 'John Denver'], ['Hi Ho Silver Lining', 'Jeff Beck'], ['Daydream Believer', 'The Monkees'], ["I'm a Believer", 'The Monkees'],
    ['Hallelujah', 'Leonard Cohen'], ['Build Me Up Buttercup', 'The Foundations'], ['Karma Chameleon', 'Culture Club'],
  ] },
];

/** Lower case, no accents, no punctuation: for comparing what people type. */
export const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/['’‘`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export function searchSongbook(q: string, limit = 6): { title: string; artist: string }[] {
  const words = plain(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  const seen = new Set<string>();
  const out: { title: string; artist: string }[] = [];
  for (const [title, artist] of SONGBOOK.flatMap((s) => s.songs)) {
    const hay = ` ${plain(`${title} ${artist}`)}`;
    const key = plain(title) + plain(artist);
    if (seen.has(key) || !words.every((w) => hay.includes(` ${w}`))) continue;
    seen.add(key);
    out.push({ title, artist });
    if (out.length >= limit) break;
  }
  return out;
}
