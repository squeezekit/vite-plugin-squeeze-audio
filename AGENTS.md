# Working on this repository

`@squeezekit/vite-plugin-squeeze-audio` is a Vite plugin that makes sounds smaller. This file is for people and AI agents who change it. To use it, read [README.md](README.md).

## Commands

```bash
npm install
npm test                                     # all tests, which need ffmpeg
npx vp test run test/encode.test.ts          # one file
npm run check                                # formatting, lint and types
npm run fix                                  # fix formatting and lint
npm run build                                # dist/, with tsdown
node playground/build.mjs                    # plays sounds in a browser without noise, after npm run build
node playground/listen.mjs song.wav          # a page to hear the difference
```

Run `npm run check` and `npm test` before you say that something is done. After changes to encoders, also open the pages of the playground in Chrome and in Safari. `window.report` has the numbers: lengths have to match, `shift` has to be almost 0, and `volume` almost 1. For loops, `samples` has to be 0, and `seam` below 6.

## Code

| File                   | Task                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `src/index.ts`         | Entry. Returns four Vite plugins: sprites, scripts and HTML, components, and output       |
| `src/options.ts`       | Option types with their editor documentation, defaults and checks                         |
| `src/context.ts`       | What the steps share in one build, all decisions, and when an original stays              |
| `src/analyze.ts`       | Decodes a sound once and measures it                                                      |
| `src/loudness.ts`      | How loud a sound is, in LUFS                                                              |
| `src/speech.ts`        | Tells speech and music apart                                                              |
| `src/downmix.ts`       | Turns more than two channels into stereo, for the plugin and for ffmpeg                   |
| `src/loop.ts`          | Finds loops, and gives an encoder what comes before and after them                        |
| `src/encode.ts`        | The settings of ffmpeg                                                                    |
| `src/m4a.ts`           | Corrects the start of AAC files, sets the end of loops, and reads the length              |
| `src/webm.ts`          | Writes Opus loops, because ffmpeg cannot say how much players have to skip                |
| `src/sprite-plugin.ts` | `import effects from './effects?sprite'`, in builds and in dev                            |
| `src/sprite.ts`        | Which sounds of a folder are in a sprite, and where                                       |
| `src/parts.ts`         | Encodes each sound of a sprite alone, and joins their packets                             |
| `src/browser.ts`       | The code of a sprite in the browser, also without ffmpeg                                  |
| `client.d.ts`          | Types for `?sprite`, published as it is                                                   |
| `src/mp3.ts`           | Removes covers and tags from MP3 files, without ffmpeg                                    |
| `src/facts.ts`         | Length, channels and memory of a file, without ffmpeg                                     |
| `src/markup.ts`        | Changes `<audio>` elements, the same for all file types                                   |
| `src/tools.ts`         | What `@squeezekit/vite-plugin-squeeze` and the `squeezekit` command use from this package |
| `src/try.ts`           | Encodes one sound with the normal options, to see how small it gets                       |
| `src/report.ts`        | What is printed after a build                                                             |
| `playground/`          | Plays built sounds and compares them with the originals                                   |

`@squeezekit/core` finds elements in HTML, JSX, Vue and Svelte, and it finds ffmpeg.

## Rules

- The license is BUSL-1.1, see [the license in simple words](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md). Do not call the project open source. Do not copy code from other projects, because company licenses are sold.
- Do not change the terms in `LICENSE` below the parameters. The Business Source License forbids it.
- ffmpeg is a program of the user. Never bring it along, and never let a build fail because it is missing.
- The start and the length of a sound must not change, except with `trim`.
- Leave an element or a file as it is when something about it is unusual, and say why in the report.
- Tests never make a noise. Sounds for tests are made by code.
- Only add dependencies that are maintained and have a permissive license, such as MIT or Apache 2.0.
- Never delete files from the cache of a user.
- Write short sentences in simple English.

## Things that are easy to get wrong

