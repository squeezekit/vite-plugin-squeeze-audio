import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Ffmpeg } from '@squeezekit/core/ffmpeg'
import { downmixFilter, type Downmix } from './downmix.ts'
import { loopFilters, type Loop } from './loop.ts'
import { MISSING, skipStart } from './m4a.ts'
import type { AudioFormat } from './options.ts'
import { packetsOf, skipOf, writeWebm } from './webm.ts'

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
  /** Makes stereo out of more channels, before everything else. */
  downmix?: Downmix
  /** Makes a file that repeats without a gap. There is no `part` then. */
  loop?: Loop
}

export const FORMATS: Record<AudioFormat, { extension: string; encoder: string; type: string }> = {
  // Safari had trouble with Opus in Ogg files for a long time, so it is in WebM.
  opus: { extension: 'webm', encoder: 'libopus', type: 'audio/webm; codecs=opus' },
  aac: { extension: 'm4a', encoder: 'aac', type: 'audio/mp4' },
}

const AAC_RATES = [22_050, 24_000, 32_000, 44_100, 48_000]

/**
 * What players skip at the start of a loop in Opus. These are whole milliseconds, because Chrome
 * rounds them. An even loop gets 80 ms of its end, so that the encoder is as good as later. A
 * beat gets 7 ms of silence, because the encoder is best right after the start of a file.
 */
export const OPUS_SKIP = { even: 3840, beat: 336 }
/** What the encoder of ffmpeg adds in front, in samples. */
export const OPUS_START = 312
export const OPUS_PACKET = 960
export const OPUS_RATE = 48_000
export const AAC_PACKET = 1024
/** The encoder for AAC needs up to two seconds until it is as good as in the middle of a sound. */
export const AAC_WARM_UP = 96

/** Takes the packets out of an Opus file from ffmpeg. */
export function opusPackets(ogg: Buffer): { head: Buffer; packets: Buffer[] } {
  const [head, , ...packets] = packetsOf(ogg)
  if (!head || skipOf(head) !== OPUS_START) {
    throw new Error('ffmpeg wrote an Opus file with an unknown start')
  }
  return { head, packets }
}

const decibels = (gain: number): string => `volume=${gain.toFixed(3)}dB:precision=float`

/** What happens to the samples of the original, no matter which format comes next. */
export function editsOf({ downmix, mono, part, gain }: EncodeJob): string[] {
  const filters: string[] = []
  if (downmix) filters.push(downmixFilter(downmix))
  if (mono) filters.push(mono === 'left' ? 'pan=mono|c0=c0' : 'pan=mono|c0=0.5*c0+0.5*c1')
  if (part) filters.push(`atrim=start_sample=${part.start}:end_sample=${part.end}`, 'asetpts=PTS-STARTPTS')
  if (gain !== 0) filters.push(decibels(gain))
  return filters
}

/** Writes the first sound in a file as another file of this type. `output` are arguments of ffmpeg. */
export async function convert(
  ffmpeg: Ffmpeg,
  file: string,
  type: string,
  filters: string[],
  output: string[],
): Promise<Buffer> {
  // Players need the length at the start of a file, and ffmpeg can only go back in real files.
  const target = path.join(tmpdir(), `squeeze-audio-${randomUUID()}.${type}`)
  const args = ['-loglevel', 'error', '-i', `file:${file}`, '-map', '0:a:0', '-map_metadata', '-1']
  args.push('-map_chapters', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact')
  if (filters.length > 0) args.push('-af', filters.join(','))
  args.push(...output, `file:${target}`)
  try {
    await ffmpeg.run(args)
    return await readFile(target)
  } finally {
    await rm(target, { force: true })
  }
}

/** Creates a new file. The same input and settings always give the same bytes with one ffmpeg. */
export async function encode(ffmpeg: Ffmpeg, file: string, job: EncodeJob): Promise<Buffer> {
  const { format, rate, bitrate, loop } = job
  const { extension, encoder } = FORMATS[format]
  const filters = editsOf(job)
  const run = (type: string, settings: string[] = []): Promise<Buffer> =>
    convert(ffmpeg, file, type, filters, [...settings, '-c:a', encoder, '-b:a', `${Math.round(bitrate)}k`])
  // The formats have their own numbers of samples per second.
  const own = format === 'opus' ? OPUS_RATE : (AAC_RATES.find((known) => known >= rate) ?? 48_000)
  const m4a = ['-movflags', '+faststart', '-movie_timescale', String(own)]
  if (!loop) {
    if (format === 'opus') return run(extension)
    if (own !== rate) filters.push(`aresample=${own}`)
    filters.push(`adelay=${MISSING}S:all=1`)
    return skipStart(await run(extension, m4a))
  }

  const length = Math.round((loop.frames * own) / rate)
  if (format === 'opus') {
    // Players do not cut the end off when it is in the same packet as the start.
    const tiny = OPUS_SKIP.beat + length <= OPUS_PACKET
    const skip = loop.even || tiny ? OPUS_SKIP.even : OPUS_SKIP.beat
    const [before, after] = [skip - OPUS_START, OPUS_PACKET * 2]
    filters.push(...loopFilters(loop, { rate: own, length, before, after }))
    const { head, packets } = opusPackets(await run('ogg'))
    return writeWebm(head, packets, skip, length)
  }
  // Safari always skips the same number of samples, so the packets of the warm-up have to go.
  const warmUp = AAC_WARM_UP * AAC_PACKET
  const before = MISSING + warmUp
  const after = AAC_PACKET * 2 - ((before + length) % AAC_PACKET)
  filters.push(...loopFilters(loop, { rate: own, length, before, after }))
  const drop = `noise=drop=lt(n\\,${AAC_WARM_UP}),setts=pts=PTS-${warmUp}:dts=DTS-${warmUp}`
  return skipStart(await run(extension, [...m4a, '-bsf:a', drop]), length)
}
