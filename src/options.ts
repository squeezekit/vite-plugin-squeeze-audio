import { OptionChecks, given, isOn, show } from '@squeezekit/core'
import type { FilterPattern } from 'vite'

export type AudioFormat = 'opus' | 'aac'
export type SoundKind = 'speech' | 'music'

/** When two channels become one. */
export type MonoMode = 'same' | 'effects' | boolean

/** Which sounds repeat without a gap. */
export type LoopMode = 'auto' | boolean

export interface SoundEdits {
  /**
   * When two channels become one, which needs less data and half of the memory.
   * - `'same'` does it when both channels are the same.
   * - `'effects'` also mixes short sounds of up to 5 seconds, as long as they lose nothing.
   * - `true` always mixes, and `false` never does.
   *
   * Sounds with more than two channels become stereo first, also with `false`.
   * @default 'same'
   */
  mono?: MonoMode
  /**
   * Makes all sounds equally loud, in LUFS. `-16` is common for websites and podcasts. Only the
   * volume changes, and it never gets so loud that it distorts.
   * @default false
   */
  loudness?: number | false
  /**
   * Removes silence at the start and at the end, but never from a loop.
   * @default false
   */
  trim?: boolean
  /**
   * Which sounds have to repeat without a gap when a script plays them, such as music in a game.
   * - `'auto'` finds sounds whose end goes on in the start.
   * - `true` treats every sound like that, also with silence at its ends. Use it for sounds that
   *   play together and have to stay in time. In a sound sprite, libraries then repeat the sound.
   * - `false` never does.
   * @default 'auto'
   */
  loop?: LoopMode
}

/** Settings for some sounds. */
export interface SoundSettings extends SoundEdits {
  /** Speech needs half the data of music. The plugin listens to find out which one it is. */
  kind?: SoundKind
  /** Kilobits per second for stereo in Opus. */
  bitrate?: number
}

export interface BitrateOptions {
  /** @default 96 */
  music?: number
  /** @default 48 */
  speech?: number
}

export interface AudioOptions extends SoundEdits {
  /**
   * The formats of new files, best first. `'auto'` uses Opus, and AAC for browsers in
   * `build.target` that cannot play it. A sound that a script loads is only one file, in a
   * format that all of these browsers play.
   * @default 'auto'
   */
  formats?: 'auto' | AudioFormat[]
  /**
   * Kilobits per second for stereo in Opus. Mono gets two thirds of it, and AAC 40% more.
   * @default { music: 96, speech: 48 }
   */
  bitrate?: BitrateOptions
  /** Other settings for some sounds, by a glob such as `'**\/voice/*'`. The first one that matches is used. */
  sounds?: Record<string, SoundSettings>
  /**
   * Sounds in `public/`, which scripts load by their name.
   * - `'clean'` removes cover images and tags from MP3 files. The sound stays exactly the same.
   * - `'encode'` puts AAC into files that keep their name. Most games can load that.
   * - `false` leaves them as they are.
   * @default 'clean'
   */
  public?: 'clean' | 'encode' | false
  /**
   * The path of ffmpeg.
   * @default the one from a package of the project, or from the system
   */
  ffmpeg?: string
  /** Only change sounds that match. Others are also not in sound sprites. */
  include?: FilterPattern
  /**
   * Never change sounds that match, and leave them out of sound sprites. Use it for files that have
   * to keep more than two channels.
   */
  exclude?: FilterPattern
  /**
   * Where finished sounds are kept.
   * @default 'node_modules/.cache/squeezekit/audio'
   */
  cacheDir?: string
  /**
   * How many sounds are created at the same time.
   * @default half of the processor cores, at most 8
   */
  concurrency?: number
  /**
   * What to do when a sound cannot be read: stop the build, or print a warning and keep the file.
   * @default 'fail'
   */
  onError?: 'fail' | 'warn'
  /**
   * What to print after a build.
   * @default 'summary'
   */
  report?: 'summary' | 'verbose' | false
}

/** What to do with one sound. */
export interface Settings {
  kind: SoundKind | undefined
  bitrate: Record<SoundKind, number>
  mono: MonoMode
  loudness: number | false
  trim: boolean
  loop: LoopMode
}

export interface ResolvedOptions extends Omit<Settings, 'kind'> {
  formats: 'auto' | AudioFormat[]
  sounds: { pattern: string; settings: Settings }[]
  public: 'clean' | 'encode' | false
  ffmpeg: string | undefined
  include: FilterPattern
  exclude: FilterPattern
  cacheDir: string | undefined
  concurrency: number | undefined
  onError: 'fail' | 'warn'
  report: 'summary' | 'verbose' | false
  disabled: boolean
}

