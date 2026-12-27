# How it works

1. **Find sounds.** The plugin sees `wav`, `aiff`, `flac`, `mp3`, `m4a`, `aac`, `ogg`, `opus` and `weba` files in `<audio>` elements, in imports, in `import.meta.glob`, in `new URL('./jump.wav', import.meta.url)` and in `public/`.
2. **Listen.** ffmpeg decodes each sound once. The plugin measures how loud it is, where silence is, and whether two channels are the same. It also decides if somebody speaks.
3. **Encode.** ffmpeg writes Opus in a WebM file, and AAC in an M4A file when a browser needs it.
4. **Compare.** A new file has to be smaller. If the original is compressed already, such as MP3, the new file must be at least 20% smaller, because the sound loses a little every time. Otherwise the original stays, and MP3 files only lose their tags.
5. **Write.** The results go to a cache, so the next build is fast.

Nothing changes in `vite dev`.

## Elements and scripts

An element can offer several files, and the browser takes the first one it can play:

```html
<audio controls>
  <source src="/assets/song-Cj3aPna1.webm" type="audio/webm; codecs=opus" />
  <source src="/assets/song-BAxEEHB9.m4a" type="audio/mp4" />
</audio>
```

If you wrote `<source>` elements yourself, the plugin uses the best original of them, which is a WAV or FLAC file if there is one. It replaces this one, and the others stay.

A script only gets one URL. That is why it gets a format that all browsers in `build.target` can play.

| Browser              | Opus in WebM | AAC |
| -------------------- | ------------ | --- |
| Chrome, Edge         | Yes          | Yes |
| Firefox              | Yes          | Yes |
| Safari 17.5 or later | Yes          | Yes |
| Older Safari         | No           | Yes |

Firefox uses the AAC decoder of the system, which some Linux systems do not have.

## Speech and music

Speech stays clear with half the data. The plugin looks at how the pitch moves, how often there are breaks, and where noisy sounds such as "s" are. It is strict, because music would sound bad as speech: of 823 songs, loops and ringtones, it took none for speech. It found 34 of 41 voices, which were all made by a computer. The others only get more data than they need.

Set `kind` in [`sounds`](options.md#sounds) when you know it better, for example for a podcast with music in the background.

## Without ffmpeg

The plugin needs ffmpeg 8 or later. The build never fails because ffmpeg is missing. It prints one warning with the command to install it. Sounds that are in the cache are still used. So a build server needs no ffmpeg when it gets `node_modules/.cache/squeezekit` from another computer.

## What to know

**Memory.** A script that decodes a sound needs 23 MB for one minute of stereo, no matter how small the file is. Mono needs half of it. Play long music with an `<audio>` element, which only decodes what it needs.

**Loops.** Opus and AAC files can have a gap of some milliseconds when they start again. For music that has to repeat without a gap, use a WAV or FLAC file and [`exclude`](options.md#exclude) it.

**Timing.** AAC files start with some samples that a player has to skip. Safari always skips 2112 of them, but ffmpeg only writes 1024. The plugin adds the rest, or Safari would cut off the start. Opus files start up to half a millisecond earlier when Chrome decodes them in a script.

**URLs in scripts.** `new Audio('/jump.mp3')` works for files in `public/`, because they keep their name. The plugin cannot change the format of these files without a risk, so it only cleans them. See [`public`](options.md#public).

**Vue.** Vue does not find the file in `<audio src="./song.mp3">` alone. With this plugin it works in a build, but not in dev. Write `<audio><source src="./song.mp3"></audio>`, or import the file.

**Small sounds.** Vite puts files under 4 kB into the script or the page. The plugin leaves them alone, unless `loudness`, `trim` or `mono: true` have to change them.

**More than two channels.** Such sounds stay as they are.

**Tags.** New files have no title, artist or cover. Some licenses want the name of the artist, so write it on your page.

**URLs with a query.** `song.mp3?x=1` stays as it is, because another plugin may handle it.
