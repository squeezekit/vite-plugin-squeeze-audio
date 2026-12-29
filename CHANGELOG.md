# Changelog

This project follows [Semantic Versioning](https://semver.org).

## Unreleased

- On Windows, the message about a missing ffmpeg counted some sounds twice

## 0.4.0

- Puts all sounds of a folder into one file, with `import effects from './sounds/effects?sprite'`. The import has the places of the sounds for Howler, Phaser and Web Audio, and it also works in `vite dev`
- Loops repeat without a gap when a script plays them. The plugin finds them by listening, and the new option `loop` sets it. Their files get new names once
- `trim` does not cut loops any more, and also no sounds in `<audio loop>`
- Turns surround sound such as 5.1 and 7.1 into stereo, with the mix that Web Audio uses. It gets quieter when it would be too loud. `exclude` files that have to keep all channels
- A file with ambisonics does not stop the build any more
- Measures sounds correctly when their title contains the word "data"
- Works better with Nuxt: finds sounds in `public/`, encodes each sound once instead of twice, and does not make browsers load all formats of a sound early

## 0.3.0

The first version. It starts with 0.3.0, because all SqueezeKit packages start with the same number.

- Writes Opus and AAC for `<audio>` elements in HTML, React, Vue and Svelte, and for sounds that scripts load
- Uses half the data for speech, and one channel when both are the same
- Can make all sounds equally loud, and remove silence
- Removes cover images and tags from MP3 files, also without ffmpeg
