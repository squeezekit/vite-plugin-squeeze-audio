import type { Ffmpeg } from '@squeezekit/core/ffmpeg'
import { downmixFilter, downmixOf, mixDown, type Downmix } from './downmix.ts'
import { Ends, type Seam } from './loop.ts'
import { LoudnessMeter } from './loudness.ts'
import { SPEECH_RATE, isSpeech } from './speech.ts'

/** What is in a sound. With more than two channels, `peak` and all that follows is about the stereo mix. */
export interface Analysis {
  channels: number
  /** How more than two channels become stereo, or `false` when it is not clear what they are for. */
  downmix?: Downmix | false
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
  /** Whether the sound can start again after its end. Version 0.3.0 did not measure this. */
  seam?: Seam
}

/** Quieter than this is silence: -60 dB. */
const SILENCE = 0.001
/** Long sounds are only listened to at the start, in the middle and at the end. */
const PART = 20
/** The number of the WAV format that names the speakers. */
const EXTENSIBLE = 0xfffe

/** ffmpeg must not guess the speakers of more than two channels. They could be something else. */
const input = (file: string): string[] => ['-guess_layout_max', '2', '-i', `file:${file}`, '-map', '0:a:0']

/** Reads the WAV data that ffmpeg writes, in pieces of any size. */
class Reader {
  channels = 0
  downmix: Downmix | false | undefined
  rate = 0
  frames = 0
  peak = 0
  start = -1
  end = 0
  /** Energy of the left and right channel, their sum and their difference. */
  readonly energy: [number, number, number, number] = [0, 0, 0, 0]
  meter: LoudnessMeter | undefined
  ends: Ends | undefined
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
      if (this.channels > 2) {
        // ffmpeg only uses this format when it knows the speakers of all channels.
        const hasSpeakers = data.readUInt16LE(format + 8) === EXTENSIBLE
        this.downmix = (hasSpeakers && downmixOf(data.readUInt32LE(format + 28))) || false
      }
      const channels = this.downmix ? 2 : this.channels
      this.meter = new LoudnessMeter(channels, this.rate)
      this.ends = new Ends(channels, this.rate)
      data = data.subarray(begin + 8)
    }
    const size = this.channels * 4
    const whole = data.length - (data.length % size)
    this.#rest = Buffer.from(data.subarray(whole))
    // A copy starts at an address that numbers with 4 bytes need.
    if (whole === 0) return
    const samples = new Float32Array(new Uint8Array(data.subarray(0, whole)).buffer)
    if (this.downmix) this.#read(mixDown(samples, this.downmix), 2)
    else this.#read(samples, this.channels)
  }

  #read(samples: Float32Array, channels: number): void {
    const { energy } = this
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
    this.ends!.push(samples)
  }
}

/** Decodes a part of a sound for the search for speech. */
async function listen(
  ffmpeg: Ffmpeg,
  file: string,
  from: number,
  downmix: Downmix | undefined,
): Promise<boolean> {
  const chunks: Buffer[] = []
  const output = ['-ac', '1', '-ar', String(SPEECH_RATE), '-f', 'f32le', 'pipe:1']
  if (downmix) output.unshift('-af', downmixFilter(downmix))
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
  // Tags come before the samples, and the word "data" in a title would look like their start.
  const output = ['-map_metadata', '-1', '-c:a', 'pcm_f32le', '-f', 'wav', 'pipe:1']
  await ffmpeg.run(['-loglevel', 'error', ...input(file), ...output], (chunk) => reader.push(chunk))
  const { channels, downmix, rate, frames, peak, start, end, energy, meter, ends } = reader
  if (!meter || !ends || frames === 0) throw new Error('it contains no sound')

  const seconds = frames / rate
  const parts = seconds <= PART * 3 ? [0] : [0, (seconds - PART) / 2, seconds - PART]
  // ffmpeg cannot turn unknown channels into one, and such a sound stays as it is anyway.
  let speech = downmix !== false
  for (const from of parts) speech &&= await listen(ffmpeg, file, from, downmix || undefined)

  const loudness = meter.finish()
  const [left, right, sum, difference] = energy
  return {
    channels,
    ...(downmix === undefined ? {} : { downmix }),
    rate,
    frames,
    peak,
    ...(loudness === undefined ? {} : { loudness }),
    start: Math.max(0, start),
    end: start < 0 ? frames : end,
    same: (channels === 2 || Boolean(downmix)) && difference <= sum * 1e-5,
    mixed: left + right > 0 ? sum / 2 / (left + right) : 1,
    speech,
    // Nobody speaks in a loop, but noise can make both ends of a recording look like one.
    seam: speech ? 'none' : ends.finish(),
  }
}
