import { readFile } from 'node:fs/promises'
import type { Ffmpeg } from '@squeezekit/core/ffmpeg'
import { analyze } from './analyze.ts'
import { WORTH_IT, planJob } from './context.ts'
import { encode } from './encode.ts'
import { readFacts } from './facts.ts'
import { resolveOptions } from './options.ts'

/** How large a sound is as Opus with the normal options. Nothing when the original should stay. */
export async function trySound(ffmpeg: Ffmpeg, file: string): Promise<number | undefined> {
  const [content, analysis, facts] = await Promise.all([
    readFile(file),
    analyze(ffmpeg, file),
    readFacts(file),
  ])
  if (analysis.channels > 2) return undefined
  const { bitrate, mono, loudness, trim } = resolveOptions({}, {})
  const { job } = planJob(analysis, { kind: undefined, bitrate, mono, loudness, trim }, 'opus')
  const { length } = await encode(ffmpeg, file, job)
  return length < content.length * (facts?.lossless ? 1 : WORTH_IT) ? length : undefined
}
