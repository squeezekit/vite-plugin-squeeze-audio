import { Messages, count, formatBytes, type ReportLevel } from '@squeezekit/core'
import { ffmpegHint } from '@squeezekit/core/ffmpeg'
import type { Logger } from 'vite'
import type { EncodeJob } from './encode.ts'
import { NAME, type SoundKind } from './options.ts'

export interface Entry {
  before: number
  after: number
  kind?: SoundKind
  /** Missing when only tags were removed. */
  job?: EncodeJob
  loops?: boolean
}

function describe({ kind, job, loops }: Entry): string {
  if (!job) return 'only without its tags'
  const { format, mono, part, gain, downmix } = job
  const channels = downmix ? `${downmix[0].length} channels` : 'two channels'
  return [
    `${kind} in ${format === 'opus' ? 'Opus' : 'AAC'}`,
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
  /** Sounds that would need ffmpeg. */
  readonly #waiting = new Set<string>()
  /** Sounds in `public/` that stay as they are, with their size. */
  readonly #kept = new Map<string, number>()

  constructor(root: string, logger: Pick<Logger, 'info' | 'warn'>, level: ReportLevel) {
    super(NAME, root, logger, level)
  }

  changed(file: string, entry: Entry): void {
    this.#sounds.set(this.relative(file), entry)
  }

  needsFfmpeg(file: string): void {
    this.#waiting.add(file)
  }

  kept(file: string, bytes: number): void {
    this.#kept.set(this.relative(file), bytes)
  }

  print(): void {
    if (this.#waiting.size > 0) {
      this.warn(
        `ffmpeg is missing, so ${count(this.#waiting.size, 'sound')} could not get smaller. ` +
          `Install it with: ${ffmpegHint()}`,
      )
    }
    const entries = [...this.#sounds].toSorted(([a], [b]) => (a < b ? -1 : 1))
    const verbose = this.level === 'verbose'
    if (this.level !== false && entries.length + this.#kept.size + (verbose ? this.reasons.size : 0) > 0) {
      const lines: string[] = []
      if (entries.length > 0) {
        const sum = (key: 'before' | 'after'): number =>
          entries.reduce((total, [, entry]) => total + entry[key], 0)
        const [before, after] = [sum('before'), sum('after')]
        const { created, cached } = this.counts
        const difference = Math.round((after / before - 1) * 100)
        lines.push(
          `${count(entries.length, 'sound')}, ${formatBytes(before)} -> ${formatBytes(after)} ` +
            `(${difference > 0 ? '+' : ''}${difference}%), ${created} created, ${cached} from cache`,
        )
      } else lines.push('no sounds changed')
      if (verbose) {
        for (const [file, entry] of entries) {
          lines.push(
            `  ${file}  ${formatBytes(entry.before)} -> ${formatBytes(entry.after)}, ${describe(entry)}`,
          )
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
    this.#waiting.clear()
    this.#kept.clear()
    this.clear()
  }
}
