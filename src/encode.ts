import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Ffmpeg } from '@squeezekit/core/ffmpeg'
import { MISSING, skipStart } from './m4a.ts'
import type { AudioFormat } from './options.ts'

export interface EncodeJob {
  format: AudioFormat
  /** Samples per second of the original. */
  rate: number
  /** `left` takes one of two channels that are the same, and `mix` puts both together. */
  mono: 'left' | 'mix' | false
  /** The frames to keep. */
  part: { start: number; end: number } | undefined
  /** In decibels. */
  gain: number
  /** Kilobits per second. */
  bitrate: number
}

export const FORMATS: Record<AudioFormat, { extension: string; encoder: string; type: string }> = {
  // Safari had trouble with Opus in Ogg files for a long time, so it is in WebM.
  opus: { extension: 'webm', encoder: 'libopus', type: 'audio/webm; codecs=opus' },
  aac: { extension: 'm4a', encoder: 'aac', type: 'audio/mp4' },
}

const AAC_RATES = [22_050, 24_000, 32_000, 44_100, 48_000]

const decibels = (gain: number): string => `volume=${gain.toFixed(3)}dB:precision=float`

/** Creates a new file. The same input and settings always give the same bytes with one ffmpeg. */
export async function encode(ffmpeg: Ffmpeg, file: string, job: EncodeJob): Promise<Buffer> {
  const { format, rate, mono, part, gain, bitrate } = job
  const { extension, encoder } = FORMATS[format]
  const filters: string[] = []
  if (mono) filters.push(mono === 'left' ? 'pan=mono|c0=c0' : 'pan=mono|c0=0.5*c0+0.5*c1')
  if (part) filters.push(`atrim=start_sample=${part.start}:end_sample=${part.end}`, 'asetpts=PTS-STARTPTS')
  if (gain !== 0) filters.push(decibels(gain))
  const settings: string[] = []
  if (format === 'aac') {
    const own = AAC_RATES.find((known) => known >= rate) ?? 48_000
    if (own !== rate) filters.push(`aresample=${own}`)
    filters.push(`adelay=${MISSING}S:all=1`)
    settings.push('-movflags', '+faststart', '-movie_timescale', String(own))
  }
  // Players need the length at the start of a file, and ffmpeg can only go back in real files.
  const target = path.join(tmpdir(), `squeeze-audio-${randomUUID()}.${extension}`)
  try {
    const input = ['-loglevel', 'error', '-i', `file:${file}`, '-map', '0:a:0']
    const plain = [
      '-map_metadata',
      '-1',
      '-map_chapters',
      '-1',
      '-fflags',
      '+bitexact',
      '-flags:a',
      '+bitexact',
    ]
    if (filters.length > 0) plain.push('-af', filters.join(','))
    settings.push('-c:a', encoder, '-b:a', `${Math.round(bitrate)}k`)
    await ffmpeg.run([...input, ...plain, ...settings, `file:${target}`])
    const output = await readFile(target)
    return format === 'aac' ? skipStart(output) : output
  } finally {
    await rm(target, { force: true })
  }
}
