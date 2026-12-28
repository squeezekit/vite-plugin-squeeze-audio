import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { digest, fingerprint, safeStem, type Cache, type Variant } from '@squeezekit/core'
import type { Ffmpeg } from '@squeezekit/core/ffmpeg'
import type { Analysis } from './analyze.ts'
import type { planJob } from './context.ts'
import { FORMATS } from './encode.ts'
import type { Loop } from './loop.ts'
import type { AudioFormat, Settings } from './options.ts'
import { RATE, encodePart, joinParts, planPart, type PlacedSound } from './parts.ts'
import type { Report } from './report.ts'

/** Raise this when the same sounds give another sprite. */
const VERSION = 1

/**
 * Silence between two sounds, in samples: 250 ms. An `<audio>` element does not stop exactly.
 * Howler looks every 100 ms, and we measured up to 123 ms on a busy page.
 */
export const GAP = 12_000
/**
 * Sounds start every 20 ms. These are whole packets of Opus, whole milliseconds, and also whole
 * samples when a browser plays 44,100 per second.
 */
export const GRID = 960
/** Samples in a millisecond. */
export const MILLISECOND: number = RATE / 1000
/** Decoders need 80 ms before a sound. */
const LEAD = GRID * 4

/** Longer sounds are music, and all others have to wait for them. In seconds. */
const LONG = 30

const LOSSLESS = /\.(?:wav|aiff?|flac)$/i

export interface SoundFile {
  file: string
  /** The path in the folder without the extension, such as `ui/click`. */
  name: string
}

/**
 * Where a sound is: its start in milliseconds, and its length in samples, because the end of a
 * loop has to be exact. Sounds that always repeat have a 1 at the end.
 */
export type Place = [name: string, offset: number, samples: number, loop?: 1]

export interface Sprite {
  /** The sounds of the folder that are in it. */
  sounds: SoundFile[]
  /** One file with all sounds. Without ffmpeg there is none, and browsers have to create it. */
  created: { file: string; format: string; places: Place[] } | undefined
  /** The names of sounds that always repeat. */
  loops: ReadonlySet<string>
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The sounds in a folder and in the folders inside of it. File systems have different orders, and
 * different forms of the same letter.
 */
export async function soundsIn(folder: string, pattern: RegExp): Promise<SoundFile[]> {
  const sounds: SoundFile[] = []
  const visit = async (dir: string, prefix: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true })
    await Promise.all(
      entries.map(async (entry) => {
        // Such as the `._jump.wav` that macOS writes on other disks.
        if (entry.name.startsWith('.')) return
        const file = path.join(dir, entry.name)
        const name = `${prefix}${entry.name.normalize()}`
        if (entry.isDirectory()) return visit(file, `${name}/`)
        if (!pattern.test(name)) return
        // A link can lead to nothing.
        const target = entry.isSymbolicLink() ? await stat(file).catch(() => undefined) : entry
        if (target?.isFile()) sounds.push({ file, name: name.replace(pattern, '') })
      }),
    )
  }
  await visit(folder, '')
  return sounds.toSorted((a, b) => compare(a.name, b.name) || compare(a.file, b.file))
}

/**
 * Some folders have each sound in several formats, one for each browser. The best original is a
 * file that lost nothing, and then the largest one.
 */
async function withoutCopies(sounds: SoundFile[]): Promise<{ best: SoundFile[]; copies: SoundFile[] }> {
  const groups = new Map<string, SoundFile[]>()
  for (const sound of sounds) groups.set(sound.name, [...(groups.get(sound.name) ?? []), sound])
  const best: SoundFile[] = []
  for (const group of groups.values()) {
    const ranked = await Promise.all(
      group.map(async (sound) => ({
        sound,
        isLossless: LOSSLESS.test(sound.file),
        size: group.length > 1 ? (await stat(sound.file)).size : 0,
      })),
    )
    ranked.sort((a, b) => Number(b.isLossless) - Number(a.isLossless) || b.size - a.size)
    best.push(ranked[0]!.sound)
  }
  return { best, copies: sounds.filter((sound) => !best.includes(sound)) }
}

/** Decides where sounds are. All numbers are samples. */
export function placeSounds(sounds: readonly { length: number; loop?: Loop | undefined }[]): {
  starts: number[]
  end: number
} {
  const next = (from: number): number => Math.ceil(from / GRID) * GRID
  let end = 0
  const starts = sounds.map(({ length, loop }, i) => {
    // A loop has its own end in front, and nobody should hear that either.
    const start = next(end + (i > 0 ? GAP : LEAD) + (loop?.even ? LEAD : 0))
    end = start + length
    return start
  })
  return { starts, end: next(end + GAP) }
}

export interface SpriteTools {
  report: Report
  cache: Cache
  format: AudioFormat
  accepts(file: string): boolean
  settingsFor(file: string): Settings
  plan: typeof planJob
  /** Measures a sound. Without ffmpeg there is no result. */
  analyze(file: string, content: Buffer): Promise<Analysis | undefined>
  encoder(file: string): Promise<Ffmpeg | undefined>
  /** Applies the `onError` option. */
  fail(message: string, file: string, error: unknown): void
  /** Hears about the new file. */
  finish(variant: Variant): void
}

interface Ready extends SoundFile {
  digest: string
  bytes: number
  placed: Omit<PlacedSound, 'start'>
  /** How many channels it has at the end. */
  channels: number
}

