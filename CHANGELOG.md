# Changelog

This project follows [Semantic Versioning](https://semver.org).

## 0.3.0

The first version. It starts with 0.3.0, because all SqueezeKit packages start with the same number.

- Writes Opus and AAC for `<audio>` elements in HTML, React, Vue and Svelte, and for sounds that scripts load
- Uses half the data for speech, and one channel when both are the same
- Can make all sounds equally loud, and remove silence
- Removes cover images and tags from MP3 files, also without ffmpeg
