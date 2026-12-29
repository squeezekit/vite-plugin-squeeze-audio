import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { findFfmpeg, type Ffmpeg } from '@squeezekit/core/ffmpeg'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { analyze } from '../src/analyze.ts'
import { planJob } from '../src/context.ts'
import { FORMATS, encode } from '../src/encode.ts'
import { Ends, type Seam } from '../src/loop.ts'
import { resolveOptions, type AudioFormat, type AudioOptions } from '../src/options.ts'
import { measureSound } from '../src/tools.ts'
import { packetsOf } from '../src/webm.ts'
import { decode, ffmpeg, project, type Decoded } from './helpers.ts'
import {
  LAYOUTS,
  RATE,
  chord,
  drum,
  join,
  music,
  noise,
  ringing,
  silence,
  tone,
  voice,
  wav,
  type Channel,
} from './sounds.ts'

let program: Ffmpeg
let root: string

beforeAll(async () => {
  root = await project({ 'package.json': '{}' })
  program = (await findFfmpeg({ root }))!
})

async function save(channels: Channel[], rate?: number, speakers?: number): Promise<string> {
  const file = path.join(root, `${Math.random().toString(36).slice(2)}.wav`)
  await writeFile(file, wav(channels, rate, speakers))
  return file
}

interface Result extends Decoded {
  bytes: Buffer
  /** The new file, with the extension of its format. */
  file: string
}

async function run(sound: string, format: AudioFormat, options: AudioOptions = {}): Promise<Result> {
  const settings = { kind: undefined, ...resolveOptions(options, {}) }
  const { job } = planJob(await analyze(program, sound), settings, format)
  const bytes = await encode(program, sound, job)
  const { extension } = FORMATS[format]
  const file = `${sound}.${extension}`
  await writeFile(file, bytes)
  return { ...(await decode(bytes, extension)), bytes, file }
}

/** How far `b` is from `a` in 5 ms at some place, in decibels. A loop goes on after its end. */
function errorAt(a: ArrayLike<number>, b: ArrayLike<number>, at: number): number {
  let sum = 0
  for (let i = at; i < at + 240; i++) sum += (a[i % a.length]! - b[i % b.length]!) ** 2
  return 10 * Math.log10(sum / 240)
}

/** Listens to a sound in pieces. */
function seamOf(sound: Channel, size = sound.length): Seam {
  const ends = new Ends(1, RATE)
  for (let i = 0; i < sound.length; i += size) ends.push(Float32Array.from(sound.subarray(i, i + size)))
  return ends.finish()
}

describe('Ends', () => {
  it.each<[string, Seam, () => Channel]>([
    ['a chord with whole waves', 'even', () => chord(RATE, [220, 277, 330])],
    ['noise', 'even', () => noise(1)],
    ['a melody that rings over its end', 'beat', () => ringing(2 * RATE)],
    ['a melody with a drum at the start', 'beat', () => drum(2 * RATE)],
    ['a wave that is cut off', 'none', () => tone(1.0007)],
    ['a melody that is silent at the end', 'none', () => join(music(1), silence(0.2))],
    ['silence in front', 'none', () => join(silence(0.02), chord(RATE, [220]))],
    ['a sound that fades out', 'none', () => noise(1).map((v, i) => v * (1 - i / RATE) ** 3)],
    ['silence', 'none', () => silence(1)],
    ['a very short sound', 'none', () => chord(441, [1000])],
  ])('knows what is at the ends of %s', (_, expected, make) => {
    const sound = make()
    expect(seamOf(sound)).toBe(expected)
    // ffmpeg sends pieces of any size.
    expect(seamOf(sound, 100)).toBe(expected)
  })
})

it('does not take a voice for a loop', async () => {
  // A recording that starts and ends in the middle of a word.
  const all = voice(12)
  const parts = Array.from({ length: 200 }, (_, i) => all.subarray(i * 500, i * 500 + 8 * RATE))
  const part = parts.find((sound) => seamOf(sound) !== 'none')!
  expect(await analyze(program, await save([part]))).toMatchObject({ speech: true, seam: 'none' })
})

