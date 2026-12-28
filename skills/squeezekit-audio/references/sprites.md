# Sound sprites

A sound sprite is one file with many short sounds. Your page or game downloads it once, and plays a part of it for each sound. The plugin creates it from a folder:

```ts
import effects from './sounds/effects?sprite'
```

You keep your single files. When you add, change or remove a sound, the sprite follows, also in `vite dev`. Nothing changes for folders that you do not import with `?sprite`.

A sprite does not always make a page faster. [When it helps](#when-it-helps) has the numbers.

The import has the names and places of all sounds:

```js
{
  src: ['/assets/effects-Cj3aPna1.m4a'],
  format: ['m4a'],
  // Milliseconds: start, length, and `true` for a sound that always repeats
  sprite: { jump: [80, 220], rain: [640, 1100, true], 'ui/click': [2000, 80] },
  // Seconds
  spritemap: {
    jump: { start: 0.08, end: 0.3, loop: false },
    rain: { start: 0.64, end: 1.74, loop: true },
    'ui/click': { start: 2, end: 2.08, loop: false },
  },
}
```

The name of a sound is its path in the folder without the extension.

## TypeScript

Add this line to `src/vite-env.d.ts`, or to any other `.d.ts` file of your project:

```ts
/// <reference types="@squeezekit/vite-plugin-squeeze-audio/client" />
```

## Howler

```ts
import { Howl } from 'howler'
import effects from './sounds/effects?sprite'

const sounds = new Howl(effects)
sounds.play('jump')
```

## Phaser

```ts
import { Scene } from 'phaser'
import effects from './sounds/effects?sprite'

export class Level extends Scene {
  preload() {
    // Phaser accepts an object here, but its types only know the URL of a file.
    this.load.audioSprite('effects', effects as never, effects.src)
  }

  create() {
    this.sound.playAudioSprite('effects', 'jump')
  }
}
```

## Web Audio

```ts
import effects from './sounds/effects?sprite'

const context = new AudioContext()
const response = await fetch(effects.src[0]!)
const buffer = await context.decodeAudioData(await response.arrayBuffer())

export function play(name: string): AudioBufferSourceNode {
  const { start, end, loop } = effects.spritemap[name]!
  const source = new AudioBufferSourceNode(context, { buffer, loop, loopStart: start, loopEnd: end })
  source.connect(context.destination)
  if (loop) source.start(0, start)
  else source.start(0, start, end - start)
  return source
}
```

## Other libraries

Most of them want the same numbers, in seconds or in milliseconds. PixiJS Sound takes `spritemap`: `Sound.from({ url: effects.src[0], sprites: effects.spritemap })`.

We played sprites with Phaser 4 and Web Audio. For Howler and PixiJS Sound, we only compared the numbers with their code.

## What the plugin does

- **Every sound is encoded alone.** Then all of them are put together without encoding them again. So a sound in a sprite sounds like its single file, and a loud one does not change a quiet one next to it. Your [settings](options.md#sounds) for single sounds count here too.
- **The places are exact.** Each sound starts where the import says, to the sample or to one or two samples. We compared them with the originals in Edge and in a web view of macOS, which works like Safari. We have not tested Firefox.
- **There is silence between the sounds,** at least 250 ms. An `<audio>` element does not stop exactly: we measured up to 123 ms.
- **There is one file,** in a format that all browsers in [`build.target`](options.md#formats) play. That is AAC with the default target of Vite.
- **Folders inside of the folder** belong to it. A sound in `ui/click.wav` is called `ui/click`.
- **Files that only differ in the extension** are one sound, such as `jump.wav` and `jump.mp3`. The plugin takes WAV, AIFF or FLAC, or else the largest file.
- **[`include`](options.md#include) and [`exclude`](options.md#exclude)** also count here. Sounds that they keep out are not in the sprite.

The order of the files and your computer make no difference. The same sounds give the same file.

## Loops

A sprite can have [loops](how-it-works.md#loops). They repeat without a gap when a script plays them. The plugin puts their end in front of them and their start behind them, where nobody hears it.

`loop` is only `true` when the options say it, because libraries then repeat the sound until you stop it:

```ts
import squeezeAudio from '@squeezekit/vite-plugin-squeeze-audio'

squeezeAudio({
  sounds: { '**/rain.wav': { loop: true } },
})
```

The plugin also finds loops by listening, but many short effects only look like one. It prepares them, and you decide in your code whether they repeat.

## What does not belong into a sprite

- **Music.** No sound can play before the whole file is there, and all of it is in memory as long as you use one of its sounds. The build warns about sounds with more than 30 seconds. Import them alone.
- **Sounds that you rarely need.** Create one folder for sounds that belong together, such as one for each level.
- **One stereo sound among many in mono.** The sprite then needs twice the memory. `report: 'verbose'` shows this. [`mono: true`](options.md#sounds) for that sound helps.

A sound that cannot be read, or with channels for unknown speakers, stops the build. With [`onError: 'warn'`](options.md#onerror), it is left out.

## When it helps

We measured how long it takes until all sounds are decoded in Edge, with sounds of 0.6 seconds on average. The single files were made by the same plugin, and the networks were simulated.

|                                      | 30 files | Sprite | 100 files | Sprite |
| ------------------------------------ | -------- | ------ | --------- | ------ |
| Requests                             | 30       | 1      | 100       | 1      |
| Size as AAC                          | 262 kB   | 242 kB | 791 kB    | 734 kB |
| Size as Opus                         | 198 kB   | 195 kB | 610 kB    | 604 kB |
| HTTP/2 with 10 Mbit/s, 60 ms         | 0.29 s   | 0.27 s | 0.74 s    | 0.69 s |
| HTTP/2 with 1.6 Mbit/s, 150 ms       | 1.49 s   | 1.38 s | 4.19 s    | 3.88 s |
| **HTTP/1.1** with 10 Mbit/s, 60 ms   | 0.43 s   | 0.28 s | 1.30 s    | 0.69 s |
| **HTTP/1.1** with 1.6 Mbit/s, 150 ms | 1.56 s   | 1.38 s | 4.42 s    | 3.87 s |

The times are for AAC.

- **It helps most with HTTP/1.1,** because a browser only loads six files at once there. Look at the protocol in the network tab of your browser.
- **With HTTP/2, it changes little.** AAC was up to 10% faster. Opus was up to 60 ms slower, because a browser decodes one long file on one processor core. Single files are just as good then.
- **It saves requests.** This matters when your host counts them, or limits them.
- **All sounds are ready at the same time.** With single files, the first ones can play earlier.
- **One change, one new file.** After an update, visitors download the whole sprite again, and not only the sound that changed.
- **It needs more memory.** The silence takes about 50 kB for each sound in mono.

With 130 short sounds of macOS, the sprite was 11% smaller in AAC, and equally large in Opus.

## What to know

**Without ffmpeg.** The import still works. The browser then loads the single files, and puts them together itself. This needs more data and time, so install ffmpeg where you build. It uses `await` outside of a function, so libraries in the formats `iife` and `cjs` need ffmpeg. A strict Content Security Policy has to allow `blob:` in `media-src` and `connect-src`.

**Dev.** The sprite is created when a page asks for it. This took up to 5 seconds for 100 sounds, and later only new ones are encoded.

**Servers.** Server rendering gets the same URL and the same places as the browser.

**`SQUEEZEKIT_AUDIO_DISABLE`.** Sprites still work, because your code needs them.

**Loops in Opus.** Use `new AudioContext({ sampleRate: 48000 })` for them, as [with single files](how-it-works.md#loops).
