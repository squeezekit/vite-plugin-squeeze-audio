import type { Ffmpeg } from '@squeezekit/core/ffmpeg'
import { LoudnessMeter } from './loudness.ts'
import { SPEECH_RATE, isSpeech } from './speech.ts'

/** What is in a sound. */
export interface Analysis {
  channels: number
  rate: number
  frames: number
  /** The loudest sample, where 1 is the most that players can show. */
  peak: number
  /** In LUFS. Missing when the sound is silent. */
  loudness?: number
  /** The first frame that can be heard, and the one after the last. */
  start: number
  end: number
  /** Whether two channels are the same. */
  same: boolean
  /** How much of the energy is left when two channels become one, from 0 to 1. */
  mixed: number
  speech: boolean
}

/** Quieter than this is silence: -60 dB. */
const SILENCE = 0.001
/** Long sounds are only listened to at the start, in the middle and at the end. */
const PART = 20

const input = (file: string): string[] => ['-i', `file:${file}`, '-map', '0:a:0']

/** Reads the WAV data that ffmpeg writes, in pieces of any size. */
class Reader {
  channels = 0
  rate = 0
  frames = 0
  peak = 0
  start = -1
  end = 0
  /** Energy of the left and right channel, their sum and their difference. */
  readonly energy: [number, number, number, number] = [0, 0, 0, 0]
  meter: LoudnessMeter | undefined
  #rest: Buffer = Buffer.alloc(0)

  push(chunk: Buffer): void {
    let data = this.#rest.length > 0 ? Buffer.concat([this.#rest, chunk]) : chunk
    if (!this.meter) {
      const format = data.indexOf('fmt ')
      const begin = data.indexOf('data')
      if (format < 0 || begin < 0 || data.length < begin + 8) {
        this.#rest = data
        return
      }
      this.channels = data.readUInt16LE(format + 10)
      this.rate = data.readUInt32LE(format + 12)
      this.meter = new LoudnessMeter(this.channels, this.rate)
      data = data.subarray(begin + 8)
    }
    const size = this.channels * 4
    const whole = data.length - (data.length % size)
    this.#rest = Buffer.from(data.subarray(whole))
    // A copy starts at an address that numbers with 4 bytes need.
    if (whole > 0) this.#read(new Float32Array(new Uint8Array(data.subarray(0, whole)).buffer))
  }

  #read(samples: Float32Array): void {
    const { channels, energy } = this
    for (let i = 0; i < samples.length; i += channels, this.frames++) {
      let loudest = 0
      for (let channel = 0; channel < channels; channel++) {
        loudest = Math.max(loudest, Math.abs(samples[i + channel]!))
      }
      if (loudest > this.peak) this.peak = loudest
      if (loudest > SILENCE) {
        if (this.start < 0) this.start = this.frames
        this.end = this.frames + 1
      }
      if (channels !== 2) continue
      const [left, right] = [samples[i]!, samples[i + 1]!]
      energy[0] += left * left
      energy[1] += right * right
      energy[2] += (left + right) ** 2
      energy[3] += (left - right) ** 2
    }
    this.meter!.push(samples)
  }
}

/** Decodes a part of a sound for the search for speech. */
async function listen(ffmpeg: Ffmpeg, file: string, from: number): Promise<boolean> {
  const chunks: Buffer[] = []
  const output = ['-ac', '1', '-ar', String(SPEECH_RATE), '-f', 'f32le', 'pipe:1']
  await ffmpeg.run(
    ['-loglevel', 'error', '-ss', from.toFixed(3), ...input(file), '-t', String(PART), ...output],
    (chunk) => chunks.push(chunk),
  )
  const data = Buffer.concat(chunks)
  return isSpeech(new Float32Array(new Uint8Array(data.subarray(0, data.length - (data.length % 4))).buffer))
}

/** Decodes a sound once and measures all that later steps need. */
export async function analyze(ffmpeg: Ffmpeg, file: string): Promise<Analysis> {
  const reader = new Reader()
  await ffmpeg.run(
    ['-loglevel', 'error', ...input(file), '-c:a', 'pcm_f32le', '-f', 'wav', 'pipe:1'],
    (chunk) => reader.push(chunk),
  )
  const { channels, rate, frames, peak, start, end, energy, meter } = reader
  if (!meter || frames === 0) throw new Error('it contains no sound')

  const seconds = frames / rate
  const parts = seconds <= PART * 3 ? [0] : [0, (seconds - PART) / 2, seconds - PART]
  let speech = true
  for (const from of parts) speech &&= await listen(ffmpeg, file, from)

  const loudness = meter.finish()
  const [left, right, sum, difference] = energy
  return {
    channels,
    rate,
    frames,
    peak,
    ...(loudness === undefined ? {} : { loudness }),
    start: Math.max(0, start),
    end: start < 0 ? frames : end,
    same: channels === 2 && difference <= sum * 1e-5,
    mixed: left + right > 0 ? sum / 2 / (left + right) : 1,
    speech,
  }
}
