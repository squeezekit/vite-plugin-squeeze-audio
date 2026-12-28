import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { findFfmpeg } from '@squeezekit/core/ffmpeg'
import { expect, it } from 'vite-plus/test'
import { encode } from '../src/encode.ts'
import { SOUND_FILE, measureSound, trySound } from '../src/tools.ts'
import { convert, project } from './helpers.ts'
import { LAYOUTS, RATE, music, wav } from './sounds.ts'

it('knows how long new files play', async () => {
  const root = await project({ 'package.json': '{}', 'a.wav': wav([music(2)]) })
  const ffmpeg = (await findFfmpeg({ root }))!
  const job = { rate: 44_100, mono: false, part: undefined, gain: 0, bitrate: 64 } as const
  for (const [format, extension] of [
    ['aac', 'm4a'],
    ['opus', 'webm'],
  ] as const) {
    const file = path.join(root, `a.${extension}`)
    await writeFile(file, await encode(ffmpeg, path.join(root, 'a.wav'), { ...job, format }))
    expect((await measureSound(file))!.seconds).toBeCloseTo(2, format === 'aac' ? 4 : 1)
  }
})

it('knows the memory of a decoded sound', async () => {
  const root = await project({ 'package.json': '{}' })
  const sound = wav([music(2), music(2, 1)])
  for (const [extension, codec] of [
    ['wav'],
    ['mp3'],
    ['m4a'],
    ['webm', 'libopus'],
    ['ogg', 'libopus'],
    ['flac'],
  ] as const) {
    const file = path.join(root, `a.${extension}`)
    await writeFile(file, await convert(sound, extension, ...(codec ? ['-c:a', codec] : [])))
    const { seconds, channels, memory } = (await measureSound(file))!
    expect(channels, extension).toBe(2)
    expect(Math.abs(seconds - 2), extension).toBeLessThan(0.08)
    expect(Math.abs(memory / (2 * 2 * 48_000 * 4) - 1), extension).toBeLessThan(0.04)
    // Files in the output that this plugin made have to match as well.
    if (extension !== 'webm') expect(SOUND_FILE.test(file)).toBe(true)
  }
  await writeFile(path.join(root, 'b.wav'), 'nothing')
  expect(await measureSound(path.join(root, 'b.wav'))).toBeUndefined()
})

it('knows how small more than two channels get', async () => {
  const channels = [0, 1, 2, 3, 4, 5].map((phase) => music(2, phase))
  const root = await project({
    'package.json': '{}',
    'known.wav': wav(channels, RATE, LAYOUTS['5.1']),
    'unknown.wav': wav(channels),
  })
  const ffmpeg = (await findFfmpeg({ root }))!
  const bytes = (await trySound(ffmpeg, path.join(root, 'known.wav')))!
  // Two seconds of stereo with about 96 kilobits per second.
  expect(bytes).toBeGreaterThan(12_000)
  expect(bytes).toBeLessThan(36_000)
  expect(await trySound(ffmpeg, path.join(root, 'unknown.wav'))).toBeUndefined()
})
