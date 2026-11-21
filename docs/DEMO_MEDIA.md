# Demo artwork and playback preparation

The 240-song demo uses 147 locally bundled album covers in `public/demo-covers/`.
Artwork display does not call the Apple search API. `sources.json` records the
album sources. These original themes retain the existing visible YouTube IFrame
player. On the opted-in local development server only, an exact artist/title match
may use the laptop's recording instead.

## Separate DJ demo field

The landing page also offers **Developer Picks Map (개발자 추천 맵)**, a separate field built from the
user's private MP3 library. This entry is **local development only**, enabled on
this laptop by `SPECTRA_LOCAL_DJ=1` in the ignored `.env.local`. It requires a
complete local catalog and its recordings, and binds the server to `127.0.0.1`.
It does not replace or rename any of the original 240 songs.
DJ stars carry the actual recording's artist, title and full duration. The shared
player chooses the bundled MP3 before initializing YouTube, so a DJ-only session
does not need a YouTube key, provider search, or an internet audio source.

Prepare the full-length files and catalog:

```sh
npm run demo:dj -- --source "$HOME/Desktop/DJ"
```

FFmpeg must be installed or supplied with `--ffmpeg /path/to/ffmpeg`. The importer
also checks the existing project media environment. It deduplicates recordings,
reads embedded metadata, converts every included file to real 128 kbps stereo MP3,
and extracts available album art. This conversion also handles source files whose
`.mp3` extension actually contains another codec. It never edits the originals.
WAV recordings are outside this import's scope.

The generated catalog lives in `.local/dj-demo/catalog.js`, with recordings and
extracted covers in `.local/dj-demo/audio/`. That entire directory is ignored by
Git and stays outside `public/`. The tracked `src/taste/djAudioCatalog.js` is an
empty catalog. Do not add private files to Git or copy them into `public/`.

The Vite plugin substitutes the private catalog only on the opted-in development
server. It serves recordings with seek/range support only to loopback requests
with a local Host; external origins and LAN clients are refused. A fresh checkout
without private files has no developer-picks entry. Production builds and previews
always use the empty catalog, even if the opt-in setting is present. They contain
no DJ recordings, extracted covers or private track catalog. Old DJ map caches
cannot reopen the local map on public builds. The other three demos remain usable.

Private source paths and import diagnostics stay in the ignored
`output/demo-media/` folder. Source SVG illustrations in `src/taste/djDemoCovers/`
fill missing artwork on the local server without an Apple lookup.

The DJ entry starts a listening queue. Browser autoplay restrictions can still
require one press of the player's play button. Subsequent songs reuse the same
audio element, support seeking and pause, and wrap to the start of the DJ queue.
Unavailable recordings are skipped once per queue run; an entirely unavailable
queue stops rather than retrying endlessly. DJ constellation voyages also repeat
their queue. Closing or pausing the player stops the audio.

Genre labels come from file metadata and explicit collection tags. The demo's
feature values are illustrative map coordinates derived from those labels, not
Spotify measurements or an acoustic analysis of the MP3. Original tracks with no
matching DJ recording continue to use YouTube; unrelated audio is never substituted.

The sections below concern preparation of the original YouTube demo catalog.

The server checks `src/server/data/demoYouTubeMatches.js` before using YouTube
search. This prepared catalog survives a server restart and is shared by visitors
once deployed. Runtime searches also coalesce concurrent requests for the same song;
successful responses permit a Vercel CDN cache of up to one day. The browser keeps
the source expiration instead of extending it by another 30 days.

Inspect preparation status without any provider requests:

```sh
npm run demo:playback
```

Prepare at most 40 missing songs, prioritizing the first songs of all three themes:

```sh
npm run demo:playback -- --prepare --limit=40
```

This command uses the server's `YOUTUBE_API_KEY` and `YOUTUBE_REGION` from `.env`.
It stops on the first provider error, saves completed matches, and validates video
embedding, regional restrictions and age restrictions through `videos.list`.
Running it again skips fresh matches. Review the generated video titles before
deploying the catalog. Preparation changes must be deployed to reach exhibition
visitors; changing the local file alone does not update the live service.

Refresh existing matches before they reach 30 days, without repeating song searches:

```sh
npm run demo:playback -- --verify
```

Validation uses batches of up to 50 video IDs, so 240 existing matches require up
to five `videos.list` requests and no `search.list` requests. Expired matches are
never served. Deleted, blocked or non-embeddable videos are removed and can be
searched again during the next preparation run.

The default project allocation is 100 searches per day, shared with live visitors;
240 initial song searches may require preparation across several days, depending
on the project's actual quota and existing usage. The default 40-song run leaves
room for live requests. This does not download MP3s or provide offline playback;
YouTube playback still requires an internet connection.

References: [YouTube quota](https://developers.google.com/youtube/data/determine_quota_cost),
[data refresh policy](https://developers.google.com/youtube/terms/developer-policies#refreshing-storing-and-displaying-api-data),
[Vercel caching](https://vercel.com/docs/caching/cache-control-headers).
