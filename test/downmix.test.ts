import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { findFfmpeg, type Ffmpeg } from '@squeezekit/core/ffmpeg'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { analyze } from '../src/analyze.ts'
import { planJob } from '../src/context.ts'
import { downmixOf, mixDown } from '../src/downmix.ts'
import { FORMATS, encode } from '../src/encode.ts'
import { resolveOptions, type AudioFormat, type AudioOptions } from '../src/options.ts'
import { convert, decode, ffmpeg, project } from './helpers.ts'
import { LAYOUTS, RATE, join, music, silence, tone, voice, wav, type Channel } from './sounds.ts'

let program: Ffmpeg
let root: string

beforeAll(async () => {
  root = await project({ 'package.json': '{}' })
  program = (await findFfmpeg({ root }))!
})

const half = Math.SQRT1_2

/** How much of each channel has to be on the left and on the right. */
const EXPECTED: [keyof typeof LAYOUTS, left: number[], right: number[]][] = [
  ['2.1', [1, 0, 0], [0, 1, 0]],
  ['3.0', [1, 0, half], [0, 1, half]],
  ['3.0(back)', [1, 0, 0.5], [0, 1, 0.5]],
  ['4.0', [1, 0, half, 0.5], [0, 1, half, 0.5]],
  ['quad', [0.5, 0, 0.5, 0], [0, 0.5, 0, 0.5]],
  ['quad(side)', [0.5, 0, 0.5, 0], [0, 0.5, 0, 0.5]],
  ['5.0', [1, 0, half, half, 0], [0, 1, half, 0, half]],
  ['5.0(side)', [1, 0, half, half, 0], [0, 1, half, 0, half]],
  ['5.1', [1, 0, half, 0, half, 0], [0, 1, half, 0, 0, half]],
  ['5.1(side)', [1, 0, half, 0, half, 0], [0, 1, half, 0, 0, half]],
  // The back center comes before the sides.
  ['6.1', [1, 0, half, 0, 0.5, half, 0], [0, 1, half, 0, 0.5, 0, half]],
  ['7.1', [1, 0, half, 0, half, 0, half, 0], [0, 1, half, 0, 0, half, 0, half]],
  ['7.1(wide)', [1, 0, half, 0, half, 0, 1, 0], [0, 1, half, 0, 0, half, 0, 1]],
]

const SECONDS = 2
/** Every channel has its own tone, so the mix shows how much of each is in it. */
const frequencyOf = (channel: number): number => 300 + 200 * channel
const tones = (count: number, volume: number): Channel[] =>
  Array.from({ length: count }, (_, channel) => tone(SECONDS, volume, frequencyOf(channel)))

/** How loud one frequency is, where 1 is a tone with the volume 1. The first and last 0.5 seconds do not count. */
function volumeOf(samples: ArrayLike<number>, frequency: number, rate: number): number {
  const [from, length] = [Math.round(rate / 2), rate]
  let [a, b] = [0, 0]
  for (let i = 0; i < length; i++) {
    const angle = (2 * Math.PI * frequency * i) / rate
    a += samples[from + i]! * Math.cos(angle)
    b += samples[from + i]! * Math.sin(angle)
  }
  return (2 * Math.hypot(a, b)) / length
}

const peakOf = (samples: ArrayLike<number>): number =>
  Array.from(samples).reduce((most, value) => Math.max(most, Math.abs(value)), 0)

async function save(sound: Buffer): Promise<string> {
  const file = path.join(root, `${Math.random().toString(36).slice(2)}.wav`)
  await writeFile(file, sound)
  return file
}

async function run(file: string, format: AudioFormat, options: AudioOptions = {}) {
  const analysis = await analyze(program, file)
  const { job, kind } = planJob(analysis, { kind: undefined, ...resolveOptions(options, {}) }, format)
  return { ...(await decode(await encode(program, file, job), FORMATS[format].extension)), job, kind }
}