/** The sounds that belong into the sprite. The report says why others do not. */
async function chooseSounds(folder: string, pattern: RegExp, tools: SpriteTools): Promise<SoundFile[]> {
  const { report, accepts } = tools
  const all = await soundsIn(folder, pattern)
  const allowed = all.filter(({ file }) => accepts(file))
  const { best, copies } = await withoutCopies(allowed)
  const skip = (sounds: SoundFile[], reason: string): void => {
    for (const { file } of sounds) report.skipped(report.relative(file), '', reason)
  }
  skip(
    all.filter((sound) => !allowed.includes(sound)),
    '"include" or "exclude" keep it out of the sprite',
  )
  skip(copies, 'another file with the same name is in the sprite')
  if (best.length === 0) {
    const reason =
      all.length > 0 ? '"include" and "exclude" allow none of its sounds' : 'the folder has no sounds'
    report.warn(`The sound sprite ${report.relative(folder)} is empty, because ${reason}.`)
  }
  return best
}

/** Finds out what has to happen to a sound. Without ffmpeg there is no result. */
async function readSound(sound: SoundFile, tools: SpriteTools): Promise<Ready | undefined> {
  const { format, settingsFor, plan, analyze } = tools
  const { file } = sound
  const content = await readFile(file)
  const analysis = await analyze(file, content)
  if (!analysis) return undefined
  const { channels, downmix, frames, rate, seam } = analysis
  if (downmix === false) {
    throw new Error(`it has ${channels} channels, and it is not clear for which speakers`)
  }
  const { job, loops } = plan(analysis, settingsFor(file), format)
  const kept = job.part ? job.part.end - job.part.start : frames
  const exact = (kept * RATE) / rate
  return {
    ...sound,
    digest: digest(content),
    bytes: content.length,
    channels: channels === 1 || job.mono ? 1 : 2,
    placed: {
      job,
      length: loops ? Math.round(exact) : Math.ceil(exact),
      loop: loops ? { frames, even: seam === 'even' } : undefined,
    },
  }
}

/** Puts all sounds of a folder into one file. */
export async function createSprite(folder: string, pattern: RegExp, tools: SpriteTools): Promise<Sprite> {
  const { report, cache, format, settingsFor, encoder, fail, finish } = tools
  const label = report.relative(folder)
  const chosen = await chooseSounds(folder, pattern, tools)
  const read = await Promise.all(
    chosen.map((sound) =>
      readSound(sound, tools).catch((error: unknown) => {
        const { file } = sound
        fail(`Cannot put the sound ${report.relative(file)} into a sprite: ${reasonOf(error)}.`, file, error)
        return 'broken' as const
      }),
    ),
  )
  const sounds = chosen.filter((_, i) => read[i] !== 'broken')
  const loops = new Set(sounds.flatMap(({ file, name }) => (settingsFor(file).loop === true ? [name] : [])))
  if (sounds.length === 0) return { sounds, created: undefined, loops }
  const unfinished = (): Sprite => {
    report.unfinished(folder)
    return { sounds, created: undefined, loops }
  }
  const ready = read.filter((sound) => sound !== undefined && sound !== 'broken')
  if (ready.length < sounds.length) return unfinished()

  for (const { file, placed } of ready) {
    if (placed.length <= LONG * RATE) continue
    report.warn(
      `${report.relative(file)} takes ${Math.round(placed.length / RATE)} seconds, and a page cannot play any ` +
        `sound of the sprite ${label} before all of it is there. Import music alone, from another folder.`,
    )
  }

  const channels = Math.max(...ready.map((sound) => sound.channels))
  const { starts, end } = placeSounds(ready.map(({ placed }) => placed))
  const parts = ready.map((sound, i) => {
    const placed: PlacedSound = { ...sound.placed, start: starts[i]! }
    return { ...sound, placed, plan: planPart(format, placed) }
  })
  const { extension } = FORMATS[format]
  // The name of a folder can have dots, but no extension.
  const name = `${safeStem(`${folder}.x`, 'sprite')}.${extension}`
  const key = digest(
    fingerprint(['sprite', VERSION, channels, parts.map((part) => [part.digest, part.placed])]),
  )
  let variant = await cache.find(key, name)
  if (!variant) {
    const ffmpeg = await encoder(ready[0]!.file)
    if (!ffmpeg?.encoders.has(FORMATS[format].encoder)) return unfinished()
    try {
      // When one sound changes, the others are still in the cache.
      const encoded = await Promise.all(
        parts.map(({ file, digest: content, placed, plan, channels: own }) => {
          // The same sound can be somewhere else in another sprite.
          const about = [
            { ...placed, start: 0 },
            { ...plan, first: 0 },
          ]
          const partKey = digest(content, fingerprint(['part', VERSION, channels, about]))
          return cache.store(partKey, `part.${format}`, () =>
            encodePart(ffmpeg, file, placed, plan, { channels, isMono: own === 1 }),
          )
        }),
      )
      variant = await cache.store(key, name, async () => {
        const data = await Promise.all(encoded.map(({ file }) => readFile(file)))
        const list = parts.map(({ plan }, i) => ({ data: data[i]!, plan }))
        return joinParts(ffmpeg, format, list, { channels, length: end })
      })
    } catch (error) {
      fail(`Cannot create the sound sprite ${label}: ${reasonOf(error)}.`, folder, error)
      return unfinished()
    }
  }
  finish(variant)
  report.sprite(folder, {
    before: ready.reduce((sum, { bytes }) => sum + bytes, 0),
    after: variant.bytes,
    format,
    sounds: ready.length,
    seconds: end / RATE,
    channels,
    stereo: ready.filter((sound) => sound.channels === 2).length,
  })
  const places = parts.map(({ name: own, placed: { start, length, loop } }): Place => {
    // Others end with a whole millisecond, because the numbers are shorter then.
    const samples = loop ? length : Math.ceil(length / MILLISECOND) * MILLISECOND
    const place: Place = [own, start / MILLISECOND, samples]
    if (loops.has(own)) place.push(1)
    return place
  })
  return { sounds, created: { file: variant.file, format: extension, places }, loops }
}
