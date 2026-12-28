import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  Cache,
  defaultCacheDir,
  digest,
  fingerprint,
  isInlined,
  isSupported,
  safeStem,
  setOrigin,
  type Support,
  type Variant,
} from '@squeezekit/core'
import { findFfmpeg, type Ffmpeg } from '@squeezekit/core/ffmpeg'
import { createFilter, type ResolvedConfig } from 'vite'
import { analyze, type Analysis } from './analyze.ts'
import { FORMATS, encode, type EncodeJob } from './encode.ts'
import { readFacts } from './facts.ts'
import { cleanMp3 } from './mp3.ts'
import { NAME, type AudioFormat, type ResolvedOptions, type Settings, type SoundKind } from './options.ts'
import { Report, type Entry } from './report.ts'
import { createSprite, type Sprite } from './sprite.ts'

/** Raise this when the same options give other sounds than before. */
const VERSION = 1

/** The files that this plugin can read. */
export const SOUND_FILE: RegExp = /\.(?:wav|aiff?|flac|mp3|m4a|aac|ogg|oga|opus|weba)$/i

/**
 * The first versions that play Opus in WebM. Safari can since 17.4, but that one has a known bug.
 * @see https://caniuse.com/opus
 */
const OPUS: Support = { chrome: [33], edge: [79], firefox: [28], safari: [17, 5], ios: [17, 5], opera: [20] }

/** Sounds up to this length are effects. */
const EFFECT_SECONDS = 5
/** A sound that was compressed before loses quality again, so a new file has to be worth it. */
export const WORTH_IT = 0.8
/** Silence that `trim` leaves, in seconds. A sound must not start in the middle of a wave. */
const MARGIN = { start: 0.005, end: 0.05 }
/** The loudest peak after `loudness` or a downmix: -1 dB. Encoders can make it a little louder. */
const HIGHEST_PEAK = 10 ** (-1 / 20)

export const MIME: Record<string, string> = {
  wav: 'audio/wav',
  flac: 'audio/flac',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg; codecs=opus',
  weba: 'audio/webm',
}

/**
 * Files that this plugin created. Somebody can use the plugin twice in one config, and an
 * instance must not change what another one made.
 */
const created = new Set<string>()

/** One file for a `<source>`. Without a path, it is the original. */
export interface Version {
  file: string | undefined
  type: string | undefined
}

interface Result {
  file: string
  bytes: number
  type: string
  entry: Entry
}

/** Everything that the steps of one build share. */
export interface Context {
  config: ResolvedConfig
  report: Report
  cache: Cache
  /**
   * The one file for a sound that a script loads. Without one, the original stays. `repeats`
   * says that an element plays it in a loop, so nothing can be cut off.
   */
  squeeze(file: string, repeats?: boolean): Promise<string | undefined>
  /** All files that an element needs, best first. Without any, the original stays. */
  versions(file: string, repeats?: boolean): Promise<Version[] | undefined>
  /** A file for `public/`, where the name has to stay the same. */
  squeezePublic(file: string): Promise<string | undefined>
  /** One file with all sounds of a folder. */
  sprite(folder: string): Promise<Sprite>
  /** Whether the options allow to change a sound. */
  accepts(file: string): boolean
  /** Whether Vite puts a sound into the page or script that uses it, and nothing else has to happen. */
  inlines(file: string): Promise<boolean>
}

const hasEdits = ({ loudness, trim, mono }: Settings): boolean => loudness !== false || trim || mono === true

/** Whether sounds from 0.3.0 can be loops: they start and end in the middle of a sound. */
const canLoop = ({ rate, frames, start, end, speech }: Analysis): boolean =>
  !speech && Math.max(start, frames - end) < rate / 100

/** Decides what happens to a sound. `repeats` says that an element plays it again and again. */
export function planJob(
  { channels, downmix, rate, frames, peak, loudness, start, end, same, mixed, speech, seam }: Analysis,
  settings: Settings,
  format: AudioFormat,
  repeats = false,
): { job: EncodeJob; kind: SoundKind; loops: boolean } {
  const kind = settings.kind ?? (speech ? 'speech' : 'music')
  const { mono } = settings
  let one: EncodeJob['mono'] = false
  if (channels > 1 && mono !== false) {
    const isEffect = mono === 'effects' && frames / rate <= EFFECT_SECONDS && mixed >= 0.7
    if (same) one = 'left'
    else if (mono === true || isEffect) one = 'mix'
  }

  const isLoop = settings.loop === 'auto' ? seam === 'even' || seam === 'beat' : settings.loop
  const isWhole = isLoop || (repeats && settings.loop === 'auto')
  let part: EncodeJob['part']
  if (settings.trim && !isWhole) {
    const from = Math.max(0, start - Math.round(MARGIN.start * rate))
    const to = Math.min(frames, end + Math.round(MARGIN.end * rate))
    if (from > 0 || to < frames) part = { start: from, end: to }
  }

  const room = 20 * Math.log10(HIGHEST_PEAK / peak)
  let gain = 0
  if (settings.loudness !== false && loudness !== undefined) {
    gain = Math.min(settings.loudness - loudness, room)
  } else if (downmix) {
    // Channels can be too loud together, even when none of them is alone.
    gain = Math.min(0, room)
  }
  if (Math.abs(gain) < 0.1) gain = 0

  // Sounds with few samples per second have no high tones, but the others need most of the data.
  const detail = Math.min(1, Math.max(0.6, Math.sqrt(rate / 44_100)))
  const isMono = channels === 1 || one !== false
  const bitrate = settings.bitrate[kind] * (isMono ? 2 / 3 : 1) * (format === 'aac' ? 1.4 : 1) * detail
  const job: EncodeJob = { format, rate, mono: one, part, gain, bitrate }
  // AAC always starts and ends exactly where the original does. Only the waves have to meet.
  const even = seam === 'even'
  const loop = isLoop && (even || format === 'opus') && { frames, even }
  return { job: { ...job, ...(downmix && { downmix }), ...(loop && { loop }) }, kind, loops: isLoop }
}