/** 5.1 with something in some of its channels. */
const surround = (channels: { [index: number]: Channel }, seconds = SECONDS): Buffer =>
  wav(
    Array.from({ length: 6 }, (_, i) => channels[i] ?? silence(seconds)),
    RATE,
    LAYOUTS['5.1'],
  )

describe.each(['opus', 'aac'] as const)('%s', (format) => {
  it.each(EXPECTED)('has every speaker of %s where a browser plays it', async (name, left, right) => {
    const volume = 0.1
    const file = await save(wav(tones(left.length, volume), RATE, LAYOUTS[name]))
    const { channels, rate, job } = await run(file, format)
    expect(channels).toHaveLength(2)
    expect(job.gain).toBe(0)
    for (const [side, expected] of [left, right].entries()) {
      for (const [channel, weight] of expected.entries()) {
        const real = volumeOf(channels[side]!, frequencyOf(channel), rate) / volume
        expect(Math.abs(real - weight), `channel ${channel} on side ${side}`).toBeLessThan(0.02)
      }
    }
  })

  it('makes a mix quieter that would be too loud, and keeps its balance', async () => {
    const volume = 0.9
    const { channels, rate, job } = await run(await save(wav(tones(6, volume), RATE, LAYOUTS['5.1'])), format)
    // The three tones on each side are almost at their highest point together: 0.9 * (1 + 2 * 0.7071).
    expect(job.gain).toBeLessThan(-7)
    expect(job.gain).toBeGreaterThan(20 * Math.log10(10 ** (-1 / 20) / (volume * (1 + 2 * half))) - 0.01)
    const gain = 10 ** (job.gain / 20)
    const [left] = channels
    for (const [channel, weight] of [1, 0, half, 0, half, 0].entries()) {
      const real = volumeOf(left!, frequencyOf(channel), rate) / volume / gain
      expect(Math.abs(real - weight), `channel ${channel}`).toBeLessThan(0.02)
    }
    expect(peakOf(left!)).toBeGreaterThan(0.85)
    expect(peakOf(left!)).toBeLessThan(0.95)
    // A sound that was cut off has tones that nobody played.
    for (const other of [100, 500, 1500, 2100]) expect(volumeOf(left!, other, rate)).toBeLessThan(0.003)
  })

  it('works together with the other options', async () => {
    const sound = (volume: number): Channel => join(silence(0.5), tone(2, volume), silence(0.7))
    // The low tones start first, but nobody hears them.
    const file = await save(
      wav(
        [sound(0.02), silence(3.2), sound(0.02), tone(3.2, 0.5, 50), silence(3.2), silence(3.2)],
        RATE,
        LAYOUTS['5.1'],
      ),
    )
    const { channels, rate, job } = await run(file, format, { loudness: -20, trim: true, mono: true })
    expect(job.mono).toBe('mix')
    expect(channels).toHaveLength(1)
    expect(channels[0]!.length / rate).toBeCloseTo(2.055, 2)
    // Left has 1.7071 parts, and right has 0.7071.
    const before = 0.02 * ((1 + half + half) / 2)
    const after = volumeOf(channels[0]!, 440, rate)
    expect(20 * Math.log10(after / before)).toBeCloseTo(job.gain, 1)
    expect(volumeOf(channels[0]!, 50, rate)).toBeLessThan(0.001)
  })
})

