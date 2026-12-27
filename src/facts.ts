import { readFile } from 'node:fs/promises'
import { parseFile } from 'music-metadata'
import { playedSeconds } from './m4a.ts'

/** What a file says about itself. This needs no ffmpeg. */
export interface SoundFacts {
  seconds: number
  channels: number
  lossless: boolean
}

export async function readFacts(file: string): Promise<SoundFacts | undefined> {
  const metadata = await parseFile(file, { duration: true, skipCovers: true }).catch(() => undefined)
  const { duration, numberOfChannels, lossless } = metadata?.format ?? {}
  if (!duration || !numberOfChannels) return undefined
  // The library also counts the samples that players skip.
  const seconds = /\.m4a$/i.test(file) ? playedSeconds(await readFile(file)) : undefined
  return { seconds: seconds ?? duration, channels: numberOfChannels, lossless: lossless ?? false }
}

export interface SoundMeasures {
  seconds: number
  channels: number
  /** Bytes that a decoded sound needs in Web Audio. */
  memory: number
}

/** Most devices play 48,000 samples per second, and each one is a number with 4 bytes. */
const BYTES_PER_SECOND = 48_000 * 4

/** How much memory a sound needs after `decodeAudioData()`. */
export async function measureSound(file: string): Promise<SoundMeasures | undefined> {
  const facts = await readFacts(file)
  if (!facts) return undefined
  const { seconds, channels } = facts
  return { seconds, channels, memory: Math.round(seconds * channels * BYTES_PER_SECOND) }
}