- The `<audio>` element of Safari skips 2112 samples of every AAC file, whatever the file says. Web Audio reads the file. `src/m4a.ts` makes both right.
- Use the encoder `aac` and not `aac_at`, which only exists on macOS and gives other bytes.
- WebM under the name `.mp3` does not play in Safari. AAC does. That is why `public: 'encode'` always uses AAC.
- Safari 17.4 plays Opus in WebM, but has a known bug. `OPUS` in `src/context.ts` starts with 17.5.
- ffmpeg needs a real file for WebM and M4A, because it goes back to the start to write the length.
- The key of the cache has no version of ffmpeg on purpose. Raise `VERSION` in `src/context.ts` when the same options give other files.
- Vue turns `<source src>` into an import, but not `<audio src>`. `Dialect.accepts` knows this.
- Vue names scoped styles by the code of a component, so it gets the short name of a file and not the path of the cache.
- Vite puts small files into scripts as `data:video/webm`, which Howler does not know. New files always have `?no-inline`.
- The limits in `src/speech.ts` belong together. Music that is taken for speech sounds bad, so test many songs before you change one.
- Two channels that go against each other are silent when they are mixed. `mixed` in `src/analyze.ts` finds this.
- With more than two channels, only `channels` in an `Analysis` is about the original. Everything else is measured on the stereo mix, or the gain would be wrong. `mixDown` and `downmixFilter` in `src/downmix.ts` have to do the same.
- `pan` in ffmpeg cuts off a mix that is too loud when a file has whole numbers. `downmixFilter` changes to floats first.
- ffmpeg guesses the speakers of a WAV file that does not name them. `-guess_layout_max 2` in `src/analyze.ts` stops this, because the channels can be stems or ambisonics.
- `about.json` files from 0.3.0 have no `downmix` and no `seam`. `analyzeOnce` measures these sounds again when it matters, and writes `about-2.json`, because the cache never replaces a file.
- Chrome rounds the start of Opus in WebM to whole milliseconds, and ffmpeg writes 6.5 ms. So half a millisecond is missing, which people hear in a loop. `OPUS_SKIP` has to be whole milliseconds.
- A loop that starts with a beat must not get its own end in front. The encoder would need data for it that the beat needs, and Opus sounds best right after the start of a file. `Seam` in `src/loop.ts` tells both kinds apart. The limits come from 436 real loops, so measure many before you change one.
- Safari always skips 2112 samples of AAC, but the encoder needs more of the end of a loop to be as good as in the middle. That is why `src/encode.ts` encodes 96 packets more, and then drops them. With 48, some loops started with a quarter of a second that was worse than the rest.
- AAC loops keep their samples per second. They would be a little faster or slower with others, and layers of music would not stay together.
- The number of samples in a loop has to be whole after a change of the rate. `asetrate` in `loopFilters` does this. `aresample` alone cuts the last wave off.
- `asetpts=N/SR/TB` in ffmpeg can be one sample too low, because it calculates with fractions. Set `asettb` to one sample, and use `asetpts=N`.
- A loop in ffmpeg (`aloop`) is in memory as a whole, which is about 18 MB for a minute of stereo.
- `<audio loop>` has a gap in every browser, also with WAV. Do not promise more in the documents.
- Browsers play mono on two speakers, so its loudness counts twice, as with `dualmono` in ffmpeg.
- Somebody can use the plugin twice. `created` in `src/context.ts` knows the files of all instances.
- A sprite must not be encoded as a whole. libopus writes 0.4 seconds of silence after a sound with as many bytes as the sound, and the file got up to twice as large. `src/parts.ts` writes packets with silence itself, with 3 bytes each.
- Decoders remember what came before. They need 80 ms of silence before a sound, or it sounds different at its start than in a single file.
- Sounds in a sprite start at multiples of 20 ms. These are whole packets of Opus, whole milliseconds, and whole samples with 44,100 per second too.
- `aformat=channel_layouts=stereo` makes mono 3 dB quieter. `encodePart` uses `pan` with the full volume on both sides.
- `loop` in a sprite is only `true` when the options say it. The plugin takes 63 of 100 short effects for loops, and Howler would repeat them until somebody stops it.
- The import of a sprite ends with `/url` and not with `.webm`, or the plugin for videos would take it.
- `addWatchFile()` with a folder is right for a build. In dev, Vite would try to import the folder, so `server.watcher` gets it.
- The sprite plugin has no `apply`, and `SQUEEZEKIT_AUDIO_DISABLE` keeps it, because the code of a project does not run without its import.
- Raise `VERSION` in `src/sprite.ts` when the same sounds give another sprite, or when `src/parts.ts` gives other packets.
- `sideEffects: false` in `package.json` also counts for files in this folder. The playground has its own `package.json`, or its pages would be empty.

`docs/sprites.md` has examples for Howler, Phaser and Web Audio. After changes there, run them in a browser too. Neither library is installed here, so use a folder outside of this one.

`docs/options.md` has to match `src/options.ts`. `test/docs.test.ts` checks this, and also examples and links in the documents.