describe.each(['opus', 'aac'] as const)('%s', (format) => {
  const rateOf = (rate: number): number => {
    if (format === 'opus') return 48_000
    return [22_050, 24_000, 32_000, 44_100].find((known) => known >= rate) ?? 48_000
  }

  // The lengths have no common factor with the numbers of samples per second.
  it.each([8_000, 22_050, 44_100, 48_000, 96_000])(
    'keeps the length of a loop with %i samples per second',
    async (rate) => {
      const frames = rate * 1.5 + 37
      const { channels, rate: own } = await run(await save([noise(frames / rate, rate)], rate), format)
      expect(own).toBe(rateOf(rate))
      expect(channels[0]).toHaveLength(Math.round((frames * own) / rate))
    },
  )

  it('lets the waves meet', async () => {
    const [frames, tones] = [96_000, [131, 330, 523, 1568, 4186]]
    const sound = chord(frames, tones, 48_000)
    const file = await save([sound], 48_000)
    const middle = Array.from({ length: 50 }, (_, i) => 20_000 + i * 1000)
    const worst = async (options?: AudioOptions): Promise<number> => {
      const { channels } = await run(file, format, options)
      const errors = middle.map((at) => errorAt(sound, channels[0]!, at)).toSorted((a, b) => a - b)
      const seam = [-240, -120, 0].map((at) => errorAt(sound, channels[0]!, frames + at))
      return Math.max(...seam) - errors[47]!
    }
    if (format === 'aac') expect(await worst()).toBeLessThan(3)
    expect(await worst()).toBeLessThan(await worst({ loop: false }))
  })

  it('has no jump when the new number of samples is not whole', async () => {
    // At 48,000 samples per second, this would be 96,040.5.
    const frames = 88_237
    const cycles = 2000
    const sound = chord(frames, [(cycles * RATE) / frames])
    const { channels, rate } = await run(await save([sound]), format)
    const [samples] = channels
    const ideal = (i: number): number => 0.4 * Math.sin((2 * Math.PI * cycles * i) / samples!.length)
    const reference = Float64Array.from(samples!, (_, i) => ideal(i))
    expect(rate).toBe(rateOf(RATE))
    for (const at of [0, 40_000, samples!.length - 240]) {
      expect(errorAt(reference, samples!, at)).toBeLessThan(-40)
    }
  })

  it('works with the other options, and never cuts a loop', async () => {
    const [left, right] = [chord(RATE, [220, 440], RATE, 0.1), chord(RATE, [331, 440], RATE, 0.1)]
    const options = { trim: true, loudness: -20, mono: true } as const
    const stereo = await run(await save([left!, right!]), format, options)
    expect(stereo.channels).toHaveLength(1)
    const own = stereo.channels[0]!.length
    expect(own).toBe(rateOf(RATE))
    // The same with six channels, where the mix is louder.
    const parts = [left!, right!, left!, silence(1), right!, left!].map((part) => part.map((v) => v * 0.7))
    const surround = await run(await save(parts, RATE, LAYOUTS['5.1']), format, options)
    expect(surround.channels[0]).toHaveLength(own)
    const energy = (samples: Float32Array): number => samples.reduce((sum, value) => sum + value * value, 0)
    expect(energy(surround.channels[0]!) / energy(stereo.channels[0]!)).toBeCloseTo(1, 0)
  })

  it('makes a loop of every sound when it is asked to', async () => {
    const sound = join(silence(0.3), tone(0.5), silence(0.4))
    const file = await save([sound])
    const { channels, rate } = await run(file, format, { loop: true, trim: true })
    expect(channels[0]).toHaveLength(Math.round(1.2 * rate))
    // The silence in front is still there, and the tone starts at the right moment.
    const start = channels[0]!.findIndex((value) => Math.abs(value) > 0.05)
    expect(start / rate).toBeCloseTo(0.3, 2)
    const { channels: cut } = await run(file, format, { loop: 'auto', trim: true })
    expect(cut[0]!.length / rate).toBeCloseTo(0.555, 2)
  })

  it('always gives the same bytes', async () => {
    const file = await save([noise(1)])
    const [one, two] = await Promise.all([run(file, format), run(file, format)])
    expect(one.bytes.equals(two.bytes)).toBe(true)
  })
})

