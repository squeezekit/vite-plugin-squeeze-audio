import { Messages, count, formatBytes, type ReportLevel } from '@squeezekit/core'
import { ffmpegHint } from '@squeezekit/core/ffmpeg'
import type { Logger } from 'vite'
import type { EncodeJob } from './encode.ts'
import { NAME, type AudioFormat, type SoundKind } from './options.ts'

export interface Entry {
  before: number
  after: number
  kind?: SoundKind
  /** Missing when only tags were removed. */
  job?: EncodeJob
  loops?: boolean
}

export interface SpriteEntry {
  before: number
  after: number
  format: AudioFormat
  sounds: number
  /** How long the file is, with the silence between the sounds. */
  seconds: number
  channels: number
  /** How many sounds need two channels. */
  stereo: number
}

function describeSprite({ format, sounds, seconds, channels, stereo }: SpriteEntry): string {
  const memory = formatBytes(seconds * channels * 48_000 * 4)
  const reason = channels === 2 && stereo < sounds ? `stereo because of ${stereo} of them, ` : ''
  return `${count(sounds, 'sound')} in one file in ${nameOf(format)}, ${reason}${memory} of memory when decoded`
}

const nameOf = (format: AudioFormat): string => (format === 'opus' ? 'Opus' : 'AAC')

function describe({ kind, job, loops }: Entry): string {
  if (!job) return 'only without its tags'
  const { format, mono, part, gain, downmix } = job
  const channels = downmix ? `${downmix[0].length} channels` : 'two channels'
  return [
    `${kind} in ${nameOf(format)}`,
    (mono || downmix) && `${channels} became ${mono ? 'one' : 'stereo'}`,
    part && 'without silence',
    loops && 'repeats without a gap',
    gain !== 0 && `${gain > 0 ? '+' : ''}${gain.toFixed(1)} dB`,
  ]
    .filter(Boolean)
    .join(', ')
}

/** Collects what happened during a build and prints it once at the end. */
export class Report extends Messages {
  readonly #sounds = new Map<string, Entry>()
  /** By their folders. */
  readonly #sprites = new Map<string, SpriteEntry>()
  /** Sounds that would need ffmpeg. */
  readonly #waiting = new Set<string>()
  /** Sprites that a browser has to create, because there is no ffmpeg. */
  readonly #unfinished = new Set<string>()
  /** Sounds in `public/` that stay as they are, with their size. */
  readonly #kept = new Map<string, number>()

  constructor(root: string, logger: Pick<Logger, 'info' | 'warn'>, level: ReportLevel) {
    super(NAME, root, logger, level)
  }

  changed(file: string, entry: Entry): void {
    this.#sounds.set(this.relative(file), entry)
  }

  sprite(folder: string, entry: SpriteEntry): void {
    this.#sprites.set(this.relative(folder), entry)
  }

  unfinished(folder: string): void {
    this.#unfinished.add(folder)
  }

  needsFfmpeg(file: string): void {
    // On Windows, the same file can come with `/` and with `\\`.
    this.#waiting.add(this.relative(file))
  }

  kept(file: string, bytes: number): void {
    this.#kept.set(this.relative(file), bytes)
  }

  warnAboutFfmpeg(): void {
    if (this.#waiting.size === 0) return
    const sprites = this.#unfinished.size
    this.warn(
      `ffmpeg is missing, so ${count(this.#waiting.size, 'sound')} could not get smaller` +
        (sprites > 0 ? `, and browsers have to create ${count(sprites, 'sprite')} themselves` : '') +
        `. Install it with: ${ffmpegHint()}`,
    )
  }

  print(): void {
    this.warnAboutFfmpeg()
    const lists = [...this.#sounds, ...this.#sprites]
    const entries = lists.toSorted(([a], [b]) => (a < b ? -1 : 1))
    const verbose = this.level === 'verbose'
    if (this.level !== false && entries.length + this.#kept.size + (verbose ? this.reasons.size : 0) > 0) {
      const lines: string[] = []
      if (entries.length > 0) {
        const sum = (key: 'before' | 'after'): number =>
          entries.reduce((total, [, entry]) => total + entry[key], 0)
        const [before, after] = [sum('before'), sum('after')]
        const { created, cached } = this.counts
        const names = [
          this.#sounds.size > 0 && count(this.#sounds.size, 'sound'),
          this.#sprites.size > 0 && count(this.#sprites.size, 'sprite'),
        ].filter(Boolean)
        const difference = Math.round((after / before - 1) * 100)
        lines.push(
          `${names.join(' and ')}, ${formatBytes(before)} -> ${formatBytes(after)} ` +
            `(${difference > 0 ? '+' : ''}${difference}%), ${created} created, ${cached} from cache`,
        )
      } else lines.push('no sounds changed')
      if (verbose) {
        for (const [file, entry] of entries) {
          const text = 'sounds' in entry ? describeSprite(entry) : describe(entry)
          lines.push(`  ${file}  ${formatBytes(entry.before)} -> ${formatBytes(entry.after)}, ${text}`)
        }
      }
      if (this.#kept.size > 0) {
        const bytes = [...this.#kept.values()].reduce((total, size) => total + size, 0)
        lines.push(
          `  ${count(this.#kept.size, 'sound')} in public/ with ${formatBytes(bytes)} stay as they are. ` +
            `Import them in your code, or set "public" to "encode"`,
        )
        if (verbose) for (const file of this.#kept.keys()) lines.push(`    ${file}`)
      }
      if (verbose)
        for (const [where, reason] of this.reasons) lines.push(`  skipped ${where.trim()}: ${reason}`)
      this.info(lines.join('\n'))
    }
    this.#sounds.clear()
    this.#sprites.clear()
    this.#waiting.clear()
    this.#unfinished.clear()
    this.#kept.clear()
    this.clear()
  }
}
