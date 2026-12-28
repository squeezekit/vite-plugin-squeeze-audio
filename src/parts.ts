import { randomUUID } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Ffmpeg } from '@squeezekit/core/ffmpeg'
import {
  AAC_PACKET,
  AAC_WARM_UP,
  FORMATS,
  OPUS_PACKET,
  OPUS_RATE,
  OPUS_SKIP,
  OPUS_START,
  convert,
  editsOf,
  opusPackets,
  type EncodeJob,
} from './encode.ts'
import { loopFilters, type Loop } from './loop.ts'
import { APPLE_START, FFMPEG_START, skipStart } from './m4a.ts'
import type { AudioFormat } from './options.ts'
import { writeWebm } from './webm.ts'

/**
 * A sprite is not encoded as a whole. Each sound is encoded alone, and then the packets of all
 * of them go into one file. So each sound is as good as in its own file, and keeps its own
 * bitrate. This works because a decoder that hears silence for a moment forgets everything before.
 *
 * Opus also needs this to be small. Its encoder writes 0.4 seconds of silence after a sound as
 * large as the sound, because its filters are still moving.
 */

/** The number of samples per second in a sprite, for all formats. */
export const RATE: number = OPUS_RATE

/** A decoder of Opus needs 80 ms to forget what came before. */
const OPUS_LEAD = 4
/** The number of samples around the end of a packet where it is mixed with the next one. */
const OPUS_OVERLAP = 120

/** Packets with silence. In Opus, one channel also fits into a file with two. */
const OPUS_SILENCE = Buffer.from('f8fffe', 'hex')
const AAC_SILENCE = [Buffer.from('00002007', 'hex'), Buffer.from('21100000001c', 'hex')]

/** A sound with its place in a sprite. All numbers are samples of the sprite. */
export interface PlacedSound {
  job: EncodeJob
  start: number
  length: number
  /** A sound that can repeat, so its length has to be exact. */
  loop: Loop | undefined
}

/** How one sound gets its packets. */
export interface PartPlan {
  /** The number of its first packet in the sprite. */
  first: number
  /** How many packets it has there, and how many of the encoder come before them. */
  count: number
  drop: number
  /** Samples in front of the sound: silence, and then the end of a loop. */
  silence: number
  before: number
  /** Samples after the sound, from the start of a loop. */
  after: number
}

/** Decides which packets a sound needs. */
export function planPart(format: AudioFormat, { start, length, loop }: PlacedSound): PartPlan {
  const isEven = loop?.even ?? false
  if (format === 'opus') {
    // The file skips 7 ms, so sounds start 7 ms after the start of a packet.
    const before = isEven ? OPUS_SKIP.even : 0
    const after = isEven ? OPUS_PACKET * 2 : 0
    const lead = OPUS_LEAD + before / OPUS_PACKET
    return {
      first: start / OPUS_PACKET - lead,
      count: lead + Math.ceil((OPUS_SKIP.beat + length + after + OPUS_OVERLAP) / OPUS_PACKET),
      drop: 0,
      silence: OPUS_LEAD * OPUS_PACKET + OPUS_SKIP.beat - OPUS_START,
      before,
      after,
    }
  }
  // Two packets come before the sound, because each one is mixed with the one before it.
  const first = Math.floor((start + APPLE_START) / AAC_PACKET) - 2
  const offset = start + APPLE_START - first * AAC_PACKET
  const drop = isEven ? AAC_WARM_UP : 0
  const lead = offset - FFMPEG_START + drop * AAC_PACKET
  const after = isEven ? AAC_PACKET * 2 : 0
  return {
    first,
    count: Math.ceil((offset + length + after) / AAC_PACKET),
    drop,
    silence: isEven ? 0 : lead,
    before: isEven ? lead : 0,
    after,
  }
}