describe('Opus in WebM', () => {
  it('plays the right part of a long loop', async () => {
    // More than one cluster, and nothing in it repeats.
    const { file, channels } = await run(await save([noise(12.345, 48_000)], 48_000), 'opus')
    expect(channels[0]).toHaveLength(12.345 * 48_000)
    expect((await measureSound(file))!.seconds).toBeCloseTo(12.345, 3)
    // Players use the list of clusters to jump into a sound.
    const jump = (from: string, at: string): Float32Array => {
      const out = ['-t', '0.5', '-c:a', 'pcm_f32le', '-f', 'f32le', 'pipe:1']
      return new Float32Array(new Uint8Array(ffmpeg(['-ss', at, '-i', from, ...out])).buffer)
    }
    const part = jump(file, '7.5')
    expect(part).toHaveLength(24_000)
    /** How many samples too late the part starts, and how different it is then. */
    const placeOf = (all: Float32Array, found: Float32Array): { late: number; error: number } => {
      let best = { late: 0, error: Infinity }
      for (let late = -4800; late <= 4800; late++) {
        const error = errorAt(all.subarray(360_000 + late, 384_000 + late), found, 12_000)
        if (error < best.error) best = { late, error }
      }
      return best
    }
    const plain = `${file}.plain.webm`
    ffmpeg(['-i', file, '-c:a', 'libopus', '-b:a', '96k', plain])
    // ffmpeg 9 is 48 samples off in its own files, because they do not start after whole milliseconds.
    const usual = placeOf((await decode(await readFile(plain), 'webm')).channels[0]!, jump(plain, '7.5'))
    const place = placeOf(channels[0]!, part)
    const about = JSON.stringify({ place, usual })
    expect(place.error, about).toBeLessThan(-40)
    // ffmpeg 8 starts too soon, by the 80 ms that a decoder needs to get ready. The sound is the same.
    const limit = Number.parseInt(program.version, 10) >= 9 ? Math.abs(usual.late) : 3840
    expect(Math.abs(place.late), about).toBeLessThanOrEqual(limit)
  })

  it.each([50, 480, 700, 1500])('has the right length with only %i samples', async (frames) => {
    const { channels } = await run(await save([chord(frames, [1000], 48_000)], 48_000), 'opus', {
      loop: true,
    })
    expect(channels[0]).toHaveLength(frames)
  })

  it('starts after whole milliseconds, because Chrome rounds them', async () => {
    for (const sound of [noise(1), ringing(2 * RATE)]) {
      const { bytes } = await run(await save([sound]), 'opus')
      // The file says it twice: in the settings of Opus, and in nanoseconds.
      const skip = bytes.readUInt16LE(bytes.indexOf('OpusHead') + 10)
      expect(skip % 48).toBe(0)
      const delay = bytes.indexOf(Buffer.from([0x56, 0xaa]))
      expect(bytes.readUIntBE(delay + 3, bytes[delay + 2]! & 0x7f)).toBe((skip / 48) * 1e6)
    }
  })

  it('reads packets that are longer than a page can say at once', () => {
    const page = (sizes: number[], data: Buffer): Buffer =>
      Buffer.concat([Buffer.from('OggS'), Buffer.alloc(22), Buffer.from([sizes.length, ...sizes]), data])
    const data = Buffer.from(Array.from({ length: 900 }, (_, i) => i % 251))
    const ogg = Buffer.concat([
      page([3, 255, 0, 255], data.subarray(0, 513)),
      page([255, 100, 10], data.subarray(513, 878)),
    ])
    expect(packetsOf(ogg).map(({ length }) => length)).toEqual([3, 255, 610, 10])
    expect(packetsOf(ogg)[2]!.equals(data.subarray(258, 868))).toBe(true)
    expect(() => packetsOf(Buffer.alloc(100))).toThrow('ffmpeg wrote a broken Ogg file')
  })
})
