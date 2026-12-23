# Christmas Karaoke 🎤🎅

Karaoke for Christmas night. People scan a QR code, find a song and sign up as a solo or a duo.
The host runs the queue, picks the YouTube karaoke video, and the TV does the rest.

Same tech and same look as Bongo Bingo, Traitors and Race Night: one small Node server, a TV page,
an admin page and a phone page, kept in step live.

| Page | Address | For |
| --- | --- | --- |
| Phones | `/` (the QR code opens this) | singers |
| TV | `/display` | the big screen and the speakers |
| Admin | `/admin` | whoever runs the night (works on a phone too) |
| Posters | `/poster` | a printable A4 poster and six table cards with the QR code |

## Before the night

1. **Deploy it** (below) and open `/admin`.
2. **Print the QR codes:** `/poster`, A4, with "background graphics" switched on.
3. **TV:** open `/display` in Chrome on whatever is plugged into the TV, full screen, and **click once**
   (browsers only allow sound after a click). Do this on the night too.
4. **Adverts:** videos play through YouTube's own player, so it may show adverts. If someone has YouTube
   Premium, signing in to YouTube in that same browser normally stops them.
5. **Announcer:** in **Admin → Announcer** paste an ElevenLabs API key, check the voice, press **Record all** and
   listen through. Edit, delete or add lines as you like. Without this he simply stays quiet.
6. **Rehearse** with a few real songs, sound included, then **Settings → Start a new night** to clear them.

## Running it

1. The TV shows the QR code and the queue. Songs appear in the admin as people add them, each with a karaoke
   video already picked. **Check or change** previews it, searches YouTube, or takes a pasted link.
2. **Call up** the next singers: their names fill the TV.
3. When they have the mic, **Start the song**. Pause, skip about and change the volume from the admin.
4. The song ends, the TV asks for applause, then the next singers are called up. You always start the song.
5. **Finish the night** shows everyone who sang, and the crowd favourite.

Good to know:

- **Finding videos:** the app keeps the song lists of ten big karaoke channels (about 80,000 videos) and looks there
  first, which uses no YouTube searches. It reads them by itself the first time it starts, in a few minutes, and
  refreshes them every 20 days. YouTube is searched only for what is missing (100 a day). Anything the app is not sure
  of is marked ⚠ in the queue with the reason. Sing King is not there because it blocks playing outside YouTube.
- **The announcer** calls singers up by name and asks for applause when a song ends, everything twice (either can be
  switched to once). The lines are recorded beforehand; each name is recorded as that singer gets near the front of the
  queue, and joined on the end. Starting the song cuts him off. **Announce again** repeats it.
- **Fair turns** (Settings) puts first-timers ahead of people who have already sung. Move anyone by hand.
- **Videos that won't play:** some owners block their videos on other sites. The TV notices, swaps in the next best
  match and never offers that one again.
- **YouTube searches:** Google allows about 100 a day, starting again at 8am UK time. Only songs missing from the
  library use one, repeats are free, and the app leaves the last 25 for the host. Guests searching for a song on their
  phones never use any. If they run out, the library still works and links can be pasted.
- **Phones** can cheer during a song; the emojis float up the TV. A phone can have two songs waiting (change it in Settings).
- **More than one screen** is fine: one plays the video, the others show who is on.
- **Undo** steps back one move, including a song ended by accident: it carries on from where it was.

## Deploying (Google Cloud, project `race-night-app`)

```bash
ADMIN_PASSWORD='choose one' ./deploy/deploy.sh
```

That creates a Cloud Run service `christmas-karaoke` with its own service accounts, secrets, YouTube key and
Firestore collections (prefix `ck_`). The other apps are not touched. It then maps
**https://karaoke.fordycechristmas.app** to it and adds the one DNS record (`karaoke CNAME ghs.googlehosted.com.`).
Google takes 15–60 minutes to issue the certificate the first time.

The service runs in `europe-west1` because Cloud Run can't attach custom domains in `europe-west2`.

Optional: `./deploy/setup-github.sh` once, and every merge to `main` deploys itself.

## Developing

```bash
npm install
npm run dev        # API on :8080, web on :5173 (admin password: karaoke)
npm test           # rules and API tests
npm run typecheck
npm run build && npm start   # production build on :8080
```

Needs Node 22.18 or newer (the server runs TypeScript directly). Without `FIRESTORE_PREFIX` everything is stored in
`.data/` on disk. Set `YOUTUBE_API_KEY`, or paste a key in Settings, to search YouTube; without one, paste links.

- `shared/` types and the built-in songbook
- `server/engine.ts` the rules (queue, phases, fair turns, undo); `server/app.ts` the API;
  `server/announcer.ts` the announcer, and `server/lines.ts` what he says to begin with;
  `server/library.ts` the karaoke channels' song lists, `server/match.ts` judging whether a video is the right one;
  `server/youtube.ts` finding and ranking karaoke videos; `server/songs.ts` the song search on phones
- `web/src/sing` phones · `web/src/display` TV · `web/src/admin` admin · `web/src/poster` posters