export function createContext(options: ResolvedOptions, config: ResolvedConfig): Context {
  const { root } = config
  const dir = options.cacheDir ? path.resolve(root, options.cacheDir) : defaultCacheDir(config, 'audio')
  const cache = new Cache({ dir, concurrency: options.concurrency })
  const report = new Report(root, config.logger, options.report)

  // A server has its own target, and would create other markup.
  const { target } = config.environments?.['client']?.build ?? config.build
  const opusEverywhere = isSupported(OPUS, target)
  const formats = options.formats === 'auto' ? (['opus', 'aac'] as const) : options.formats
  const plays = (format: AudioFormat): boolean => format === 'aac' || opusEverywhere

  const accepts = createFilter(options.include, options.exclude, { resolve: root })
  const special = options.sounds.map(({ pattern, settings }) => ({
    matches: createFilter(pattern, null, { resolve: root }),
    settings,
  }))
  const { bitrate, mono, loudness, trim, loop } = options
  const general: Settings = { kind: undefined, bitrate, mono, loudness, trim, loop }
  const settingsFor = (file: string): Settings =>
    special.find(({ matches }) => matches(file))?.settings ?? general

  const encoderFor = async (file: string, wanted: readonly AudioFormat[]): Promise<Ffmpeg | undefined> => {
    const ffmpeg = await findFfmpeg({ root, chosen: options.ffmpeg })
    if (!ffmpeg) report.needsFfmpeg(file)
    else if (!wanted.some((format) => ffmpeg.encoders.has(FORMATS[format].encoder))) {
      report.warn(
        `${ffmpeg.file} ${ffmpeg.version} has no encoder for ${wanted.join(' or ')}, so sounds stay as they are.`,
      )
      return undefined
    }
    return ffmpeg
  }

  /** `file` is the original, or the folder of a sprite. */
  const remember = (file: string, variant: Variant): void => {
    created.add(path.normalize(variant.file))
    setOrigin(variant.file, file)
    report.variant(variant.file, variant.cached)
  }

  const finish = (file: string, variant: Variant, type: string, entry: Entry): Result => {
    remember(file, variant)
    return { file: variant.file, bytes: variant.bytes, type, entry }
  }

  const analyzeOnce = async (file: string, content: Buffer): Promise<Analysis | undefined> => {
    const key = digest(content, fingerprint(['analysis', VERSION]))
    const read = async (name: string): Promise<Analysis | undefined> => {
      const about = await cache.find(key, name)
      return about && (JSON.parse(await readFile(about.file, 'utf8')) as Analysis)
    }
    const measure = async (name: string, ffmpeg: Ffmpeg | undefined): Promise<Analysis | undefined> => {
      if (!ffmpeg) return undefined
      await cache.store(key, name, async () => Buffer.from(JSON.stringify(await analyze(ffmpeg, file))))
      return read(name)
    }
    const old = await read('about.json')
    if (!old) return measure('about.json', await encoderFor(file, formats))
    // Version 0.3.0 did not measure everything, and files in the cache are never replaced.
    const isMissing = old.channels > 2 && old.downmix === undefined
    if (!isMissing && !(old.seam === undefined && canLoop(old))) return old
    const again = await read('about-2.json')
    if (again) return again
    if (isMissing) return measure('about-2.json', await encoderFor(file, formats))
    // Without ffmpeg, the files that 0.3.0 made are still there.
    const ffmpeg = await findFfmpeg({ root, chosen: options.ffmpeg }).catch(() => undefined)
    return (await measure('about-2.json', ffmpeg)) ?? old
  }

  /** Creates a file in one format, or returns nothing when the original is better. */
  const encoded = async (
    file: string,
    format: AudioFormat,
    repeats: boolean,
  ): Promise<Result | undefined> => {
    const content = await readFile(file)
    const settings = settingsFor(file)
    const analysis = await analyzeOnce(file, content)
    if (!analysis) return undefined
    if (analysis.downmix === false) {
      const reason = `it has ${analysis.channels} channels, and it is not clear for which speakers`
      report.skipped(report.relative(file), '', reason)
      return undefined
    }
    const { job, kind, loops } = planJob(analysis, settings, format, repeats)
    // The key does not contain the version of ffmpeg. A build server that gets the cache from
    // somewhere else then needs no ffmpeg at all.
    const key = digest(content, fingerprint([VERSION, job]))
    const { extension, encoder, type } = FORMATS[format]
    const name = `${safeStem(file, 'sound')}.${extension}`
    let variant = await cache.find(key, name)
    if (!variant) {
      const ffmpeg = await encoderFor(file, [format])
      if (!ffmpeg?.encoders.has(encoder)) return undefined
      variant = await cache.store(key, name, () => encode(ffmpeg, file, job))
    }
    // A lower volume only because of the downmix is no reason for a larger file.
    const changesVolume = settings.loudness !== false && job.gain !== 0
    const changes = changesVolume || job.part !== undefined || (settings.mono === true && job.mono !== false)
    const lossless = (await readFacts(file))?.lossless ?? false
    if (!changes && variant.bytes >= content.length * (lossless ? 1 : WORTH_IT)) {
      report.skipped(report.relative(file), '', 'a new file would not be much smaller')
      return undefined
    }
    return finish(file, variant, type, { before: content.length, after: variant.bytes, kind, job, loops })
  }

  /** Removes covers and tags. This needs no ffmpeg. */
  const cleaned = async (file: string): Promise<Result | undefined> => {
    if (!/\.mp3$/i.test(file)) return undefined
    const content = await readFile(file)
    const clean = cleanMp3(content)
    if (!clean) return undefined
    const key = digest(content, fingerprint(['clean', VERSION]))
    const variant = await cache.store(key, `${safeStem(file, 'sound')}.mp3`, async () => clean)
    return finish(file, variant, MIME['mp3']!, { before: content.length, after: variant.bytes })
  }

  /** Applies the `onError` option. */
  const failed = (message: string, file: string, error: unknown): void => {
    if (options.onError === 'fail') {
      throw Object.assign(new Error(message, { cause: error }), { id: file, plugin: NAME })
    }
    report.warn(message)
  }

  const results = new Map<string, Promise<Result | undefined>>()
  /** Creates each file only once, and applies the `onError` option. */
  const once = (file: string, way: AudioFormat | 'clean', repeats = false): Promise<Result | undefined> => {
    const id = `${way} ${repeats} ${file}`
    let result = results.get(id)
    if (!result) {
      result = (way === 'clean' ? cleaned(file) : encoded(file, way, repeats)).catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error)
        failed(`Cannot change the sound ${report.relative(file)}: ${reason}.`, file, error)
        return undefined
      })
      results.set(id, result)
    }
    return result
  }

  const isOwn = (file: string): boolean => created.has(path.normalize(file)) || !accepts(file)
  const told = (file: string, result: Result | undefined): Result | undefined => {
    if (result) report.changed(file, result.entry)
    return result
  }
  // The best format that all browsers play. Somebody who only wants Opus gets it everywhere.
  const common = formats.find(plays) ?? formats[0]!
  const better = formats.slice(0, formats.indexOf(common))

  return {
    config,
    report,
    cache,
    async squeeze(file, repeats) {
      if (isOwn(file)) return undefined
      return told(file, (await once(file, common, repeats)) ?? (await once(file, 'clean')))?.file
    },
    async versions(file, repeats) {
      if (isOwn(file)) return undefined
      const [last, ...first] = await Promise.all(
        [common, ...better].map((format) => once(file, format, repeats)),
      )
      const fallback = last ?? (await once(file, 'clean'))
      // A format that only some browsers play has to be smaller than the one for all.
      const list = first.filter((result) => result && !(fallback && result.bytes >= fallback.bytes))
      const [best = fallback] = list
      if (!best) return undefined
      told(file, best)
      const original = { file: undefined, type: MIME[path.extname(file).slice(1).toLowerCase()] }
      return [...list.filter((result) => result !== undefined), fallback ?? original]
    },
    async squeezePublic(file) {
      if (options.public === false || isOwn(file)) return undefined
      // Safari does not open WebM under another name, but it opens AAC.
      const encodes = options.public === 'encode'
      const result = (encodes ? await once(file, 'aac') : undefined) ?? (await once(file, 'clean'))
      if (!result && !encodes && !/\.mp3$/i.test(file)) report.kept(file, (await stat(file)).size)
      return told(file, result)?.file
    },
    sprite: (folder) =>
      createSprite(folder, SOUND_FILE, {
        report,
        cache,
        format: common,
        accepts,
        settingsFor,
        plan: planJob,
        analyze: analyzeOnce,
        encoder: (file) => encoderFor(file, [common]),
        fail: failed,
        finish: (variant) => remember(folder, variant),
      }),
    accepts,
    inlines: async (file) => !hasEdits(settingsFor(file)) && isInlined(config, file),
  }
}
