<img src="https://raw.githubusercontent.com/squeezekit/vite-plugin-squeeze-audio/main/.github/brand/banner.png" width="100%" alt="Squeeze Audio: smaller sounds and music at build time" />

# @squeezekit/vite-plugin-squeeze-audio

Makes the sounds and the music of a Vite project smaller. You use your files as always, and the build does the rest.

_Part of [SqueezeKit](https://github.com/squeezekit), a family of Vite plugins that make websites lighter._

**Free for personal projects and small companies.** Companies with more than US $500,000 a year or more than 50 people [need a license](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md).

## Install

```bash
npm install -D @squeezekit/vite-plugin-squeeze-audio
```

Then add the plugin to your Vite config:

```ts
import { defineConfig } from 'vite'
import squeezeAudio from '@squeezekit/vite-plugin-squeeze-audio'

export default defineConfig({
  plugins: [squeezeAudio()],
})
```

It needs Vite 8 or later (or Vite+) and Node.js 26 or later.

It also needs [ffmpeg](https://ffmpeg.org), which you install yourself:

| System  | Command                   |
| ------- | ------------------------- |
| macOS   | `brew install ffmpeg`     |
| Windows | `winget install ffmpeg`   |
| Ubuntu  | `sudo apt install ffmpeg` |

Without ffmpeg, the build still works. Sounds then stay as they are, and MP3 files only lose their cover images and tags.

## What it does

- **Elements.** `<audio src="song.wav">` gets Opus, and AAC for browsers that cannot play it. This works in HTML, React, Vue and Svelte.
- **Scripts.** A sound for Howler, Phaser, PixiJS or `decodeAudioData()` becomes one file, in a format that all of your browsers play.
- **Listens first.** Speech gets half the data of music. Two channels with the same sound become one.
- **Mixes surround sound.** 5.1, 7.1 and other layouts become stereo, as in a browser with two speakers.
- **Loses nothing twice.** An MP3 file is only replaced when the new one is much smaller.
- **Keeps the timing.** New sounds start and end where the originals do, also in Safari.
- **Finds loops.** Music that a script repeats [has no gap](docs/how-it-works.md#loops), so it does not need a WAV file any more.
- **If you want,** it makes all sounds equally loud, or removes silence at both ends.
- **Many sounds in one file.** Import a folder as a [sound sprite](#many-sounds-in-one-file).

`vite dev` uses the original files, and only creates sound sprites.

## How large is a minute?

| Sound           | WAV     | Opus   | AAC    |
| --------------- | ------- | ------ | ------ |
| Music in stereo | 10.6 MB | 720 kB | 1.0 MB |
| Music in mono   | 5.3 MB  | 480 kB | 670 kB |
| Speech in mono  | 5.3 MB  | 240 kB | 340 kB |

These are the default bitrates. Quiet or simple sounds need less.

To hear the difference, run `node playground/listen.mjs your-song.wav` in this repository. It writes a page that changes between the original, Opus and AAC while a sound plays.

## Settings for some sounds

```ts
import squeezeAudio from '@squeezekit/vite-plugin-squeeze-audio'

squeezeAudio({
  loudness: -16,
  sounds: {
    '**/voice/*': { kind: 'speech', trim: true },
    '**/theme.wav': { bitrate: 128 },
  },
})
```

## Many sounds in one file

Some pages and games have many short sounds. You can import a folder of them as one file, for Howler, Phaser or Web Audio:

```ts
import { Howl } from 'howler'
import effects from './sounds/effects?sprite'

const sounds = new Howl(effects)
sounds.play('jump')
```

This saves requests. In our test with 100 sounds and HTTP/1.1, all of them were ready after 0.7 seconds, and without a sprite after 1.3. With HTTP/2, there was almost no difference. [Examples, and when a sprite helps](docs/sprites.md)

## Documentation

- [All options](docs/options.md)
- [Sound sprites](docs/sprites.md)
- [How it works, and its limits](docs/how-it-works.md)
- [Changelog](CHANGELOG.md)

### For AI assistants

The package contains a skill that teaches your coding assistant to set up and configure the plugin. Run this once after you install the package:

```bash
npx skills sync --include @squeezekit/vite-plugin-squeeze-audio
```

There is also an [llms.txt](llms.txt) with a short summary and links to all documentation.

## Roadmap

Everything that was planned here is done. If you need something else, please [open an issue](https://github.com/squeezekit/vite-plugin-squeeze-audio/issues).

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

The source code is public under the [Business Source License 1.1](LICENSE):

- **Free** for you and for companies with up to US $500,000 a year and up to 50 people.
- **Larger companies** need a [license](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md#prices), from US $49 a month. The [bundle](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md#prices) with all SqueezeKit packages costs as much as two of them.
- You cannot offer the plugin, or a copy of it, as a competing product.
- Each version changes to the MIT license four years after its release.

[The license in simple words](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md).
