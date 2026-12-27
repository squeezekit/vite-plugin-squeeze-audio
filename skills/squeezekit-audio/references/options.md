# Options

All options are optional. Your editor completes them and shows these descriptions. A misspelled option stops the build with a suggestion.

## Sound

### `formats`

**Type:** `'auto' | ('opus' | 'aac')[]`\
**Default:** `'auto'`

The formats of new files, best first. `'auto'` uses Opus, and AAC for browsers in [`build.target`](https://vite.dev/config/build-options#build-target) that cannot play it. Vite's default target contains Safari 16.4, so elements get both formats, and scripts get AAC. When all of your browsers are newer than Safari 17.4, there is only Opus.

A list sets the formats yourself. `['opus']` writes no AAC, also when an old browser needs it.

### `bitrate`

**Type:** `{ music?: number, speech?: number }`\
**Default:** `{ music: 96, speech: 48 }`

Kilobits per second for stereo in Opus. The other values follow from it: mono gets two thirds, AAC gets 40% more, and sounds with less than 44,100 samples per second get less.

### `mono`

**Type:** `'same' | 'effects' | boolean`\
**Default:** `'same'`

When two channels become one. That needs less data, and half of the memory when a script decodes the sound.

- `'same'` does it when both channels are the same.
- `'effects'` also mixes short sounds of up to 5 seconds. Sounds that would lose too much stay as they are.
- `true` always mixes, and `false` never does.

### `loudness`

**Type:** `number | false`\
**Default:** `false`

Makes all sounds equally loud, in LUFS. `-16` is common for websites and podcasts, and lower numbers are quieter. Only the volume changes. A sound with loud peaks can stay quieter than the others, because it never gets so loud that it distorts.

### `trim`

**Type:** `boolean`\
**Default:** `false`

Removes silence at the start and at the end. Everything below -60 dB counts as silence. Do not use it for sounds that have to stay in time with others.

### `sounds`

**Type:** `Record<string, SoundSettings>`\
**Default:** `{}`

Other settings for some sounds, by glob. The first one that matches is used. Each can have `mono`, `loudness` and `trim`, and these two:

| Setting   | Meaning                                                                                     |
| --------- | ------------------------------------------------------------------------------------------- |
| `kind`    | `'speech'` or `'music'`. Without it, the plugin [listens](how-it-works.md#speech-and-music) |
| `bitrate` | Kilobits per second for stereo in Opus                                                      |

```ts
import squeezeAudio from '@squeezekit/vite-plugin-squeeze-audio'

squeezeAudio({
  sounds: {
    '**/podcast/*': { kind: 'speech', loudness: -16 },
    '**/ui/*.wav': { mono: true, trim: true },
  },
})
```

## Files

### `public`

**Type:** `'clean' | 'encode' | false`\
**Default:** `'clean'`

What happens to sounds in `public/`. Scripts load them by their name, so the name cannot change.

- `'clean'` removes cover images and tags from MP3 files. The sound stays exactly the same.
- `'encode'` puts AAC into files that keep their name, so `jump.wav` contains AAC. Web Audio, Chrome and Safari look at the content and play it. Try it in all of your browsers.
- `false` leaves them as they are.

It is better to import sounds in your code. They then get the best format, and a name with a hash.

### `include`

**Type:** `string | RegExp | (string | RegExp)[]`\
**Default:** `null`

Only change sounds that match. Globs are resolved from the Vite root.

### `exclude`

**Type:** `string | RegExp | (string | RegExp)[]`\
**Default:** `null`

Never change sounds that match.

## Build

### `ffmpeg`

**Type:** `string`\
**Default:** `undefined`

The path of ffmpeg. Without it, the plugin looks in this order: the variable `SQUEEZEKIT_FFMPEG`, the packages `@seydx/node-av-ffmpeg-lgpl`, `@seydx/node-av-ffmpeg` and `ffmpeg-static` in your project, and the programs of your system. A path that does not work stops the build.

### `cacheDir`

**Type:** `string`\
**Default:** `undefined`

Where finished sounds are kept. Without it, this is `node_modules/.cache/squeezekit/audio`. The plugin never deletes files there.

### `concurrency`

**Type:** `number`\
**Default:** `undefined`

How many sounds are created at the same time. Without it, this is half of the processor cores, and at most 8.

### `onError`

**Type:** `'fail' | 'warn'`\
**Default:** `'fail'`

What to do when a sound cannot be read: stop the build, or print a warning and keep the file. A missing ffmpeg is never an error.

### `report`

**Type:** `'summary' | 'verbose' | false`\
**Default:** `'summary'`

What to print after a build. `'verbose'` lists every sound with what happened to it, and why some stayed as they were.

## Environment variables

They win over the options.

| Variable                       | Value                                                                                               |
| ------------------------------ | --------------------------------------------------------------------------------------------------- |
| `SQUEEZEKIT_AUDIO_DISABLE`     | `1` turns the plugin off                                                                            |
| `SQUEEZEKIT_AUDIO_CACHE_DIR`   | [`cacheDir`](#cachedir)                                                                             |
| `SQUEEZEKIT_AUDIO_CONCURRENCY` | [`concurrency`](#concurrency)                                                                       |
| `SQUEEZEKIT_FFMPEG`            | The path of ffmpeg, for all plugins that need it. The option [`ffmpeg`](#ffmpeg) wins over this one |
