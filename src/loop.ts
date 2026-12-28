/** The first and the last part of a sound that have to fit together, in seconds. */
const END = 0.01
/** Both ends have to be at least this loud, compared with the whole sound: -30 dB. */
const QUIET = 10 ** (-30 / 10)
/** How much louder one end of an even loop can be than the other: 8 dB. */
const EVEN = 10 ** (8 / 10)
/**
 * How much larger the step from the end to the start can be than the largest one next to it. A
 * drum can start with a hard step.
 */
const LARGEST_STEP = { even: 2, beat: 4 }

/**
 * What happens when a sound starts again after its end.
 * - `even`: it goes on with about the same volume. An encoder has to know what comes next, or
 *   the waves do not meet.
 * - `beat`: one end is much louder, such as a drum at the start. Nobody hears the end of the wave
 *   there, and the drum gets better when an encoder believes that there is silence before it.
 * - `none`: there is silence at one end, or the ends do not fit together.
 */
export type Seam = 'even' | 'beat' | 'none'

/** Listens to both ends of a sound. */
export class Ends {
  readonly #channels: number
  readonly #size: number
  #head: Float32Array = new Float32Array()
  #tail: Float32Array = new Float32Array()
  #energy = 0
  #count = 0

  constructor(channels: number, rate: number) {
    this.#channels = channels
    this.#size = Math.round(rate * END) * channels
  }

  push(samples: Float32Array): void {
    for (const sample of samples) this.#energy += sample * sample
    this.#count += samples.length
    const missing = this.#size - this.#head.length
    if (missing > 0) this.#head = Float32Array.of(...this.#head, ...samples.subarray(0, missing))
    this.#tail =
      samples.length >= this.#size
        ? samples.slice(samples.length - this.#size)
        : Float32Array.of(...this.#tail, ...samples).slice(-this.#size)
  }

  finish(): Seam {
    if (this.#count < this.#size * 2) return 'none'
    const energy = (samples: Float32Array): number =>
      samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length
    const enough = (this.#energy / this.#count) * QUIET
    const [head, tail] = [energy(this.#head), energy(this.#tail)]
    if (enough === 0 || head < enough || tail < enough) return 'none'
    const seam = Math.max(head / tail, tail / head) <= EVEN ? 'even' : 'beat'
    return this.#step() <= LARGEST_STEP[seam] ? seam : 'none'
  }

  /** How large the step from the end to the start is, compared with the largest one next to it. */
  #step(): number {
    const channels = this.#channels
    const both = Float32Array.of(...this.#tail, ...this.#head)
    const seam = this.#tail.length
    let [inside, between] = [0, 0]
    for (let i = channels * 2; i < both.length; i++) {
      // How far each sample is from a straight line through the two before it.
      const step = Math.abs(both[i]! - 2 * both[i - channels]! + both[i - channels * 2]!)
      if (i >= seam && i < seam + channels * 2) between = Math.max(between, step)
      else inside = Math.max(inside, step)
    }
    return between / inside
  }
}

/** A loop in a new file. */
export interface Loop {
  /** How many frames the original has. */
  frames: number
  /** Whether the end goes on in the start with about the same volume. */
  even: boolean
}

/**
 * Filters of ffmpeg that change a loop to `length` samples, and add samples before and after it.
 * In an even loop, these are its own end and start.
 *
 * The new number of samples has to be whole, or the waves would not meet. That is why `asetrate`
 * lets ffmpeg believe that the loop takes one second: `aresample` then turns exactly `frames`
 * samples into `length`. This changes the speed by less than half a sample per loop.
 */
export function loopFilters(
  { frames, even }: Loop,
  { rate, length, before, after }: { rate: number; length: number; before: number; after: number },
): string[] {
  const resample =
    frames === length
      ? []
      : [`asetrate=${frames}`, `aresample=${length}:filter_size=64:cutoff=0.97:linear_interp=1`]
  // Loops can get louder than 1 between two samples, and whole numbers would cut that off.
  const start = ['aformat=sample_fmts=fltp']
  // Time counts in samples from here on, because fractions of seconds would be a little wrong.
  const end = [`asetrate=${rate}`, `asettb=1/${rate}`, 'asetpts=N']
  if (!even) {
    const silence = [
      `atrim=end_sample=${length}`,
      `apad=whole_len=${length + after}`,
      `adelay=${before}S:all=1`,
    ]
    return [...start, ...resample, ...end, ...silence]
  }
  const [first, last] = [Math.ceil(before / length), Math.ceil(after / length)]
  const cut = `atrim=start_sample=${first * length - before}:end_sample=${(first + 1) * length + after}`
  return [...start, `aloop=loop=${first + last}:size=${frames}`, ...resample, cut, ...end]
}