/** Encodes one sound with what is around it. The result is an Ogg file or a list of AAC packets. */
export function encodePart(
  ffmpeg: Ffmpeg,
  file: string,
  { job, length, loop }: PlacedSound,
  { silence, before, after }: PartPlan,
  { channels, isMono }: { channels: number; isMono: boolean },
): Promise<Buffer> {
  const filters = [...editsOf(job), 'aformat=sample_fmts=fltp']
  if (loop) filters.push(...loopFilters(loop, { rate: RATE, length, before, after }))
  else if (job.rate !== RATE) filters.push(`aresample=${RATE}`)
  // Encoders keep the last samples back until more of them arrive.
  filters.push(`apad=pad_len=${OPUS_PACKET * 4}`, `adelay=${silence}S:all=1`)
  // Only Opus can change between one and two channels.
  if (job.format === 'aac' && channels === 2 && isMono) filters.push('pan=stereo|c0=c0|c1=c0')
  const output = ['-c:a', FORMATS[job.format].encoder, '-b:a', `${Math.round(job.bitrate)}k`]
  return convert(ffmpeg, file, job.format === 'opus' ? 'ogg' : 'adts', filters, output)
}

const HEADER = 7

/** Takes the packets out of a file with AAC in ADTS. They keep their headers. */
export function framesOf(adts: Buffer): Buffer[] {
  const frames: Buffer[] = []
  for (let at = 0; at < adts.length;) {
    const size = ((adts[at + 3]! & 3) << 11) | (adts[at + 4]! << 3) | (adts[at + 5]! >> 5)
    if (adts[at] !== 0xff || size < HEADER) throw new Error('ffmpeg wrote broken AAC')
    frames.push(adts.subarray(at, at + size))
    at += size
  }
  return frames
}

/** A packet with silence, with the header of another one. */
function silentFrame(other: Buffer, channels: number): Buffer {
  const frame = Buffer.concat([other.subarray(0, HEADER), AAC_SILENCE[channels - 1]!])
  frame[3] = (frame[3]! & 0xfc) | (frame.length >> 11)
  frame[4] = (frame.length >> 3) & 0xff
  frame[5] = (frame[5]! & 0x1f) | ((frame.length & 7) << 5)
  return frame
}

/** Puts encoded sounds into one file that is at least `length` samples long. */
export async function joinParts(
  ffmpeg: Ffmpeg,
  format: AudioFormat,
  parts: { data: Buffer; plan: PartPlan }[],
  { channels, length }: { channels: number; length: number },
): Promise<Buffer> {
  const read = format === 'opus' ? (data: Buffer) => opusPackets(data).packets : framesOf
  const all = parts.map(({ data }) => read(data))
  const silent = format === 'opus' ? OPUS_SILENCE : silentFrame(all[0]![0]!, channels)
  const packets: Buffer[] = []
  for (const [i, { plan }] of parts.entries()) {
    while (packets.length < plan.first) packets.push(silent)
    const own = all[i]!.slice(plan.drop, plan.drop + plan.count)
    if (packets.length > plan.first || own.length < plan.count)
      throw new Error('ffmpeg wrote too few packets')
    packets.push(...own)
  }
  const [size, skip] = format === 'opus' ? [OPUS_PACKET, OPUS_SKIP.beat] : [AAC_PACKET, APPLE_START]
  while (packets.length * size < skip + length) packets.push(silent)
  if (format === 'opus') {
    const head = Buffer.from(opusPackets(parts[0]!.data).head)
    head[9] = channels
    return writeWebm(head, packets, skip, packets.length * size - skip)
  }
  const source = path.join(tmpdir(), `squeeze-audio-${randomUUID()}.aac`)
  await writeFile(source, Buffer.concat(packets))
  try {
    // An encoder would also say that the sound starts later.
    const start = `setts=pts=PTS-${FFMPEG_START}/${RATE}/TB:dts=DTS-${FFMPEG_START}/${RATE}/TB`
    const m4a = ['-movflags', '+faststart', '-movie_timescale', String(RATE)]
    return skipStart(await convert(ffmpeg, source, 'm4a', [], [...m4a, '-c:a', 'copy', '-bsf:a', start]))
  } finally {
    await rm(source, { force: true })
  }
}
