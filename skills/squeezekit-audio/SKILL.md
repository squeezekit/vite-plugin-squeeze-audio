---
name: squeezekit-audio
description: Set up, configure and debug @squeezekit/vite-plugin-squeeze-audio, a Vite plugin that makes sounds and music smaller at build time with ffmpeg (Opus in WebM, AAC, mono, loudness, trimming, loops, sound sprites). Use it when a project built with Vite or Vite+ has WAV, FLAC, MP3 or other audio files in audio elements, Howler, Phaser, PixiJS Sound, Tone.js or Web Audio, when sounds are large or not equally loud, and when the code mentions @squeezekit/vite-plugin-squeeze-audio or squeezeAudio.
---

# SqueezeKit audio plugin

`@squeezekit/vite-plugin-squeeze-audio` finds sounds in `<audio>` elements and scripts during `vite build`, and replaces them with smaller Opus and AAC files. The source code and the original files stay the same.

## Set it up

1. Check the requirements: Vite 8 or later (or Vite+) and Node.js 26 or later. Do not install it with an older Vite.
2. Install it: `npm install -D @squeezekit/vite-plugin-squeeze-audio`, or the same with the package manager of the project. Tell the user about the license: it is free for people and for companies with up to US $500,000 a year and up to 50 people, and larger companies need a [paid license](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md).
3. Add it to the Vite config, next to the plugins that are already there. The order does not matter.

   ```ts
   import { defineConfig } from 'vite'
   import squeezeAudio from '@squeezekit/vite-plugin-squeeze-audio'

   export default defineConfig({
     plugins: [squeezeAudio()],
   })
   ```

4. Check ffmpeg with `ffmpeg -version`. If it is missing, ask the user to install it: `brew install ffmpeg` on macOS, `winget install ffmpeg` on Windows, `sudo apt install ffmpeg` on Ubuntu. Add it to the build server too.
5. Use the best original, such as WAV or FLAC. Never convert files by hand first.
6. Import sounds in the code: `import jump from './jump.wav'`. Those in `public/` keep their name and format.
7. Run the build and read the summary. Use `report: 'verbose'` to see what happened to each sound.

Start without options. The defaults suit most projects.

## Put many sounds into one file

`import effects from './sounds/effects?sprite'` creates a sound sprite from a folder, also in `vite dev`. [references/sprites.md](references/sprites.md) has examples for Howler, Phaser and Web Audio. Add `/// <reference types="@squeezekit/vite-plugin-squeeze-audio/client" />` to a `.d.ts` file of a project with TypeScript.

Only suggest it when it helps: with many short sounds on a host with HTTP/1.1, or when the host counts requests. With HTTP/2, single files are about as fast. If the project has a sprite that somebody made by hand, ask for the single sounds, and replace the file and its list of times.

## Choose settings

| Goal                                          | Setting                                                                |
| --------------------------------------------- | ---------------------------------------------------------------------- |
| All sounds equally loud                       | `loudness: -16`                                                        |
| No silence at both ends                       | `trim: true`, but not for sounds that have to stay in time with others |
| Better sound for one song                     | `sounds: { '**/theme.wav': { bitrate: 128 } }`                         |
| A podcast with music in the background        | `sounds: { '**/podcast/*': { kind: 'speech' } }`                       |
| Less memory for sound effects                 | `mono: 'effects'`                                                      |
| Smaller files in `public/` with the same name | `public: 'encode'`, then try it in all browsers                        |
| A loop without a gap                          | Nothing, but play it with a script and not with `<audio loop>`         |
| Sounds that play together in time             | `sounds: { '**/layers/*': { loop: true } }`                            |
| Keep more than two channels                   | `exclude` the file. Surround sound becomes stereo without it           |

Read [references/options.md](references/options.md) for every option, its type and default, and the environment variables. Do not guess option names: a wrong one stops the build. [references/how-it-works.md](references/how-it-works.md) explains the limits.

## Common mistakes

- Thinking that a missing ffmpeg is an error. The build prints one warning and goes on.
- Looking for `.webm` files of sounds that scripts load. With the default target of Vite they are AAC, because older versions of Safari cannot play Opus.
- Using `<audio src="./song.mp3">` in Vue. It works in a build with this plugin, but not in dev. Write `<audio><source src="./song.mp3"></audio>`.
- Looking for smaller sounds in `vite dev`. They are only created in a build, except for sound sprites.
- Putting music into a sound sprite. No sound can play before the whole file is there.
- Expecting that a sound in a sprite repeats, because the plugin found that it is a loop. Only `loop: true` in `sounds` does that.
- Letting the plugin mix files whose channels are not for speakers, such as stems of a game. Look for sounds with more than two channels and ask the user, then `exclude` them.
- Expecting that `<audio loop>` has no gap. It has one in every format, also with WAV. Use Web Audio, Howler or the sound system of the game engine.
- Excluding loops, because older versions needed that. Remove these files from `exclude`.
- Converting an MP3 file again to save a few percent. The plugin keeps the original when the new file is not much smaller.

## Check the result

After a build, the summary shows the size before and after. In a browser, play a sound and look at `document.querySelector('audio').currentSrc`.
