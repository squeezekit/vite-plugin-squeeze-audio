import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { findFfmpeg, type Ffmpeg } from '@squeezekit/core/ffmpeg'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { analyze } from '../src/analyze.ts'
import { planJob } from '../src/context.ts'
import { FORMATS, encode } from '../src/encode.ts'
import { resolveOptions, type AudioFormat, type AudioOptions, type Settings } from '../src/options.ts'
import { decode, project, type Decoded } from './helpers.ts'
import { join, music, noise, silence, tone, wav, type Channel } from './sounds.ts'

let program: Ffmpeg
let root: string

beforeAll(async () => {
  root = await project({ 'package.json': '{}' })
  program = (await findFfmpeg({ root }))!
})

const settingsOf = (options: AudioOptions): Settings => ({ kind: undefined, ...resolveOptions(options, {}) })

interface Result extends Decoded {
  bytes: Buffer
  /** Bits per second. */
  bitrate: number
}

async function run(
  channels: Channel[],
  format: AudioFormat,
  options: AudioOptions = {},
  rate?: number,
): Promise<Result> {
  const file = path.join(root, `${Math.random().toString(36).slice(2)}.wav`)
  await writeFile(file, wav(channels, rate))
  const { job } = planJob(await analyze(program, file), settingsOf(options), format)
  const bytes = await encode(program, file, job)
  const sound = await decode(bytes, FORMATS[format].extension)
  const seconds = sound.channels[0]!.length / sound.rate
  return { ...sound, bytes, bitrate: (bytes.length * 8) / seconds }
}

/** How many samples `b` is behind `a`. Noise at the start makes this exact. */
function shift(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let [best, score] = [0, -Infinity]
  for (let offset = -1500; offset <= 1500; offset++) {
    let sum = 0
    for (let i = 1500; i < 9000; i++) sum += a[i]! * b[i + offset]!
    if (sum > score) [best, score] = [offset, sum]
  }
  return best
}

const level = (samples: Float32Array): number =>
  Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)

describe.each(['opus', 'aac'] as const)('%s', (format) => {
  it.each([22_050, 44_100, 48_000])(
    'keeps the length and the start with %i samples per second',
    async (rate) => {
      const sound = noise(1, rate)
      const { channels, rate: own } = await run([sound], format, { loop: false }, rate)
      expect(channels).toHaveLength(1)
      // Opus always has 48,000 samples per second.
      expect(own).toBe(format === 'opus' ? 48_000 : rate)
      expect(Math.abs(channels[0]!.length - own)).toBeLessThanOrEqual(1)
      if (own === rate) expect(Math.abs(shift(sound, channels[0]!))).toBeLessThanOrEqual(1)
    },
  )

  it('uses less data for one channel, and for speech', async () => {
    const [left, right] = [noise(4), noise(4).toReversed()]
    const stereo = await run([left, right], format)
    const same = await run([left, left], format)
    expect([stereo.channels.length, same.channels.length]).toEqual([2, 1])
    expect(same.bitrate / stereo.bitrate).toBeLessThan(0.85)
    const file = path.join(root, `${format}.wav`)
    await writeFile(file, wav([left, right]))
    const analysis = await analyze(program, file)
    const rateOf = (kind: 'speech' | 'music') =>
      planJob(analysis, { ...settingsOf({}), kind }, format).job.bitrate
    expect(rateOf('speech')).toBe(rateOf('music') / 2)
  })

  it('always gives the same bytes', async () => {
    const [one, two] = await Promise.all([run([music(1)], format), run([music(1)], format)])
    expect(one.bytes.equals(two.bytes)).toBe(true)
  })

  it('removes silence, and leaves a little of it', async () => {
    const { channels, rate } = await run([join(silence(0.5), tone(1), silence(0.7))], format, { trim: true })
    expect(channels[0]!.length / rate).toBeCloseTo(1.055, 2)
  })

  it('makes sounds louder, but not too loud', async () => {
    const quiet = await run([tone(2, 0.05)], format, { loudness: -20 })
    // A tone with 0.05 has about -26 LUFS on two speakers.
    expect(level(quiet.channels[0]!) / level(Float32Array.from(tone(2, 0.05)))).toBeCloseTo(2, 0)
    const peaks = join(tone(2, 0.02), tone(0.01, 0.8), tone(2, 0.02))
    const { channels } = await run([peaks], format, { loudness: -10 })
    expect(channels[0]!.reduce((most, value) => Math.max(most, Math.abs(value)), 0)).toBeLessThan(1)
  })
})

describe('planJob', () => {
  const analysis = {
    channels: 2,
    rate: 44_100,
    frames: 44_100,
    peak: 0.5,
    loudness: -20,
    start: 0,
    end: 44_100,
    same: false,
    mixed: 0.9,
    speech: false,
  }
  const monoOf = (options: AudioOptions, changes = {}) =>
    planJob({ ...analysis, ...changes }, settingsOf(options), 'opus').job.mono

  it('mixes channels only when it is asked to, and nothing is lost', () => {
    expect(monoOf({})).toBe(false)
    expect(monoOf({}, { same: true })).toBe('left')
    expect(monoOf({ mono: false }, { same: true })).toBe(false)
    expect(monoOf({ mono: true })).toBe('mix')
    expect(monoOf({ mono: 'effects' })).toBe('mix')
    expect(monoOf({ mono: 'effects' }, { frames: 44_100 * 6 })).toBe(false)
    expect(monoOf({ mono: 'effects' }, { mixed: 0.5 })).toBe(false)
    expect(monoOf({ mono: true }, { channels: 1 })).toBe(false)
  })

  it('keeps the names of files in the cache for one and two channels', () => {
    const nameOf = (changes = {}) =>
      JSON.stringify(planJob({ ...analysis, ...changes }, settingsOf({}), 'opus').job)
    // These texts are a part of the names. After a change, everybody has to encode all sounds again.
    expect(nameOf()).toBe('{"format":"opus","rate":44100,"mono":false,"gain":0,"bitrate":96}')
    // Without `loudness`, only a mix of more channels gets quieter.
    expect(nameOf({ peak: 1.5 })).toBe(nameOf())
    expect(nameOf({ channels: 1 })).toBe('{"format":"opus","rate":44100,"mono":false,"gain":0,"bitrate":64}')
  })

  it('knows how much data a sound needs', () => {
    const bitrateOf = (options: AudioOptions, changes = {}, format: AudioFormat = 'opus') =>
      Math.round(planJob({ ...analysis, ...changes }, settingsOf(options), format).job.bitrate)
    expect(bitrateOf({})).toBe(96)
    expect(bitrateOf({}, {}, 'aac')).toBe(134)
    expect(bitrateOf({}, { channels: 1 })).toBe(64)
    expect(bitrateOf({}, { channels: 1, speech: true })).toBe(32)
    expect(bitrateOf({}, { channels: 1, speech: true, rate: 22_050 })).toBe(23)
    expect(bitrateOf({}, { channels: 1, rate: 8000 })).toBe(38)
    expect(bitrateOf({ bitrate: { music: 160 } }, { rate: 96_000 })).toBe(160)
  })

  it('stops before a sound distorts', () => {
    const gainOf = (loudness: number) => planJob(analysis, settingsOf({ loudness }), 'opus').job.gain
    expect(gainOf(-23)).toBeCloseTo(-3)
    expect(gainOf(-16)).toBeCloseTo(4)
    expect(gainOf(-8)).toBeCloseTo(20 * Math.log10(10 ** (-1 / 20) / 0.5))
    expect(gainOf(-20.05)).toBe(0)
  })
})
