# How it works

1. **Find sounds.** The plugin sees `wav`, `aiff`, `flac`, `mp3`, `m4a`, `aac`, `ogg`, `opus` and `weba` files in `<audio>` elements, in imports, in `import.meta.glob`, in `new URL('./jump.wav', import.meta.url)` and in `public/`.
2. **Listen.** ffmpeg decodes each sound once. If it has more than two channels, they become stereo first. The plugin measures how loud it is, where silence is, and whether two channels are the same. It also decides if somebody speaks, and if the sound is a loop.
3. **Encode.** ffmpeg writes Opus in a WebM file, and AAC in an M4A file when a browser needs it.
4. **Compare.** A new file has to be smaller. If the original is compressed already, such as MP3, the new file must be at least 20% smaller, because the sound loses a little every time. Otherwise the original stays, and MP3 files only lose their tags.
5. **Write.** The results go to a cache, so the next build is fast.

In `vite dev`, only [sound sprites](sprites.md) are created. Everything else uses the original files.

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

## Loops

Music and noises such as rain can repeat without a gap when a script plays them, for example with Howler, Phaser, three.js or Web Audio:

```js
const source = context.createBufferSource()
source.buffer = await context.decodeAudioData(data)
source.loop = true
```

Two things can go wrong when such a sound becomes Opus or AAC. The new file can have another length, and the waves at the end and at the start may not meet any more. You then hear a click or a short change of the sound. So the plugin does this for loops:

- The new file has exactly the length of the original. If the number of samples per second changes, the length is rounded to a whole sample.
- The encoder also gets the end of the loop before its start, and the start after its end. Players skip these parts. If a loop starts with a beat, such as a drum, there is silence instead, because that sounds better.

The plugin finds loops by listening. There has to be sound at both ends, and the wave must not jump between them. A sound that only looks like a loop also keeps its length, and its start sounds about as good as the rest. The plugin found 262 of 436 loops made for music. Most of the others have silence at one end, so there is nothing that has to fit. Set [`loop`](options.md#loop) when you know it better.

Some things depend on the browser:

- **`<audio loop>` has a gap in every format,** also with WAV. We measured about 0.05 seconds in Edge. In a web view of macOS, it was 0.4 seconds, and 0.6 with Opus. The plugin cannot change that. Howler with `html5: true` uses such an element, too.
- **Browsers change the number of samples per second** when a script decodes a sound and its context has another one. This makes a small error at the ends of every loop, also with WAV. Opus always has 48,000 samples per second, so `new AudioContext({ sampleRate: 48000 })` avoids it. With 44,100, Opus loops can be one sample shorter in Chrome.
- **Sounds that play together,** such as the layers of a song, have to be equally long. Set `loop: true` for all of them, because the plugin may only find some.

We measured this in Edge, which works like Chrome, and in a web view of macOS, which works like Safari. We have not tested loops in Firefox.

## Without ffmpeg

The plugin needs ffmpeg 8 or later. The build never fails because ffmpeg is missing. It prints one warning with the command to install it. Sounds that are in the cache are still used. So a build server needs no ffmpeg when it gets `node_modules/.cache/squeezekit` from another computer.

## What to know

**Memory.** A script that decodes a sound needs 23 MB for one minute of stereo, no matter how small the file is. Mono needs half of it, and 5.1 three times as much. Play long music with an `<audio>` element, which only decodes what it needs.

**Many short sounds.** Import their folder as a [sound sprite](sprites.md) when your host uses HTTP/1.1 or counts requests.

**Timing.** AAC files start with some samples that a player has to skip. Safari always skips 2112 of them, but ffmpeg only writes 1024. The plugin adds the rest, or Safari would cut off the start. When Chrome decodes Opus in a script, half a millisecond is missing at the start. [Loops](#loops) do not have this problem.

**URLs in scripts.** `new Audio('/jump.mp3')` works for files in `public/`, because they keep their name. The plugin cannot change the format of these files without a risk, so it only cleans them. See [`public`](options.md#public).

**Vue.** Vue does not find the file in `<audio src="./song.mp3">` alone. With this plugin it works in a build, but not in dev. Write `<audio><source src="./song.mp3"></audio>`, or import the file.

**Small sounds.** Vite puts files under 4 kB into the script or the page. The plugin leaves them alone, unless `loudness`, `trim` or `mono: true` have to change them.

**More than two channels.** Surround sound such as 5.1 or 7.1 becomes stereo, with the same mix that [Web Audio](https://www.w3.org/TR/webaudio/#down-mix) uses for two speakers. The center and the channels at the sides and in the back go to the left and to the right with 71% of their volume. The channel for low tones (LFE) is left out. In a file with four channels (quad), each gets half of its volume. Web Audio only describes 5.1 and quad, and the plugin mixes other layouts in the same way.

Many channels can be too loud together. The whole sound then gets quieter, but only as much as it needs. `report: 'verbose'` shows how much.

A sound stays as it is when the file does not say for which speakers its channels are. Many WAV files do not say it, and ambisonics have no speakers. Speakers at the ceiling are not supported. If you know the layout, ffmpeg can write it into the file: `ffmpeg -ch_layout 5.1 -i old.wav new.wav`.

Some games use the channels of a file for something else, such as the instruments of a song. [`exclude`](options.md#exclude) these files, and all channels stay.

**Tags.** New files have no title, artist or cover. Some licenses want the name of the artist, so write it on your page.

**URLs with a query.** `song.mp3?x=1` stays as it is, because another plugin may handle it.