export const NAME = '@squeezekit/vite-plugin-squeeze-audio'
const ENV = 'SQUEEZEKIT_AUDIO_'

const EDIT_KEYS = ['mono', 'loudness', 'trim', 'loop'] as const
const SOUND_KEYS = ['kind', 'bitrate', ...EDIT_KEYS] as const
/** The names of all options. */
export const OPTION_NAMES: readonly string[] = [
  'formats',
  'bitrate',
  ...EDIT_KEYS,
  'sounds',
  'public',
  'ffmpeg',
  'include',
  'exclude',
  'cacheDir',
  'concurrency',
  'onError',
  'report',
]

const check: OptionChecks = new OptionChecks(NAME)

function bitrateOf(value: unknown, label: string): number {
  if (typeof value === 'number' && value >= 16 && value <= 510) return value
  throw check.error(`${label} must be a number of kilobits per second from 16 to 510, got ${show(value)}.`)
}

function editsOf(input: SoundEdits, base: Required<SoundEdits>, label: string): Required<SoundEdits> {
  const { mono, loudness, trim, loop } = input
  const edits = { ...base, ...given({ mono, loudness, trim, loop }) }
  check.oneOf(edits.mono, ['same', 'effects', true, false], `"mono"${label}`)
  check.flag(edits.trim, `"trim"${label}`)
  check.oneOf(edits.loop, ['auto', true, false], `"loop"${label}`)
  const { loudness: target } = edits
  if (target !== false && !(typeof target === 'number' && target >= -60 && target <= -5)) {
    throw check.error(`"loudness"${label} must be false or a number from -60 to -5, got ${show(target)}.`)
  }
  return edits
}

export function resolveOptions(
  input: AudioOptions = {},
  env: Record<string, string | undefined> = process.env,
): ResolvedOptions {
  check.object(input)
  check.keys(input, OPTION_NAMES)
  const { formats = 'auto', bitrate = {}, onError = 'fail', report = 'summary' } = input
  if (formats !== 'auto') {
    if (!Array.isArray(formats) || formats.length === 0) {
      throw check.error(`"formats" must be "auto" or a list of formats, got ${show(formats)}.`)
    }
    for (const format of formats) check.oneOf(format, ['opus', 'aac'], '"formats"')
  }
  check.object(bitrate, '"bitrate"')
  check.keys(bitrate, ['music', 'speech'], 'kind in "bitrate"')
  const rates = {
    music: bitrateOf(bitrate.music ?? 96, '"music" of "bitrate"'),
    speech: bitrateOf(bitrate.speech ?? 48, '"speech" of "bitrate"'),
  }
  const edits = editsOf(input, { mono: 'same', loudness: false, trim: false, loop: 'auto' }, '')

  const sounds: ResolvedOptions['sounds'] = []
  if (input.sounds !== undefined) {
    check.object(input.sounds, '"sounds"')
    for (const [pattern, own] of Object.entries(input.sounds)) {
      const label = ` of "${pattern}"`
      check.object(own, `"sounds" → "${pattern}"`)
      check.keys(own, SOUND_KEYS, `option for the sounds "${pattern}"`)
      if (own.kind !== undefined) check.oneOf(own.kind, ['speech', 'music'], `"kind"${label}`)
      const rate = own.bitrate === undefined ? undefined : bitrateOf(own.bitrate, `"bitrate"${label}`)
      sounds.push({
        pattern,
        settings: {
          kind: own.kind,
          bitrate: rate ? { music: rate, speech: rate } : rates,
          ...editsOf(own, edits, label),
        },
      })
    }
  }

  const files = input.public ?? 'clean'
  check.oneOf(files, ['clean', 'encode', false], '"public"')
  check.oneOf(onError, ['fail', 'warn'], '"onError"')
  check.oneOf(report, ['summary', 'verbose', false], '"report"')
  if (input.concurrency !== undefined) check.positiveInteger(input.concurrency, '"concurrency"')
  for (const name of ['cacheDir', 'ffmpeg'] as const) {
    const value = input[name]
    if (value !== undefined && typeof value !== 'string') {
      throw check.error(`"${name}" must be a path, got ${show(value)}.`)
    }
  }
  const concurrency = env[`${ENV}CONCURRENCY`]
  return {
    formats,
    bitrate: rates,
    ...edits,
    sounds,
    public: files,
    ffmpeg: input.ffmpeg,
    include: input.include ?? null,
    exclude: input.exclude ?? null,
    cacheDir: env[`${ENV}CACHE_DIR`] || input.cacheDir,
    concurrency: concurrency
      ? check.positiveInteger(Number(concurrency), `${ENV}CONCURRENCY`)
      : input.concurrency,
    onError,
    report,
    disabled: isOn(env[`${ENV}DISABLE`]),
  }
}
