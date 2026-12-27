/**
 * Measures how loud a sound is, in LUFS, as ITU-R BS.1770 describes it. The filters come from the
 * formulas behind its tables, so every sample rate works.
 */

type Filter = [b0: number, b1: number, b2: number, a1: number, a2: number]

function filters(rate: number): [Filter, Filter] {
  const shelf = Math.tan((Math.PI * 1681.974450955533) / rate)
  const q = 0.7071752369554196
  const high = 10 ** (3.999843853973347 / 20)
  const band = high ** 0.4996667741545416
  const a = 1 + shelf / q + shelf ** 2
  const pass = Math.tan((Math.PI * 38.13547087602444) / rate)
  const p = 0.5003270373238773
  const b = 1 + pass / p + pass ** 2
  return [
    [
      (high + (band * shelf) / q + shelf ** 2) / a,
      (2 * (shelf ** 2 - high)) / a,
      (high - (band * shelf) / q + shelf ** 2) / a,
      (2 * (shelf ** 2 - 1)) / a,
      (1 - shelf / q + shelf ** 2) / a,
    ],
    [1, -2, 1, (2 * (pass ** 2 - 1)) / b, (1 - pass / p + pass ** 2) / b],
  ]
}

const toLufs = (energy: number): number => -0.691 + 10 * Math.log10(energy)
const mean = (list: number[]): number => list.reduce((sum, value) => sum + value, 0) / list.length

export class LoudnessMeter {
  readonly #channels: number
  readonly #filters: [Filter, Filter]
  /** Four numbers of memory for each channel. */
  readonly #state: Float64Array
  /** Frames in 100 ms. */
  readonly #step: number
  readonly #energies: number[] = []
  #sum = 0
  #frames = 0

  constructor(channels: number, rate: number) {
    this.#channels = channels
    this.#filters = filters(rate)
    this.#state = new Float64Array(channels * 4)
    this.#step = Math.round(rate / 10)
  }

  /** Takes frames with the samples of all channels next to each other. */
  push(samples: Float32Array): void {
    const channels = this.#channels
    const state = this.#state
    const [[b0, b1, b2, a1, a2], [, , , c1, c2]] = this.#filters
    for (let i = 0; i < samples.length; i += channels) {
      for (let channel = 0; channel < channels; channel++) {
        const at = channel * 4
        const input = samples[i + channel]!
        const shelf = b0 * input + state[at]!
        state[at] = b1 * input - a1 * shelf + state[at + 1]!
        state[at + 1] = b2 * input - a2 * shelf
        const out = shelf + state[at + 2]!
        state[at + 2] = -2 * shelf - c1 * out + state[at + 3]!
        state[at + 3] = shelf - c2 * out
        this.#sum += out * out
      }
      if (++this.#frames === this.#step) this.#flush()
    }
  }

  #flush(): void {
    // Browsers play mono on two speakers, so it is as loud as two channels.
    this.#energies.push((this.#sum / this.#step) * (this.#channels === 1 ? 2 : 1))
    this.#sum = 0
    this.#frames = 0
  }

  /** Nothing, when the sound is silent. */
  finish(): number | undefined {
    if (this.#frames > 0) this.#flush()
    // Short sounds get silence at their end, because a block has 400 ms.
    while (this.#energies.length < 4) this.#energies.push(0)
    const blocks: number[] = []
    for (let i = 0; i + 4 <= this.#energies.length; i++) blocks.push(mean(this.#energies.slice(i, i + 4)))
    const audible = blocks.filter((energy) => toLufs(energy) > -70)
    if (audible.length === 0) return undefined
    const limit = toLufs(mean(audible)) - 10
    return toLufs(mean(audible.filter((energy) => toLufs(energy) > limit)))
  }
}
