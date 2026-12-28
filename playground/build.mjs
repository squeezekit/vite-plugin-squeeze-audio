// Builds a page with sounds for old and for new browsers, and serves it: `node playground/build.mjs`
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { build, preview } from 'vite'
import squeezeAudio from '../dist/index.js'
import { convert } from '../test/helpers.ts'
import {
  LAYOUTS,
  RATE,
  chord,
  join,
  music,
  noise,
  ringing,
  silence,
  tone,
  voice,
  wav,
} from '../test/sounds.ts'

const root = import.meta.dirname
const file = (...parts) => path.join(root, ...parts)

await Promise.all(['sounds', 'public/originals'].map((dir) => mkdir(file(dir), { recursive: true })))
const song = wav([music(3), music(3, 1.2)])
/** Quiet enough that the plugin does not have to change the volume. */
const parts = (count) =>
  Array.from({ length: count }, (_, i) => music(3, i * 0.8).map((value) => value * (0.2 + i * 0.04)))
const sounds = {
  music: wav([music(3.21), music(3.21, 1.2)]),
  voice: wav([voice(4)]),
  // Other numbers of samples per second.
  high: wav([join(tone(1, 0.3, 500, 96_000), tone(1.5, 0.3, 700, 96_000))], 96_000),
  low: wav([join(tone(1, 0.3, 500, 11_025), tone(1.5, 0.3, 700, 11_025), silence(0.1, 11_025))], 11_025),
  same: wav([music(2.345), music(2.345)]),
  // These are the layouts that Web Audio can mix.
  surround: wav(parts(6), RATE, LAYOUTS['5.1']),
  quad: wav(parts(4), RATE, LAYOUTS.quad),
  // Loops, with as many samples per second as the page uses. Two of them go on evenly.
  chord: wav([chord(150_123, [131, 330, 523, 1568, 4186], 48_000)], 48_000),
  rain: wav([noise(3.1, 48_000), noise(3.2, 48_000).slice(4_800)], 48_000),
  beat: wav([ringing(3 * RATE)]),
}
for (const [name, sound] of Object.entries(sounds)) {
  await writeFile(file('sounds', `${name}.wav`), sound)
  await writeFile(file('public/originals', `${name}.wav`), sound)
}
await writeFile(file('sounds/song.mp3'), await convert(song, 'mp3', '-b:a', '320k'))
await writeFile(file('public/originals/song.wav'), song)

for (const [kind, target] of [
  ['old', undefined],
  ['new', ['chrome120', 'firefox121', 'safari18', 'ios18']],
]) {
  await build({
    root,
    base: './',
    configFile: false,
    logLevel: 'warn',
    build: { outDir: `dist/${kind}`, emptyOutDir: true, assetsInlineLimit: 0, ...(target && { target }) },
    plugins: [squeezeAudio({ cacheDir: 'dist/cache', report: 'verbose', public: false })],
  })
}
const server = await preview({
  root,
  configFile: false,
  appType: 'mpa',
  build: { outDir: 'dist' },
  preview: { port: 4805, host: '127.0.0.1' },
})
const { port } = server.httpServer.address()
for (const kind of ['old', 'new']) console.log(`http://127.0.0.1:${port}/${kind}/`)
