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

Run `npm run check` and `npm test` before you say that something is done. After changes to encoders, also open the pages of the playground in Chrome and in Safari. `window.report` has the numbers: lengths have to match, and `shift` has to be almost 0.

## Code

| File              | Task                                                                                      |
| ----------------- | ----------------------------------------------------------------------------------------- |
| `src/index.ts`    | Entry. Returns three Vite plugins: scripts and HTML, components, and output               |
| `src/options.ts`  | Option types with their editor documentation, defaults and checks                         |
| `src/context.ts`  | What the steps share in one build, all decisions, and when an original stays              |
| `src/analyze.ts`  | Decodes a sound once and measures it                                                      |
| `src/loudness.ts` | How loud a sound is, in LUFS                                                              |
| `src/speech.ts`   | Tells speech and music apart                                                              |
| `src/encode.ts`   | The settings of ffmpeg                                                                    |
| `src/m4a.ts`      | Corrects the start of AAC files, and reads their length                                   |
| `src/mp3.ts`      | Removes covers and tags from MP3 files, without ffmpeg                                    |
| `src/facts.ts`    | Length, channels and memory of a file, without ffmpeg                                     |
| `src/markup.ts`   | Changes `<audio>` elements, the same for all file types                                   |
| `src/tools.ts`    | What `@squeezekit/vite-plugin-squeeze` and the `squeezekit` command use from this package |
| `src/try.ts`      | Encodes one sound with the normal options, to see how small it gets                       |
| `src/report.ts`   | What is printed after a build                                                             |
| `playground/`     | Plays built sounds and compares them with the originals                                   |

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
- Browsers play mono on two speakers, so its loudness counts twice, as with `dualmono` in ffmpeg.
- Somebody can use the plugin twice. `created` in `src/context.ts` knows the files of all instances.
- `sideEffects: false` in `package.json` also counts for files in this folder. The playground has its own `package.json`, or its pages would be empty.

`docs/options.md` has to match `src/options.ts`. `test/docs.test.ts` checks this, and also examples and links in the documents.