describe('analyze', () => {
  it('measures the mix, and not the channels', async () => {
    const parts = [music(4), music(4, 1.2), music(4, 2), tone(4, 0.9, 40), music(4, 3), music(4, 4)]
    const mix = [
      [0, 4],
      [1, 5],
    ].map(([front, back]) =>
      parts[front!]!.map((value, i) => value + half * (parts[2]![i]! + parts[back!]![i]!)),
    )
    const quiet = (channels: Channel[]): Channel[] => channels.map((channel) => channel.map((v) => v * 0.4))
    const real = await analyze(program, await save(wav(quiet(parts), RATE, LAYOUTS['5.1(side)'])))
    const expected = await analyze(program, await save(wav(quiet(mix))))
    expect(real.channels).toBe(6)
    expect(real.peak).toBeCloseTo(expected.peak, 3)
    expect(real.loudness).toBeCloseTo(expected.loudness!, 2)
    expect(real.mixed).toBeCloseTo(expected.mixed, 3)
    expect([real.same, real.speech]).toEqual([expected.same, expected.speech])
  })

  it('knows a peak that is too loud', async () => {
    const loud = tone(1, 0.8)
    const { peak } = await analyze(program, await save(surround({ 0: loud, 2: loud, 4: loud }, 1)))
    expect(peak).toBeCloseTo(0.8 * (1 + 2 * half), 3)
  })

  it('does not take a title for samples', async () => {
    const sound = await convert(surround({ 0: tone(1), 1: tone(1) }, 1), 'wav', '-metadata', 'title=My data')
    expect(sound.indexOf('My data')).toBeGreaterThan(0)
    const analysis = await analyze(program, await save(sound))
    expect(analysis).toMatchObject({ channels: 6, frames: RATE, same: true })
    expect(analysis.peak).toBeCloseTo(0.4, 3)
  })

  it('finds silence, and channels that are the same, in the mix', async () => {
    const center = join(silence(0.5), tone(1), silence(0.5))
    const analysis = await analyze(program, await save(surround({ 2: center, 3: tone(2, 0.5, 40) })))
    expect(analysis.same).toBe(true)
    expect(analysis.start).toBeGreaterThanOrEqual(22_050)
    expect(analysis.start).toBeLessThan(22_060)
    expect(analysis.end).toBeLessThanOrEqual(66_150)
    const against = await analyze(
      program,
      await save(surround({ 0: tone(1), 1: tone(1).map((value) => -value) }, 1)),
    )
    expect(against.mixed).toBeLessThan(0.01)
  })

  it('hears a voice from the center', async () => {
    const file = await save(surround({ 2: voice(8), 3: tone(8, 0.8, 60) }, 8))
    expect(await analyze(program, file)).toMatchObject({ same: true, speech: true })
    const { job, kind } = await run(file, 'opus')
    expect([kind, job.mono, job.bitrate]).toEqual(['speech', 'left', 32])
  })

  it('does not guess what channels are for', async () => {
    const [four, six, two] = [4, 6, 2].map((count) => tones(count, 0.1))
    expect((await analyze(program, await save(wav(four!)))).downmix).toBe(false)
    expect((await analyze(program, await save(wav(six!)))).downmix).toBe(false)
    const ceiling = wav(tones(8, 0.1), RATE, LAYOUTS['5.1.2'])
    expect((await analyze(program, await save(ceiling))).downmix).toBe(false)
    expect(await analyze(program, await save(wav(two!)))).not.toHaveProperty('downmix')
  })

  it('does not stop at ambisonics', async () => {
    const quad = await save(wav(tones(4, 0.1), RATE, LAYOUTS.quad))
    const file = path.join(root, 'ambisonics.ogg')
    ffmpeg(['-i', quad, '-c:a', 'libopus', '-mapping_family', '2', '-y', file])
    expect(await analyze(program, file)).toMatchObject({ channels: 4, downmix: false })
  })
})

describe('downmixOf', () => {
  it.each([
    ['nothing', 0],
    ['no speakers in the front', 0x3c],
    ['only one speaker in the back', 0x1f],
    ['only one speaker next to the center', 0x7f],
    ['speakers at the ceiling', LAYOUTS['5.1.2']],
    ['a bit that no speaker has', 0x80000003],
  ])('does not know %s', (_, speakers) => {
    expect(downmixOf(speakers)).toBeUndefined()
  })

  it('mixes all frames', () => {
    const samples = Float32Array.of(0.1, 0.2, 0.4, 0.3, -0.2, -0.4)
    const mix = mixDown(samples, downmixOf(LAYOUTS['3.0'])!)
    const expected = [0.1 + 0.4 * half, 0.2 + 0.4 * half, 0.3 - 0.4 * half, -0.2 - 0.4 * half]
    expect(mix).toHaveLength(4)
    for (const [i, value] of expected.entries()) expect(mix[i]).toBeCloseTo(value, 6)
  })
})
